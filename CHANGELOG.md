# Changelog

## 0.0.8 - 2026-08-22

- Expand the README with the product model, setup flow, commands, event semantics, limits, and roadmap.
- Add the architecture guide, project changelog, and package links for the public docs.
- Ship the expanded docs in the npm package.

## 0.0.7 - 2026-08-22

- Wait for watcher readiness before `init` returns.
- Wait for watcher process exit before `stop` succeeds.
- Tighten the stable-write window and add watcher lifecycle coverage.
- Publish the package with GitHub Actions OIDC provenance.

## 0.0.6 - 2026-08-22

- Add `jvcode diff` for text hunks and binary change metadata.
- Verify the published package against text and binary registry smoke flows.

## 0.0.5 - 2026-08-21

- Verify blob bytes, event transitions, event links, and current-file projections.
- Detect current-entry tampering through `verify`.

## 0.0.4 - 2026-08-21

- Serialize watcher captures through a queue.
- Reconcile after watcher startup.
- Reject unsafe tracked paths.

## 0.0.3 - 2026-08-21

- Add the public npm and GitHub release pipeline.

## 0.0.2 - 2026-08-21

- Publish the initial package metadata and release workflow.

## 0.0.1

- Start the SQLite event-history CLI foundation.
