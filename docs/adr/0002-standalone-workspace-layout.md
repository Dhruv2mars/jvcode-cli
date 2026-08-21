# Use a standalone `.jvcode` workspace directory

jvcode does not read or write `.git`. `jvcode init` creates `.jvcode/events.sqlite` beside ordinary project files, leaving the workspace usable without Git and avoiding Git's snapshot vocabulary. Remote sync, branches, and merge semantics stay outside the local MVP until the event model has real usage data.
