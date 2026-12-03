import { lstatSync, mkdirSync, readdirSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

export type LinkPlace = { exists(path: string): boolean; target(path: string): string };

const local: LinkPlace = {
  exists(path) {
    try { lstatSync(path); return true; } catch { return false; }
  },
  target: (path) => path,
};

export function linkListOf(value: unknown, at: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error(`${at} must be a list of paths relative to the main repository.`);
  for (const entry of value) {
    const parts = typeof entry === "string" ? entry.split("/") : [];
    const folder = parts.at(-1) === "*" ? parts.slice(0, -1) : parts;
    if (!folder.length || folder.some((part) => !part || part === "." || part === ".." || part.includes("*") || part.includes("\0"))) {
      throw new Error(`${at}: ${JSON.stringify(entry)} must be a path relative to the main repository, optionally ending in /*.`);
    }
  }
  return value as string[];
}

function isFolder(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

function throughSymlink(worktree: string, path: string): boolean {
  const parts = path.split("/").slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    try { if (lstatSync(join(worktree, ...parts.slice(0, i))).isSymbolicLink()) return true; }
    catch { return false; }
  }
  return false;
}

function linkOne(main: string, worktree: string, path: string, place: LinkPlace): string | undefined {
  let from: string;
  try { from = realpathSync(join(main, path)); } catch { return undefined; }
  const to = join(worktree, path);
  if (throughSymlink(worktree, path) || place.exists(to)) return undefined;
  mkdirSync(dirname(to), { recursive: true });
  try { symlinkSync(place.target(from), to); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return undefined;
    throw e;
  }
  return path;
}

export function linkInto(main: string, worktree: string, link: readonly string[], place: LinkPlace = local): string[] {
  const linked: string[] = [];
  for (const entry of linkListOf(link, "link") ?? []) {
    const paths = entry.endsWith("/*")
      ? (isFolder(join(main, entry.slice(0, -2))) ? readdirSync(join(main, entry.slice(0, -2))).sort().map((name) => `${entry.slice(0, -2)}/${name}`) : [])
      : [entry];
    for (const path of paths) {
      const done = linkOne(main, worktree, path, place);
      if (done) linked.push(done);
    }
  }
  return linked;
}
