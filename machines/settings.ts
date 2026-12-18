import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Machine = { name: string; run: string[]; files?: string; shared: string[]; env: Record<string, string>; repos: string; worktrees: string; prompt?: string; link?: string[]; launch?: string[] };
export type Route = { pattern: string; machine: string };
export type Local = { repos: string; worktrees: string };
type Settings = { machines: Machine[]; route: Route[]; local?: Local };

export const settingsFile = fileURLToPath(new URL("./plugin.json", import.meta.url));
let cache: { version: string; settings: Settings } | undefined;

export function settings(): Settings {
  try {
    const stat = statSync(settingsFile);
    const version = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
    if (version === cache?.version) return cache.settings;
    const parsed = parseSettings(JSON.parse(readFileSync(settingsFile, "utf8")));
    cache = { version, settings: parsed };
    return parsed;
  } catch (e) { throw new Error(`${settingsFile}: ${e instanceof Error ? e.message : String(e)}`); }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function folder(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^(\/|~\/)[^\0]*[^/]$/.test(value) || value.split("/").includes("..")) throw new Error(`${name} must be a folder, starting with / or ~/.`);
  return value;
}

function machineOf(name: string, value: unknown): Machine {
  const at = `machines.${name}`;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name)) throw new Error(`${at}: a machine's name is letters, digits, ., _ and -.`);
  if (!record(value)) throw new Error(`${at} must be an object.`);
  const odd = Object.keys(value).find(key => !["run", "files", "shared", "env", "repos", "worktrees", "prompt", "link", "launch"].includes(key));
  if (odd) throw new Error(`unknown field ${at}.${odd}.`);
  if (!Array.isArray(value.run) || !value.run.length || !value.run.every(word => typeof word === "string" && word.length)) throw new Error(`${at}.run must be the command that runs a command on the machine, as a list of words.`);
  if (value.files !== undefined && (typeof value.files !== "string" || !/^(\/|~\/)[^\0]*[^/]$/.test(value.files))) throw new Error(`${at}.files must be the folder where the machine's files show up here, starting with / or ~/.`);
  if (value.shared !== undefined && (!Array.isArray(value.shared) || !value.shared.every(path => typeof path === "string" && /^\/[^\0]*[^/]$/.test(path)))) throw new Error(`${at}.shared must list folders that have the same path on both sides, each starting with /.`);
  if (value.env !== undefined && (!record(value.env) || !Object.entries(value.env).every(([key, text]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof text === "string"))) throw new Error(`${at}.env must map variable names to text, set for every session on the machine.`);
  if (value.prompt !== undefined && (typeof value.prompt !== "string" || !value.prompt.trim())) throw new Error(`${at}.prompt must be nonempty text.`);
  if (value.launch !== undefined && (!Array.isArray(value.launch) || !value.launch.length || !value.launch.every(word => typeof word === "string" && word.length))) throw new Error(`${at}.launch must be the command put in front of every session started on the machine, as a list of words.`);
  if (value.link !== undefined && (!Array.isArray(value.link) || !value.link.every(path => typeof path === "string" && path.length))) throw new Error(`${at}.link must list paths relative to the Mac repository.`);
  return {
    name, run: value.run, ...(value.files !== undefined && { files: value.files }),
    shared: (value.shared as string[] | undefined) ?? [], env: (value.env as Record<string, string> | undefined) ?? {},
    repos: folder(value.repos, `${at}.repos`), worktrees: folder(value.worktrees, `${at}.worktrees`),
    ...(value.prompt !== undefined && { prompt: value.prompt }),
    ...(value.link !== undefined && { link: value.link as string[] }),
    ...(value.launch !== undefined && { launch: value.launch as string[] }),
  };
}

export function parseSettings(value: unknown): Settings {
  if (!record(value)) throw new Error("expected an object.");
  const odd = Object.keys(value).find(key => !["machines", "route", "local"].includes(key));
  if (odd) throw new Error(`unknown field ${odd}.`);
  if (value.machines !== undefined && !record(value.machines)) throw new Error("machines must be an object of machines by name.");
  const machines = Object.entries(value.machines ?? {}).map(([name, entry]) => machineOf(name, entry));
  if (value.route !== undefined && !record(value.route)) throw new Error("route must be an object of machine names by repository pattern.");
  const route = Object.entries(value.route ?? {}).map(([pattern, machine]) => {
    if (!/^[^/\0]+(\/[^/\0]+)*$/.test(pattern)) throw new Error(`route: ${pattern} must be a repository's path under local.repos, where * matches within one part.`);
    if (typeof machine !== "string" || !machines.some(one => one.name === machine)) throw new Error(`route.${pattern} must name a machine under machines.`);
    return { pattern, machine };
  });
  return { machines, route, ...(value.local !== undefined && { local: localOf(value.local) }) };
}

function localOf(value: unknown): Local {
  if (!record(value)) throw new Error("local must be an object with repos and worktrees.");
  const odd = Object.keys(value).find(key => key !== "repos" && key !== "worktrees");
  if (odd) throw new Error(`unknown field local.${odd}.`);
  return { repos: folder(value.repos, "local.repos"), worktrees: folder(value.worktrees, "local.worktrees") };
}
