import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { excludeListOf, syncExcludes } from "./exclude.ts";
import { linkInto, linkListOf } from "./link.ts";

export type WorktreeReady = { worktree: string; main: string; machine?: string; how: "created" | "restored" | "rebuilt" };

export const settingsFile = fileURLToPath(new URL("./plugin.json", import.meta.url));

export function worktreeSettings(file = settingsFile): { link: string[]; exclude: string[] } {
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${file} must hold an object.`);
  const odd = Object.keys(value).find(key => key !== "link" && key !== "exclude");
  if (odd) throw new Error(`${file}: unknown field ${odd}.`);
  const { link, exclude } = value as { link?: unknown; exclude?: unknown };
  return { link: linkListOf(link, `${file}: link`) ?? [], exclude: excludeListOf(exclude, `${file}: exclude`) };
}

export function worktreeReady(event: WorktreeReady, file = settingsFile): void {
  const { link, exclude } = worktreeSettings(file);
  syncExcludes(event.main, exclude);
  if (!event.machine && link.length) linkInto(event.main, event.worktree, link);
}
