# jvcode history

This context names the user-facing concepts in jvcode. It keeps the product language separate from Git's snapshot and branch model.

## Product promise

jvcode gives an ordinary folder an automatic local timeline. A user runs `init` once, then keeps working normally. Stable filesystem writes become immutable events in `.jvcode/events.sqlite`; older file bytes remain addressable without a Git dependency.

The local MVP has no remote, account, telemetry, branch, merge, or reboot service. It records stable file states, not editor keystrokes, and a restart can reconcile only the state that exists when the watcher starts.

## History

**Event**:
A durable record that a tracked file changed. An event points to the file bytes that existed after the change, or records that the file was removed.
_Avoid_: Commit, snapshot

**Version**:
The bytes for one file at one event sequence. Versions remain addressable after later edits.
_Avoid_: Revision, commit

**Blob**:
One content-addressed byte sequence stored once and reused by every event with identical content.
_Avoid_: File copy, snapshot

**Timeline**:
The ordered event history for one local workspace.
_Avoid_: Branch, repository history

**Workspace**:
The ordinary directory whose files jvcode watches and records.
_Avoid_: Working tree, checkout

## Runtime

**Watcher**:
The background process that observes stable filesystem writes and appends events without a manual save command.
_Avoid_: Hook, daemon commit

**Restore**:
Writing a selected file version back into the workspace. The write is itself observed as a new event.
_Avoid_: Checkout, reset, revert

**Verification**:
Checking event order, hash links, and blob contents for tampering or corruption.
_Avoid_: fsck, integrity check

## Vocabulary rules

Use **event** for one observed file change and **timeline** for the ordered history. Use **version** for the bytes represented by one file event. Do not describe the system as making commits or snapshots. `restore` writes an older version as a new event; it does not rewrite the timeline.
