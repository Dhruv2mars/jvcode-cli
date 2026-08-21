# Keep v0 startup automatic without installing an OS service

`jvcode init` starts a detached watcher and every later jvcode command reconciles missed changes. v0 does not install launchd, systemd, or Task Scheduler entries, because per-workspace OS service ownership needs platform-specific lifecycle and uninstall rules. A future release can add opt-in login startup after measuring whether users need capture across reboots.
