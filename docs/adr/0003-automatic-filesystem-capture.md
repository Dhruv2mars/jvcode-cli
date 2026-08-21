# Start capture from one init command

The first setup command starts a detached watcher, and the watcher reconciles the workspace when it starts. Users do not run save, add, or commit commands. Capture happens after a filesystem write reaches a stable state, because a CLI cannot observe editor keystrokes reliably across all applications and operating systems. v0 records every regular file, including binary content, with content-addressed deduplication; event coalescing and fine-grained text deltas can be added after throughput measurements.
