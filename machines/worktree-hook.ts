import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { existsThere, insidePath, machineNamed, macRepos, places } from "./machine-provider.ts";

type WorktreeReady = { worktree: string; main: string; machine?: string; how: "created" | "restored" | "rebuilt" };
type Linker = { linkInto(main: string, worktree: string, link: readonly string[], place: { exists(path: string): boolean; target(path: string): string }): string[] };

const linker = fileURLToPath(new URL("../worktrees/link.ts", import.meta.url));

function under(folder: string, path: string): string | undefined {
  const rest = relative(folder, path);
  return !rest || rest === ".." || rest.startsWith(`..${sep}`) || isAbsolute(rest) ? undefined : rest;
}

export function macRepoOf(clone: string, machine: string, repos = macRepos()): string {
  const there = places(machine).repos;
  const name = under(there, clone) ?? (existsSync(there) ? under(realpathSync(there), clone) : undefined);
  if (!name) throw new Error(`${clone} is not under the machine ${machine}'s repos folder ${there}, so its Mac repository is unknown.`);
  return join(repos, name);
}

export function worktreeReady(event: WorktreeReady, repos = macRepos()): void {
  if (!event.machine) return;
  const link = machineNamed(event.machine).link;
  if (!link?.length) return;
  if (!existsSync(linker)) throw new Error(`linking needs the worktrees plugin installed beside machines; ${linker} is missing.`);
  const { linkInto } = createRequire(import.meta.url)(linker) as Linker;
  const repo = macRepoOf(event.main, event.machine, repos);
  if (!existsSync(repo)) throw new Error(`${repo} does not exist, so nothing is linked into ${event.worktree}.`);
  linkInto(repo, event.worktree, link, { exists: (path) => existsThere(path) ?? existsSync(path), target: insidePath });
}
