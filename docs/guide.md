# jvcode-cli architecture guide

This guide explains the product model behind jvcode-cli. The [README](../README.md) is the user entry point. This document explains what the watcher records, what SQLite stores, and where the current product boundary is.

## Product contract

jvcode-cli watches an ordinary directory and gives it a local, automatic file timeline. A user sets up the workspace once. After that, normal editor and shell writes become history without a manual save step.

jvcode is independent of Git. It does not invoke Git, inspect `.git`, or use Git's commit, branch, merge, or remote model. A workspace can contain both `.git` and `.jvcode`, but the two systems do not share state.

The current release is local only. The SQLite file is the source of history. There is no server, login, sync protocol, or hosted backup.

## Runtime flow

The capture path is:

```text
filesystem write
    -> chokidar watcher
    -> stable-write wait
    -> serialized CaptureQueue
    -> EventStore.observe
    -> SQLite transaction
```

### Setup

`jvcode init` does four things:

1. It creates the target directory when needed.
2. It opens `.jvcode/events.sqlite` and reconciles the files that exist now.
3. It starts a detached watcher.
4. It waits until the watcher has completed its startup reconciliation and written its ready PID before returning.

That final wait closes the startup gap where a user could edit a file before the watcher was listening. `jvcode stop` sends the shutdown signal and waits for the watcher process to exit before reporting success.

### Capture

The watcher ignores `.jvcode` itself. It handles regular files, including binary files, and skips symbolic links. A write is captured after the file reaches a stable state. This avoids recording a partial file while an editor is still writing, but it also means that several writes inside the stability window can become one observation. The watcher does not see editor keystrokes.

When the watcher starts after being stopped or interrupted, it reconciles the state on disk. It can record the state that exists at startup. It cannot recover intermediate bytes that were written and replaced while no watcher was running.

## SQLite data model

The database lives at `.jvcode/events.sqlite`.

### `blobs`

`blobs` stores file bytes by SHA-256 hash. The same bytes are stored once, even when more than one event points to them. Blob rows are append-only under the normal SQLite connection.

### `events`

`events` is the canonical timeline. Each row has:

- an increasing sequence number
- an event hash
- the previous event hash
- `create`, `modify`, or `delete`
- the normalized relative path
- the old and new blob hashes when applicable
- the resulting file size
- an ISO timestamp

The event hash covers these fields, including the previous hash. A chain mismatch exposes a changed or missing row.

### `current_entries`

`current_entries` is a derived map of the files that currently exist. It points to the latest blob and sequence for each path. It is a performance projection, not the source of truth. `verify` rebuilds the expected map from `events` and compares it with this table.

### Transactions

`EventStore.observe` appends a new blob when needed, inserts the event, updates the current projection, and moves the chain head in one SQLite transaction. If the transaction fails, the event and projection do not partially advance.

## Event lifecycle

For one path, the valid transitions are:

```text
missing --create--> present
present --modify--> present
present --delete--> missing
missing --create--> present
```

The last transition is what makes restoring a deleted file an ordinary new event. A restore never edits an old row. It writes bytes to disk, and the watcher records the resulting state.

Identical content does not create a duplicate event. A change must produce a different content hash from the current entry. Deleting a file removes it from `current_entries`, but its previous blob remains addressable through the event timeline.

## Reading and recovery

The CLI exposes the timeline without requiring database access:

- `history` lists event rows in sequence order.
- `show` reads the bytes represented by a file at a selected sequence.
- `diff` compares two file states. UTF-8 text gets line edits; binary data gets hashes and byte sizes.
- `restore` writes a selected state into the workspace and lets the watcher record that write.
- `status` reads the current projection and watcher PID.
- `doctor` combines watcher state with database verification.

There is no implicit undo stack. `restore` is explicit, and its write remains part of the immutable timeline.

## Verification and tamper boundary

SQLite triggers reject normal updates and deletes on `events` and `blobs`. The event hash chain then adds a second check across row contents and ordering. `verify` checks:

1. every blob's stored size and SHA-256 bytes
2. event sequence order and previous-hash links
3. create, modify, and delete transition rules
4. every event's referenced blob and size
5. the metadata chain head
6. the derived `current_entries` projection

This is tamper evidence for a local workspace. It is not a hardware write-once guarantee. Anyone who can replace the entire `.jvcode` directory can also replace the evidence. v0.0.8 has no encryption, authentication, remote copy, or hosted recovery.

## Workspace boundaries

The watcher records regular files below the workspace root. It rejects absolute paths, drive-letter paths, parent traversal, and `.jvcode` paths. Symlinks are skipped because their target can be outside the workspace.

The current process model starts a watcher from `init`. It does not install a per-user launch agent, systemd unit, Windows task, or other reboot service. If the operating system ends the watcher, run `jvcode init` again to reconcile and restart it. That restart boundary is a planned product area, not a hidden behavior.

## Goals and roadmap

The local foundation is meant to answer one question well: "What bytes did this file have, and when did that state enter the timeline?"

The next product decisions are deliberately separate from the storage contract:

- per-user watcher startup and health checks
- throughput measurements for stable writes and larger workspaces
- clearer recovery UX and undo/redo semantics
- remote storage only after local event semantics have real usage data

The [living progress page](https://46so04zhms7o.postplan.dev) records what is implemented and what remains open. The [ADRs](adr/) record the decisions that constrain the local MVP.
