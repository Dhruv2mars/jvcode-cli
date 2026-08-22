# jvcode-cli

Automatic local file history, backed by SQLite.

jvcode watches a workspace like autosave. Every stable create, modify, or delete becomes an append-only event. Old file bytes stay available through content-addressed blobs. No `.git`, no manual save command, no remote service.

## Requirements

- Node.js 22.5 or newer
- macOS, Linux, or Windows

## Quick start

```sh
npx jvcode-cli init my-project
cd my-project
echo hello > note.txt
jvcode status
jvcode history note.txt
jvcode verify
```

`init` starts a detached watcher and waits until it is ready, so the workspace is safe to edit as soon as the command returns. The watcher records stable filesystem writes and reconciles changes made while it was offline. `stop` waits for the watcher to finish shutting down.

## Commands

```text
jvcode init [directory]
jvcode watch [directory]
jvcode stop [directory]
jvcode status [directory]
jvcode history [path]
jvcode show <path> <event-seq>
jvcode diff <path> <from-seq> <to-seq>
jvcode restore <path> <event-seq>
jvcode verify [directory]
jvcode doctor [directory]
```

History is local. Branches, merges, and remotes are intentionally not part of this first release.

## Immutability boundary

The CLI only appends events and blobs. SQLite triggers reject normal update/delete attempts, while each event links to the previous event hash. `jvcode verify` also checks blob bytes, event transitions, and the current-file projection against history. A local owner can still replace the database file with filesystem access. Verification makes that kind of tampering detectable; it cannot make a local disk physically immutable.

## Development

```sh
bun install
bun run typecheck
bun test
bun run build
```

The CLI uses Node's built-in `node:sqlite`, so the published package has no native SQLite addon to compile.
