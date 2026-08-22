import { access, mkdir, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { Effect } from "effect";
import { formatDiff } from "./core/diff.js";
import { EventStore } from "./core/store.js";
import { absolutePath, databasePath, ensureWorkspace, findWorkspace, jvcodeDir, pathFromArg } from "./core/paths.js";
import { isProcessRunning, readWatcherPid, reconcileWorkspace, runWatcher, startDetachedWatcher, stopWatcher } from "./core/watcher.js";

const HELP = `jvcode. Automatic local file history backed by SQLite.

Usage:
  jvcode init [directory]       Set up history and start the watcher
  jvcode watch [directory]      Run the watcher in the foreground
  jvcode stop [directory]       Stop the background watcher
  jvcode status [directory]     Show workspace tracking status
  jvcode history [path]         List events, optionally for one file
  jvcode show <path> <seq>      Print file bytes at an event sequence
  jvcode diff <path> <from> <to> Show changes between two event sequences
  jvcode restore <path> <seq>   Restore one file version
  jvcode verify [directory]     Verify event hashes and stored blobs
  jvcode doctor [directory]     Check watcher and database health
  jvcode help                  Show this help
`;

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function rootFromArg(directory: string | undefined): Promise<string> {
  const root = directory === undefined ? await findWorkspace() : resolve(directory);
  if (!(await exists(jvcodeDir(root)))) {
    throw new Error(`not a jvcode workspace: ${root}; run \`jvcode init\` first`);
  }
  return root;
}

function requireSequence(value: string | undefined): number {
  const seq = Number.parseInt(value ?? "", 10);
  if (!Number.isSafeInteger(seq) || seq < 1) {
    throw new Error("event sequence must be a positive integer");
  }
  return seq;
}

function printEvent(event: ReturnType<EventStore["events"]>[number]): void {
  const size = event.size === null ? "-" : `${event.size}b`;
  process.stdout.write(`${event.seq}\t${event.kind}\t${event.path}\t${size}\t${event.observedAt}\n`);
}

async function initCommand(directory: string | undefined): Promise<void> {
  const root = await ensureWorkspace(directory ?? process.cwd());
  const existed = await exists(databasePath(root));
  const store = await EventStore.open(root);
  await reconcileWorkspace(root, store);
  const summary = store.summary();
  store.close();
  const pid = await startDetachedWatcher(root);
  process.stdout.write(`${existed ? "jvcode already initialized" : "initialized jvcode workspace"}: ${root}\n`);
  process.stdout.write(`watcher: ${pid > 0 ? `pid ${pid}` : "starting"}; events: ${summary.events}\n`);
}

async function statusCommand(directory: string | undefined): Promise<void> {
  const root = await rootFromArg(directory);
  const store = await EventStore.open(root);
  const summary = store.summary();
  store.close();
  const pid = await readWatcherPid(root);
  process.stdout.write(`root: ${root}\n`);
  process.stdout.write(`watcher: ${pid === null ? "stopped" : isProcessRunning(pid) ? `running (pid ${pid})` : "stale pid"}\n`);
  process.stdout.write(`events: ${summary.events}\nfiles: ${summary.files}\nblobs: ${summary.blobs}\n`);
  process.stdout.write(`head: ${summary.headHash ?? "empty"}\n`);
}

async function historyCommand(pathArg: string | undefined): Promise<void> {
  const root = await findWorkspace(pathArg !== undefined && isAbsolute(pathArg) ? dirname(resolve(pathArg)) : process.cwd());
  const store = await EventStore.open(root);
  const path = pathArg === undefined ? undefined : pathFromArg(root, pathArg);
  const events = store.events(path);
  if (events.length === 0) {
    process.stdout.write("no events\n");
  } else {
    for (const event of events) {
      printEvent(event);
    }
  }
  store.close();
}

async function showCommand(pathArg: string | undefined, seqArg: string | undefined): Promise<void> {
  const root = await findWorkspace(pathArg !== undefined && isAbsolute(pathArg) ? dirname(resolve(pathArg)) : process.cwd());
  const path = pathFromArg(root, pathArg ?? "");
  const seq = requireSequence(seqArg);
  const store = await EventStore.open(root);
  const state = store.stateAt(path, seq);
  if (state === null) {
    store.close();
    throw new Error(`no history for ${path} at sequence ${seq}`);
  }
  if (state.hash === null) {
    store.close();
    throw new Error(`${path} was deleted at sequence ${state.seq}`);
  }
  const content = store.blob(state.hash);
  store.close();
  process.stdout.write(content);
}

async function diffCommand(pathArg: string | undefined, fromArg: string | undefined, toArg: string | undefined): Promise<void> {
  const root = await findWorkspace(pathArg !== undefined && isAbsolute(pathArg) ? dirname(resolve(pathArg)) : process.cwd());
  const path = pathFromArg(root, pathArg ?? "");
  const fromSeq = requireSequence(fromArg);
  const toSeq = requireSequence(toArg);
  const store = await EventStore.open(root);
  const fromState = store.stateAt(path, fromSeq);
  const toState = store.stateAt(path, toSeq);
  const from = fromState?.hash === null || fromState === null ? null : store.blob(fromState.hash);
  const to = toState?.hash === null || toState === null ? null : store.blob(toState.hash);
  const output = formatDiff({
    path,
    fromSeq,
    toSeq,
    fromHash: fromState?.hash ?? null,
    toHash: toState?.hash ?? null,
    from,
    to
  });
  store.close();
  process.stdout.write(output);
}

async function restoreCommand(pathArg: string | undefined, seqArg: string | undefined): Promise<void> {
  const root = await findWorkspace(pathArg !== undefined && isAbsolute(pathArg) ? dirname(resolve(pathArg)) : process.cwd());
  const path = pathFromArg(root, pathArg ?? "");
  const seq = requireSequence(seqArg);
  const store = await EventStore.open(root);
  const state = store.stateAt(path, seq);
  if (state === null) {
    store.close();
    throw new Error(`no history for ${path} at sequence ${seq}`);
  }
  const absolute = absolutePath(root, path);
  if (state.hash === null) {
    await rm(absolute, { force: true });
    process.stdout.write(`removed ${path} using sequence ${state.seq}\n`);
  } else {
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, store.blob(state.hash));
    process.stdout.write(`restored ${path} using sequence ${state.seq}\n`);
  }
  store.close();
}

async function verifyCommand(directory: string | undefined): Promise<void> {
  const root = await rootFromArg(directory);
  const store = await EventStore.open(root);
  const report = store.verify();
  store.close();
  process.stdout.write(`verified: ${report.events} events, ${report.blobs} blobs\n`);
  process.stdout.write(`head: ${report.headHash ?? "empty"}\n`);
}

async function doctorCommand(directory: string | undefined): Promise<void> {
  const root = await rootFromArg(directory);
  const pid = await readWatcherPid(root);
  const store = await EventStore.open(root);
  const report = store.verify();
  store.close();
  process.stdout.write(`root: ${root}\n`);
  process.stdout.write(`database: healthy (${report.events} events, ${report.blobs} blobs)\n`);
  process.stdout.write(`watcher: ${pid === null ? "not running" : isProcessRunning(pid) ? `running (pid ${pid})` : "stale pid"}\n`);
}

export async function execute(argv: string[] = process.argv.slice(2)): Promise<void> {
  const [command = "help", ...args] = argv;
  switch (command) {
    case "help":
    case "--help":
    case "-h":
      process.stdout.write(HELP);
      return;
    case "init":
      await initCommand(args[0]);
      return;
    case "watch":
      await runWatcher(await rootFromArg(args[0]));
      return;
    case "stop":
      process.stdout.write((await stopWatcher(await rootFromArg(args[0]))) ? "watcher stopped\n" : "watcher not running\n");
      return;
    case "status":
      await statusCommand(args[0]);
      return;
    case "history":
    case "log":
      await historyCommand(args[0]);
      return;
    case "show":
      await showCommand(args[0], args[1]);
      return;
    case "diff":
      await diffCommand(args[0], args[1], args[2]);
      return;
    case "restore":
      await restoreCommand(args[0], args[1]);
      return;
    case "verify":
      await verifyCommand(args[0]);
      return;
    case "doctor":
      await doctorCommand(args[0]);
      return;
    default:
      throw new Error(`unknown command: ${command}\n\n${HELP}`);
  }
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const program = Effect.tryPromise({
    try: () => execute(argv),
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause)))
  });
  try {
    await Effect.runPromise(program);
  } catch (error) {
    process.stderr.write(`jvcode: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
