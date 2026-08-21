import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventStore, hashEvent } from "../src/core/store.js";
import { CaptureQueue } from "../src/core/watcher.js";

const stores: EventStore[] = [];

after(() => {
  for (const store of stores.splice(0)) {
    try {
      store.close();
    } catch {
      // Test cleanup.
    }
  }
});

async function makeStore(): Promise<{ root: string; store: EventStore }> {
  const root = await mkdtemp(join(tmpdir(), "jvcode-test-"));
  const store = await EventStore.open(root);
  stores.push(store);
  return { root, store };
}

describe("EventStore", () => {
  it("keeps old and new bytes as append-only events", async () => {
    const { root, store } = await makeStore();
    const file = join(root, "note.txt");

    await writeFile(file, "one");
    const first = store.observe("note.txt", await readFile(file), "2026-01-01T00:00:00.000Z");
    await writeFile(file, "two");
    const second = store.observe("note.txt", await readFile(file), "2026-01-01T00:00:01.000Z");

    assert.equal(first?.kind, "create");
    assert.equal(second?.kind, "modify");
    assert.equal(store.events("note.txt").length, 2);
    assert.equal(store.blob(first?.newHash ?? "").toString(), "one");
    assert.equal(store.blob(second?.newHash ?? "").toString(), "two");
    assert.equal(store.verify().events, 2);
  });

  it("records deletion without deleting the previous blob", async () => {
    const { store } = await makeStore();
    const created = store.observe("gone.bin", Buffer.from([0, 1, 2]), "2026-01-01T00:00:00.000Z");
    const deleted = store.observe("gone.bin", null, "2026-01-01T00:00:01.000Z");

    assert.equal(deleted?.kind, "delete");
    assert.equal(deleted?.oldHash, created?.newHash);
    assert.deepEqual(store.blob(created?.newHash ?? ""), Buffer.from([0, 1, 2]));
    assert.equal(store.stateAt("gone.bin", deleted?.seq ?? 0)?.hash, null);
    assert.equal(store.verify().events, 2);
  });

  it("rejects direct event and blob mutation through SQLite", async () => {
    const { store } = await makeStore();
    const event = store.observe("note.txt", Buffer.from("one"), "2026-01-01T00:00:00.000Z");
    assert.notEqual(event, null);

    assert.throws(() => store.database.exec("UPDATE events SET path = 'tampered' WHERE seq = 1"), /events are immutable/);
    assert.throws(() => store.database.exec("DELETE FROM blobs"), /blobs are immutable/);
  });

  it("deduplicates identical content", async () => {
    const { store } = await makeStore();
    const first = store.observe("a.txt", Buffer.from("same"), "2026-01-01T00:00:00.000Z");
    const second = store.observe("a.txt", Buffer.from("same"), "2026-01-01T00:00:01.000Z");
    assert.notEqual(first, null);
    assert.equal(second, null);
    assert.equal(store.summary().blobs, 1);
  });

  it("detects current projection drift", async () => {
    const { store } = await makeStore();
    store.observe("note.txt", Buffer.from("one"), "2026-01-01T00:00:00.000Z");

    store.database.prepare("UPDATE current_entries SET size = 999 WHERE path = ?").run("note.txt");

    assert.throws(() => store.verify(), /current entry mismatch: note\.txt/);
  });

  it("detects invalid event transitions even when hash links still match", async () => {
    const { store } = await makeStore();
    const created = store.observe("note.txt", Buffer.from("one"), "2026-01-01T00:00:00.000Z");
    assert.notEqual(created, null);

    const observedAt = "2026-01-01T00:00:01.000Z";
    const eventHash = hashEvent({
      prevHash: created?.eventHash ?? null,
      kind: "modify",
      path: "note.txt",
      oldHash: null,
      newHash: created?.newHash ?? null,
      size: 3,
      observedAt
    });
    store.database.prepare(
      "INSERT INTO events (event_hash, prev_hash, kind, path, old_hash, new_hash, size, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(eventHash, created?.eventHash ?? null, "modify", "note.txt", null, created?.newHash ?? null, 3, observedAt);
    store.database.prepare("UPDATE metadata SET value = ? WHERE key = 'head_hash'").run(eventHash);

    assert.throws(() => store.verify(), /invalid modify transition at sequence 2/);
  });
});

describe("CaptureQueue", () => {
  it("runs capture tasks in enqueue order and keeps draining after failure", async () => {
    const queue = new CaptureQueue();
    const order: string[] = [];

    const first = queue.enqueue(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push("first");
    });
    const failed = queue.enqueue(async () => {
      order.push("failed");
      throw new Error("capture failed");
    });
    const third = queue.enqueue(() => {
      order.push("third");
    });

    await first;
    await assert.rejects(failed, /capture failed/);
    await third;
    await queue.drain();
    assert.deepEqual(order, ["first", "failed", "third"]);
  });
});
