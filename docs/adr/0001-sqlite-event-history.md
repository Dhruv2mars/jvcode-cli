# Store canonical history as an immutable SQLite event log

The canonical history lives in `.jvcode/events.sqlite`, not in Git metadata or filesystem snapshots. Each stable file change appends one event that points to a content-addressed blob, so old and new file bytes remain available while identical bytes are stored once. SQLite triggers reject updates and deletes through the normal database connection, and a hash chain lets `jvcode verify` detect edits that bypass those guards.

This keeps the local MVP automatic and replayable. The current file map is a derived cache for fast status and reconciliation, not canonical history.
