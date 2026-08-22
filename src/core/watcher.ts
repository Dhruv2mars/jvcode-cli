import { readFile, readFile as readText, rm, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sep } from "node:path";
import chokidar from "chokidar";
import { EventStore } from "./store.js";
import { absolutePath, ensureDirectory, isRegularFile, jvcodeDir, listRegularFiles, pidPath, relativePath } from "./paths.js";

const WATCHER_READY_TIMEOUT_MS = 15_000;
const WATCHER_POLL_MS = 50;

export class CaptureQueue {
  private tail = Promise.resolve();

  enqueue(task: () => Promise<void> | void): Promise<void> {
    const next = this.tail.then(task, task);
    this.tail = next.catch(() => undefined);
    return next;
  }

  async drain(): Promise<void> {
    await this.tail;
  }
}

function isJvcodePath(root: string, candidate: string): boolean {
  const metadata = jvcodeDir(root);
  return candidate === metadata || candidate.startsWith(`${metadata}${sep}`);
}

export async function readWatcherPid(root: string): Promise<number | null> {
  try {
    const value = await readText(pidPath(root), "utf8");
    const pid = Number.parseInt(value.trim(), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export function isProcessRunning(pid: number | null): boolean {
  if (pid === null) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function writeWatcherPid(root: string): Promise<void> {
  await ensureDirectory(jvcodeDir(root));
  await writeFile(pidPath(root), `${process.pid}\n`, "utf8");
}

async function clearWatcherPid(root: string, expectedPid?: number): Promise<void> {
  try {
    const pid = await readWatcherPid(root);
    if (pid === process.pid || pid === null || (expectedPid !== undefined && pid === expectedPid)) {
      await rm(pidPath(root), { force: true });
    }
  } catch {
    // Cleanup must not mask the shutdown path.
  }
}

async function waitForWatcherReady(root: string, previousPid: number | null, childPid: number): Promise<number> {
  const deadline = Date.now() + WATCHER_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const pid = await readWatcherPid(root);
    if (pid !== null && pid !== previousPid && isProcessRunning(pid)) {
      return pid;
    }
    await delay(WATCHER_POLL_MS);
  }

  try {
    process.kill(childPid, "SIGTERM");
  } catch {
    // The child may have already exited while it was starting.
  }
  throw new Error(`watcher did not become ready within ${WATCHER_READY_TIMEOUT_MS / 1000}s`);
}

async function waitForWatcherExit(root: string, pid: number): Promise<void> {
  const deadline = Date.now() + WATCHER_READY_TIMEOUT_MS;
  while (isProcessRunning(pid) && Date.now() < deadline) {
    await delay(WATCHER_POLL_MS);
  }
  if (isProcessRunning(pid)) {
    throw new Error(`watcher did not stop within ${WATCHER_READY_TIMEOUT_MS / 1000}s`);
  }
  await clearWatcherPid(root, pid);
}

export async function reconcileWorkspace(root: string, store: EventStore): Promise<void> {
  const seen = new Set<string>();
  for (const absolute of await listRegularFiles(root)) {
    const trackedPath = relativePath(root, absolute);
    const bytes = await readFile(absolute);
    store.observe(trackedPath, bytes);
    seen.add(trackedPath);
  }

  for (const current of store.currentEntries()) {
    if (!seen.has(current.path)) {
      store.observe(current.path, null);
    }
  }
}

async function capturePath(root: string, store: EventStore, candidate: string, deleted: boolean): Promise<void> {
  if (isJvcodePath(root, candidate)) {
    return;
  }
  const trackedPath = relativePath(root, candidate);
  if (deleted) {
    store.observe(trackedPath, null);
    return;
  }
  if (!(await isRegularFile(candidate))) {
    return;
  }
  try {
    store.observe(trackedPath, await readFile(candidate));
  } catch (error) {
    const code = error as NodeJS.ErrnoException;
    if (code.code !== "ENOENT") {
      throw error;
    }
  }
}

export async function runWatcher(root: string): Promise<void> {
  const existingPid = await readWatcherPid(root);
  if (existingPid !== null && existingPid !== process.pid && isProcessRunning(existingPid)) {
    throw new Error(`watcher already running with pid ${existingPid}`);
  }

  const store = await EventStore.open(root);
  const queue = new CaptureQueue();

  const watcher = chokidar.watch(root, {
    ignored: (candidate) => isJvcodePath(root, candidate),
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 10 },
    persistent: true
  });

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    await watcher.close();
    await queue.drain();
    store.close();
    await clearWatcherPid(root);
  };

  try {
    const enqueueCapture = (candidate: string, deleted: boolean): void => {
      void queue.enqueue(() => capturePath(root, store, candidate, deleted)).catch((error: unknown) => {
        process.stderr.write(`jvcode watcher: ${String(error)}\n`);
      });
    };

    watcher.on("add", (candidate) => {
      enqueueCapture(candidate, false);
    });
    watcher.on("change", (candidate) => {
      enqueueCapture(candidate, false);
    });
    watcher.on("unlink", (candidate) => {
      enqueueCapture(candidate, true);
    });
    watcher.on("error", (error) => {
      process.stderr.write(`jvcode watcher: ${String(error)}\n`);
    });

    await new Promise<void>((resolve, reject) => {
      watcher.once("ready", resolve);
      watcher.once("error", reject);
    });
    await queue.enqueue(() => reconcileWorkspace(root, store));
    await writeWatcherPid(root);
    await new Promise<void>((resolve) => {
      const shutdown = (): void => {
        void close().finally(resolve);
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    });
  } finally {
    await close();
  }
}

export async function startDetachedWatcher(root: string): Promise<number> {
  const existingPid = await readWatcherPid(root);
  if (existingPid !== null && isProcessRunning(existingPid)) {
    return existingPid;
  }
  const builtEntrypoint = fileURLToPath(new URL("../cli.js", import.meta.url));
  const sourceEntrypoint = fileURLToPath(new URL("../cli.ts", import.meta.url));
  const tsxEntrypoint = fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url));
  const args = (await isRegularFile(builtEntrypoint))
    ? [builtEntrypoint, "watch", root]
    : (await isRegularFile(tsxEntrypoint))
      ? [tsxEntrypoint, sourceEntrypoint, "watch", root]
      : ["--import", "tsx", sourceEntrypoint, "watch", root];
  const child = spawn(process.execPath, args, {
    cwd: root,
    detached: true,
    stdio: "ignore",
    env: { ...process.env, JV_CODE_WATCHER: "1" }
  });
  child.unref();
  if (child.pid === undefined) {
    throw new Error("watcher process did not start");
  }
  return waitForWatcherReady(root, existingPid, child.pid);
}

export async function stopWatcher(root: string): Promise<boolean> {
  const pid = await readWatcherPid(root);
  if (pid === null || !isProcessRunning(pid)) {
    await clearWatcherPid(root, pid ?? undefined);
    return false;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch (error) {
    const code = error as NodeJS.ErrnoException;
    if (code.code !== "ESRCH") {
      throw error;
    }
  }
  await waitForWatcherExit(root, pid);
  return true;
}
