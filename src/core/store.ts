import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { databasePath, ensureDirectory, jvcodeDir, normalizeRelativePath } from "./paths.js";
import type { CurrentEntry, EventKind, EventRecord, HistoryState, VerificationReport } from "./types.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS blobs (
  hash TEXT PRIMARY KEY,
  content BLOB NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_hash TEXT NOT NULL UNIQUE,
  prev_hash TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('create', 'modify', 'delete')),
  path TEXT NOT NULL,
  old_hash TEXT,
  new_hash TEXT,
  size INTEGER,
  observed_at TEXT NOT NULL,
  FOREIGN KEY (old_hash) REFERENCES blobs(hash),
  FOREIGN KEY (new_hash) REFERENCES blobs(hash)
);

CREATE INDEX IF NOT EXISTS events_path_seq ON events(path, seq);

CREATE TABLE IF NOT EXISTS current_entries (
  path TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  size INTEGER NOT NULL,
  updated_seq INTEGER NOT NULL,
  FOREIGN KEY (hash) REFERENCES blobs(hash),
  FOREIGN KEY (updated_seq) REFERENCES events(seq)
);

CREATE TRIGGER IF NOT EXISTS events_immutable_update
BEFORE UPDATE ON events
BEGIN
  SELECT RAISE(ABORT, 'events are immutable');
END;

CREATE TRIGGER IF NOT EXISTS events_immutable_delete
BEFORE DELETE ON events
BEGIN
  SELECT RAISE(ABORT, 'events are immutable');
END;

CREATE TRIGGER IF NOT EXISTS blobs_immutable_update
BEFORE UPDATE ON blobs
BEGIN
  SELECT RAISE(ABORT, 'blobs are immutable');
END;

CREATE TRIGGER IF NOT EXISTS blobs_immutable_delete
BEFORE DELETE ON blobs
BEGIN
  SELECT RAISE(ABORT, 'blobs are immutable');
END;
`;

interface EventRow {
  seq: number;
  event_hash: string;
  prev_hash: string | null;
  kind: EventKind;
  path: string;
  old_hash: string | null;
  new_hash: string | null;
  size: number | null;
  observed_at: string;
}

interface CurrentRow {
  path: string;
  hash: string;
  size: number;
  updated_seq: number;
}

interface MetadataRow {
  value: string;
}

interface BlobRow {
  hash: string;
  content: Uint8Array;
  size: number;
}

function asBuffer(content: Uint8Array): Buffer {
  return Buffer.isBuffer(content) ? content : Buffer.from(content);
}

function sha256(content: Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

export function hashEvent(input: {
  prevHash: string | null;
  kind: EventKind;
  path: string;
  oldHash: string | null;
  newHash: string | null;
  size: number | null;
  observedAt: string;
}): string {
  const canonical = JSON.stringify([
    input.prevHash,
    input.kind,
    input.path,
    input.oldHash,
    input.newHash,
    input.size,
    input.observedAt
  ]);
  return sha256(Buffer.from(canonical, "utf8"));
}

function mapEvent(row: EventRow): EventRecord {
  return {
    seq: row.seq,
    eventHash: row.event_hash,
    prevHash: row.prev_hash,
    kind: row.kind,
    path: row.path,
    oldHash: row.old_hash,
    newHash: row.new_hash,
    size: row.size,
    observedAt: row.observed_at
  };
}

export class EventStore {
  readonly database: DatabaseSync;
  readonly root: string;

  private constructor(root: string) {
    this.root = root;
    this.database = new DatabaseSync(databasePath(root));
    this.database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
    this.database.exec(SCHEMA);
    this.database.prepare("INSERT OR IGNORE INTO metadata (key, value) VALUES ('format_version', '1')").run();
  }

  static async open(root: string): Promise<EventStore> {
    await ensureDirectory(jvcodeDir(root));
    return new EventStore(root);
  }

  close(): void {
    this.database.close();
  }

  private metadata(key: string): string | null {
    const row = this.database.prepare("SELECT value FROM metadata WHERE key = ?").get(key) as MetadataRow | undefined;
    return row?.value ?? null;
  }

  private setMetadata(key: string, value: string): void {
    this.database.prepare("INSERT INTO metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  private current(path: string): CurrentEntry | null {
    const row = this.database.prepare("SELECT path, hash, size, updated_seq FROM current_entries WHERE path = ?").get(path) as CurrentRow | undefined;
    return row
      ? { path: row.path, hash: row.hash, size: row.size, updatedSeq: row.updated_seq }
      : null;
  }

  private transaction<T>(fn: () => T): T {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the original error.
      }
      throw error;
    }
  }

  observe(path: string, content: Uint8Array | null, observedAt = new Date().toISOString()): EventRecord | null {
    const trackedPath = normalizeRelativePath(path);
    const previous = this.current(trackedPath);

    if (content === null && previous === null) {
      return null;
    }

    const bytes = content === null ? null : asBuffer(content);
    const nextHash = bytes === null ? null : sha256(bytes);
    if (previous !== null && nextHash === previous.hash) {
      return null;
    }

    const kind: EventKind = previous === null ? "create" : bytes === null ? "delete" : "modify";
    const size = bytes?.byteLength ?? null;
    const oldHash = previous?.hash ?? null;
    const prevHash = this.metadata("head_hash");
    const eventHash = hashEvent({ prevHash, kind, path: trackedPath, oldHash, newHash: nextHash, size, observedAt });

    return this.transaction(() => {
      if (bytes !== null) {
        this.database.prepare("INSERT OR IGNORE INTO blobs (hash, content, size, created_at) VALUES (?, ?, ?, ?)").run(nextHash, bytes, bytes.byteLength, observedAt);
      }

      const insert = this.database.prepare(
        "INSERT INTO events (event_hash, prev_hash, kind, path, old_hash, new_hash, size, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      );
      const result = insert.run(eventHash, prevHash, kind, trackedPath, oldHash, nextHash, size, observedAt);
      const seq = Number(result.lastInsertRowid);

      if (bytes === null) {
        this.database.prepare("DELETE FROM current_entries WHERE path = ?").run(trackedPath);
      } else {
        this.database.prepare(
          "INSERT INTO current_entries (path, hash, size, updated_seq) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET hash = excluded.hash, size = excluded.size, updated_seq = excluded.updated_seq"
        ).run(trackedPath, nextHash, bytes.byteLength, seq);
      }
      this.setMetadata("head_hash", eventHash);

      return { seq, eventHash, prevHash, kind, path: trackedPath, oldHash, newHash: nextHash, size, observedAt };
    });
  }

  events(path?: string): EventRecord[] {
    const rows = (path === undefined
      ? this.database.prepare("SELECT seq, event_hash, prev_hash, kind, path, old_hash, new_hash, size, observed_at FROM events ORDER BY seq").all()
      : this.database.prepare("SELECT seq, event_hash, prev_hash, kind, path, old_hash, new_hash, size, observed_at FROM events WHERE path = ? ORDER BY seq").all(path)) as unknown as EventRow[];
    return rows.map(mapEvent);
  }

  currentEntries(): CurrentEntry[] {
    const rows = this.database.prepare("SELECT path, hash, size, updated_seq FROM current_entries ORDER BY path").all() as unknown as CurrentRow[];
    return rows.map((row) => ({ path: row.path, hash: row.hash, size: row.size, updatedSeq: row.updated_seq }));
  }

  stateAt(path: string, seq: number): HistoryState | null {
    const trackedPath = normalizeRelativePath(path);
    const row = this.database.prepare(
      "SELECT seq, path, kind, new_hash, size FROM events WHERE path = ? AND seq <= ? ORDER BY seq DESC LIMIT 1"
    ).get(trackedPath, seq) as { seq: number; path: string; kind: EventKind; new_hash: string | null; size: number | null } | undefined;
    if (!row) {
      return null;
    }
    return { seq: row.seq, path: row.path, kind: row.kind, hash: row.new_hash, size: row.size };
  }

  blob(hash: string): Buffer {
    const row = this.database.prepare("SELECT content FROM blobs WHERE hash = ?").get(hash) as { content: Uint8Array } | undefined;
    if (!row) {
      throw new Error(`blob not found: ${hash}`);
    }
    return asBuffer(row.content);
  }

  summary(): { events: number; files: number; headHash: string | null; blobs: number } {
    const eventRow = this.database.prepare("SELECT COUNT(*) AS count FROM events").get() as { count: number };
    const fileRow = this.database.prepare("SELECT COUNT(*) AS count FROM current_entries").get() as { count: number };
    const blobRow = this.database.prepare("SELECT COUNT(*) AS count FROM blobs").get() as { count: number };
    return { events: eventRow.count, files: fileRow.count, headHash: this.metadata("head_hash"), blobs: blobRow.count };
  }

  verify(): VerificationReport {
    const blobRows = this.database.prepare("SELECT hash, content, size FROM blobs ORDER BY hash").all() as unknown as BlobRow[];
    const blobs = new Map<string, Buffer>();
    for (const row of blobRows) {
      const content = asBuffer(row.content);
      if (row.size !== content.byteLength) {
        throw new Error(`blob size mismatch: ${row.hash}`);
      }
      if (sha256(content) !== row.hash) {
        throw new Error(`blob hash mismatch: ${row.hash}`);
      }
      blobs.set(row.hash, content);
    }

    const rows = this.database.prepare(
      "SELECT seq, event_hash, prev_hash, kind, path, old_hash, new_hash, size, observed_at FROM events ORDER BY seq"
    ).all() as unknown as EventRow[];
    let prevHash: string | null = null;
    let previousSeq = 0;
    const expectedCurrent = new Map<string, CurrentEntry>();
    for (const row of rows) {
      if (row.seq <= previousSeq) {
        throw new Error(`event sequence order broken at sequence ${row.seq}`);
      }
      if (row.prev_hash !== prevHash) {
        throw new Error(`event chain broken at sequence ${row.seq}: previous hash mismatch`);
      }
      const expected = hashEvent({
        prevHash: row.prev_hash,
        kind: row.kind,
        path: row.path,
        oldHash: row.old_hash,
        newHash: row.new_hash,
        size: row.size,
        observedAt: row.observed_at
      });
      if (row.event_hash !== expected) {
        throw new Error(`event chain broken at sequence ${row.seq}: event hash mismatch`);
      }

      const current = expectedCurrent.get(row.path);
      if (row.kind === "create") {
        if (current !== undefined || row.old_hash !== null || row.new_hash === null || row.size === null) {
          throw new Error(`invalid create transition at sequence ${row.seq}`);
        }
      } else if (row.kind === "modify") {
        if (current === undefined || row.old_hash !== current.hash || row.new_hash === null || row.size === null || row.new_hash === row.old_hash) {
          throw new Error(`invalid modify transition at sequence ${row.seq}`);
        }
      } else if (row.old_hash === null || row.new_hash !== null || row.size !== null || current === undefined || row.old_hash !== current.hash) {
        throw new Error(`invalid delete transition at sequence ${row.seq}`);
      }

      if (row.new_hash === null) {
        expectedCurrent.delete(row.path);
      } else {
        const content = blobs.get(row.new_hash);
        if (content === undefined || row.size !== content.byteLength) {
          throw new Error(`event blob mismatch at sequence ${row.seq}`);
        }
        expectedCurrent.set(row.path, { path: row.path, hash: row.new_hash, size: content.byteLength, updatedSeq: row.seq });
      }
      prevHash = row.event_hash;
      previousSeq = row.seq;
    }

    if (this.metadata("head_hash") !== prevHash) {
      throw new Error("metadata head hash does not match event chain");
    }

    const currentRows = this.database.prepare("SELECT path, hash, size, updated_seq FROM current_entries ORDER BY path").all() as unknown as CurrentRow[];
    const actualCurrent = new Map(currentRows.map((row) => [row.path, row]));
    for (const row of currentRows) {
      const expectedEntry = expectedCurrent.get(row.path);
      if (
        expectedEntry === undefined ||
        row.hash !== expectedEntry.hash ||
        row.size !== expectedEntry.size ||
        row.updated_seq !== expectedEntry.updatedSeq
      ) {
        throw new Error(`current entry mismatch: ${row.path}`);
      }
    }
    for (const path of expectedCurrent.keys()) {
      if (!actualCurrent.has(path)) {
        throw new Error(`current entry missing: ${path}`);
      }
    }

    return { events: rows.length, blobs: blobRows.length, headHash: prevHash };
  }
}
