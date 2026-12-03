import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { linkInto, linkListOf } from "./link.ts";

export type WorktreeReady = { worktree: string; main: string; machine?: string; how: "created" | "restored" | "rebuilt" };

export const settingsFile = fileURLToPath(new URL("./plugin.json", import.meta.url));

export function linkSetting(file = settingsFile): string[] {
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${file} must hold an object.`);
  const odd = Object.keys(value).find((key) => key !== "link");
  if (odd) throw new Error(`${file}: unknown field ${odd}.`);
  return linkListOf((value as { link?: unknown }).link, `${file}: link`) ?? [];
}

export function worktreeReady(event: WorktreeReady, file = settingsFile): void {
  if (event.machine) return;
  const link = linkSetting(file);
  if (link.length) linkInto(event.main, event.worktree, link);
}
