import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventStore } from "../src/core/store.js";
import { isProcessRunning, readWatcherPid, startDetachedWatcher, stopWatcher } from "../src/core/watcher.js";

describe("watcher lifecycle", () => {
  it("returns after readiness and waits for a complete stop", async () => {
    const root = await mkdtemp(join(tmpdir(), "jvcode-watcher-test-"));
    const initialStore = await EventStore.open(root);
    initialStore.close();
    const pid = await startDetachedWatcher(root);

    try {
      assert.equal(isProcessRunning(pid), true);
      await writeFile(join(root, "first.txt"), "first\n");

      let events = 0;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const store = await EventStore.open(root);
        events = store.events("first.txt").length;
        store.close();
        if (events === 1) {
          break;
        }
        await delay(50);
      }
      assert.equal(events, 1);
    } finally {
      await stopWatcher(root);
    }

    assert.equal(isProcessRunning(pid), false);
    assert.equal(await readWatcherPid(root), null);
  });
});
