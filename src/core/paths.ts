import { access, mkdir, readdir, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

export const JV_DIR = ".jvcode";
export const DB_NAME = "events.sqlite";
export const PID_NAME = "watcher.pid";

export function jvcodeDir(root: string): string {
  return join(root, JV_DIR);
}

export function databasePath(root: string): string {
  return join(jvcodeDir(root), DB_NAME);
}

export function pidPath(root: string): string {
  return join(jvcodeDir(root), PID_NAME);
}

export function normalizeRelativePath(path: string): string {
  const portable = path.replaceAll("\\", "/");
  const segments = portable.split("/");
  if (segments.includes("..")) {
    throw new Error(`tracked path escapes workspace: ${path}`);
  }
  const normalized = posix.normalize(portable);
  if (!portable || normalized === ".") {
    throw new Error("tracked path cannot be empty");
  }
  if (normalized.startsWith("/") || normalized === ".." || normalized.startsWith("../") || /^[A-Za-z]:\//.test(normalized)) {
    throw new Error(`tracked path escapes workspace: ${path}`);
  }
  if (normalized === JV_DIR || normalized.startsWith(`${JV_DIR}/`)) {
    throw new Error(".jvcode is reserved for jvcode metadata");
  }
  return normalized;
}

export function relativePath(root: string, absolutePath: string): string {
  const rel = relative(root, absolutePath);
  return normalizeRelativePath(rel);
}

export function absolutePath(root: string, trackedPath: string): string {
  const normalized = normalizeRelativePath(trackedPath);
  return resolve(root, normalized.split("/").join(sep));
}

export async function ensureDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export async function ensureWorkspace(path: string): Promise<string> {
  const root = resolve(path);
  await ensureDirectory(root);
  return root;
}

export async function findWorkspace(start = process.cwd()): Promise<string> {
  let current = resolve(start);
  while (true) {
    try {
      await access(jvcodeDir(current), constants.F_OK);
      return current;
    } catch {
      const parent = dirname(current);
      if (parent === current) {
        throw new Error("not inside a jvcode workspace; run `jvcode init` first");
      }
      current = parent;
    }
  }
}

export async function listRegularFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === JV_DIR && directory === root) {
        continue;
      }
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolute);
      } else if (entry.isFile()) {
        files.push(absolute);
      } else if (entry.isSymbolicLink()) {
        // Symlinks can point outside the workspace. Keep v0 deterministic and safe.
        continue;
      }
    }
  };
  await visit(root);
  return files.sort();
}

export async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

export function pathFromArg(root: string, value: string): string {
  return isAbsolute(value) ? relativePath(root, value) : normalizeRelativePath(value);
}
