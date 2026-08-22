# jvcode-cli

Automatic local file history for ordinary folders.

jvcode-cli is a standalone alternative to Git for people who want an autosave-like timeline. It watches a workspace, records stable file changes as an append-only event log, and keeps old file bytes in SQLite. It does not read or write Git metadata. You do not run `add`, `commit`, or `save` commands.

The history is local. There is no remote service, account, telemetry, branch model, or merge model in the current release.

## What it does

When a file changes, jvcode records:

- the event kind: `create`, `modify`, or `delete`
- the relative path
- the previous and new content hashes when they exist
- the file size
- the observation time
- a hash link to the previous event

The file bytes are stored once as content-addressed blobs. An older version remains available after the file changes or is deleted. Writing an older version back with `restore` creates a new event, so the timeline does not move backward.

## Quick start

Install the CLI once:

```sh
npm install --global jvcode-cli
```

Set up a normal folder:

```sh
jvcode init my-project
cd my-project
printf 'hello\n' > note.txt
jvcode history note.txt
jvcode verify
```

`init` creates the local `.jvcode` directory, reconciles the existing files, starts a detached watcher, and waits until that watcher is ready. The command returns only after the workspace is safe to edit. `stop` waits for the watcher process to exit.

For a one-off run without a global install:

```sh
npx --yes --package=jvcode-cli@latest -- jvcode init my-project
npx --yes --package=jvcode-cli@latest -- jvcode status my-project
```

## Workspace layout

jvcode leaves ordinary project files where they are and adds one sidecar directory:

```text
my-project/
├── .jvcode/
│   ├── events.sqlite       canonical event history
│   └── watcher.pid          present while the watcher is running
└── your files...
```

SQLite may also create temporary `events.sqlite-wal` and `events.sqlite-shm` files while the database is active. Do not edit or delete `.jvcode` while the watcher is running. jvcode ignores this directory and never touches `.git`.

## How it works

1. `init` opens or creates `.jvcode/events.sqlite` and reconciles the current workspace.
2. The watcher observes regular-file create, change, and delete events. It waits for a file to reach a stable state before reading it.
3. The capture queue serializes observations. Identical bytes are deduplicated by SHA-256 hash.
4. The event row and any new blob are appended in one SQLite transaction.
5. The event hash links to the previous event hash. `verify` replays the timeline and checks blobs, transitions, links, and the derived current-file map.

The canonical history is the `events` and `blobs` data. `current_entries` is only a derived projection used to make status and reconciliation fast.

## Commands

| Command | Purpose |
| --- | --- |
| `jvcode init [directory]` | Create the workspace metadata, reconcile files, and start the ready watcher. |
| `jvcode watch [directory]` | Run the watcher in the foreground. Useful for debugging. |
| `jvcode stop [directory]` | Stop the background watcher and wait for its exit. |
| `jvcode status [directory]` | Show watcher state, event count, file count, blob count, and the chain head. |
| `jvcode history [path]` | List the event timeline, optionally for one file. |
| `jvcode show <path> <event-seq>` | Print the bytes for the latest state at an event sequence. |
| `jvcode diff <path> <from-seq> <to-seq>` | Show text hunks or binary metadata between two states. |
| `jvcode restore <path> <event-seq>` | Write a selected state back to disk. The write becomes a new event. |
| `jvcode verify [directory]` | Check event links, transitions, blobs, and the current projection. |
| `jvcode doctor [directory]` | Combine database verification with watcher health. |

There is intentionally no `add`, `commit`, `branch`, `merge`, or `remote` command.

## Event semantics

| Event | Previous state | New state |
| --- | --- | --- |
| `create` | no current entry | file bytes and a new blob |
| `modify` | current file bytes | different file bytes and a blob, or a reused blob hash |
| `delete` | current file bytes | no current entry; the old blob remains |

The watcher records stable filesystem writes, not editor keystrokes. Writes that occur inside the stability window can coalesce. A watcher restart reconciles the state that exists when it starts; it cannot recover intermediate versions that were written and replaced while the watcher was offline. Symlinks are skipped for safety. Directories are not events.

## Immutability and its limits

The `events` and `blobs` tables reject normal update and delete statements through SQLite triggers. Every event contains a hash of its canonical fields and the previous event hash. `verify` checks the full chain and makes ordinary corruption or projection drift visible.

This is local tamper evidence, not a physical write-once disk. A person with filesystem access can replace the whole `.jvcode` directory or rewrite every database row. jvcode has no encryption, remote backup, authentication, or recovery service in v0.0.8. Treat the workspace and its SQLite file as local data.

## Goals and non-goals

The current goals are:

- automatic local history with no manual save step
- immutable, addressable file bytes
- fast append and replay through SQLite
- a normal folder layout with no Git dependency
- useful recovery tools for inspecting and restoring files

The current non-goals are:

- Git interoperability or a hidden Git repository
- branches, merges, remotes, or cloud synchronization
- editor-keystroke capture or guaranteed recovery of offline intermediate writes
- undo and redo commands beyond the explicit `restore` operation
- per-user OS startup integration after a reboot

The next work is tracked on the [living progress page](https://46so04zhms7o.postplan.dev). The restart boundary, throughput measurements, recovery UX, and any future remote model are kept separate from the local event semantics.

## Requirements

- Node.js 22.5 or newer
- npm, if installing globally or using `npx`
- macOS, Linux, or Windows

The package uses Node's built-in `node:sqlite`. It has no native SQLite addon to compile.

## Development

```sh
bun install
bun run typecheck
bun run test
bun run build
bun run pack:check
```

The test suite covers event storage, path safety, diffs, tamper detection, queue ordering, and watcher readiness. Release tags are checked by GitHub Actions before the package is published to npm with trusted provenance.

## Releases and project documents

The latest published package is [jvcode-cli@0.0.8](https://www.npmjs.com/package/jvcode-cli). The matching [GitHub release](https://github.com/Dhruv2mars/jvcode-cli/releases/tag/v0.0.8) contains the package tarball and checksum file.

- [Architecture guide](docs/guide.md)
- [Project vocabulary](CONTEXT.md)
- [Architecture decisions](docs/adr/)
- [Living progress page](https://46so04zhms7o.postplan.dev)
- [Changelog](CHANGELOG.md)
