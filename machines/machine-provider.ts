import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";

import { settings, settingsFile, type Machine } from "./settings.ts";

export type OnMachine = { machine: string; inside: string };

export function machines(): Machine[] {
  return settings().machines;
}

export function machineNamed(name: string): Machine {
  const machine = machines().find((one) => one.name === name);
  if (!machine) throw new Error(`the machine ${name} is not under machines in ${settingsFile}.`);
  return machine;
}

function onThisSide(folder: string): string {
  return folder === "~" ? homedir() : folder.startsWith("~/") ? join(homedir(), folder.slice(2)) : folder;
}

export function filesOf(machine: Machine): string | undefined {
  return machine.files === undefined ? undefined : onThisSide(machine.files);
}

function within(base: string, path: string): string | undefined {
  const rest = relative(base, path);
  if (rest === "") return "";
  if (rest === ".." || rest.startsWith(`..${sep}`) || isAbsolute(rest)) return undefined;
  return rest;
}

export function onMachine(path: string, known = machines()): OnMachine | undefined {
  if (!isAbsolute(path)) return undefined;
  for (const machine of known) {
    const files = filesOf(machine);
    const rest = files === undefined ? undefined : within(files, path);
    if (rest !== undefined) return { machine: machine.name, inside: "/" + rest.split(sep).join("/") };
  }
  return undefined;
}

function isShared(machine: Machine, inside: string): boolean {
  return machine.shared.some((folder) => inside === folder || inside.startsWith(`${folder}/`));
}

function isAbsolutePosixPath(value: string): boolean {
  return value.startsWith("/") && !/[\0\r\n]/.test(value);
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function onMac(machine: string, inside: string): string {
  if (!isAbsolutePosixPath(inside)) {
    throw new Error(`expected an absolute path inside the machine ${machine}, got ${JSON.stringify(inside)}.`);
  }
  const known = machineNamed(machine);
  if (isShared(known, inside)) return inside;
  const files = filesOf(known);
  if (files === undefined) throw new Error(`the machine ${machine} has no files folder, so ${inside} cannot be reached from here.`);
  return join(files, inside);
}

export function requireFiles(machine: Machine): string {
  const files = filesOf(machine);
  if (files === undefined) throw new Error(`the machine ${machine.name} has no files folder in ${settingsFile}; passe cannot start tasks on a machine whose files it cannot see yet.`);
  return files;
}

export const enterFolder = 'cd "$1" && shift && exec "$@"';

export type RunOptions = { cwd?: string; env?: Record<string, string> };

export function runWords(machine: Machine, argv: readonly string[], { cwd, env = {} }: RunOptions = {}): string[] {
  const assigned = Object.entries(env).map(([name, value]) => `${name}=${value}`);
  return [
    ...machine.run,
    ...(cwd ? ["sh", "-c", enterFolder, "sh", cwd] : []),
    ...(assigned.length ? ["env", ...assigned] : []),
    ...argv,
  ];
}

export function runArgv(machine: Machine, argv: readonly string[], options: RunOptions = {}): [string, string[]] {
  const [bin, ...args] = runWords(machine, argv, options);
  return [bin!, args];
}

export function runOn(machine: Machine, argv: readonly string[], timeout = 30_000): string {
  const [bin, args] = runArgv(machine, argv);
  return execFileSync(bin, args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] });
}

export function gitArgv(dir: string, args: string[], git = "git", env: Record<string, string> = {}): [string, string[]] {
  const at = onMachine(dir);
  if (!at) return [git, ["-C", dir, ...args]];
  const inside = (arg: string) => {
    const there = onMachine(arg);
    return there && there.machine === at.machine ? there.inside : arg;
  };
  return runArgv(machineNamed(at.machine), ["git", "-C", at.inside, ...args.map(inside)], { env });
}

export function macLines(dir: string, out: string): string {
  const at = onMachine(dir);
  if (!at) return out;
  return out.split("\n").map((line) => (line.startsWith("/") ? onMac(at.machine, line) : line)).join("\n");
}

export function machineFolder(folder: string, home: string): string {
  if (folder !== "~" && !folder.startsWith("~/")) return folder;
  if (!isAbsolutePosixPath(home)) {
    throw new Error(`cannot expand ${folder}: expected an absolute home folder, got ${JSON.stringify(home)}.`);
  }
  return folder === "~" ? home : posix.join(home, folder.slice(2));
}

const homes = new Map<string, string>();
const homeProbeAttempts = 3;
const homeProbeRetryDelayMs = 50;

export function resolveMachineHome(
  machine: string,
  probe: () => string,
  wait: (ms: number) => void = pause,
): string {
  let last = "";
  for (let attempt = 1; attempt <= homeProbeAttempts; attempt++) {
    const home = probe().trim();
    if (isAbsolutePosixPath(home)) return home;
    last = home;
    if (attempt < homeProbeAttempts) wait(homeProbeRetryDelayMs);
  }
  throw new Error(
    last
      ? `could not read HOME on the machine ${machine}: expected an absolute path, got ${JSON.stringify(last)}.`
      : `could not read HOME on the machine ${machine}: printenv HOME returned empty output.`,
  );
}

export function machineHome(machine: string): string {
  const known = machineNamed(machine);
  const key = `${machine}\0${known.run.join("\0")}`;
  const cachedHome = homes.get(key);
  if (cachedHome) return cachedHome;
  const home = resolveMachineHome(machine, () => runOn(known, ["printenv", "HOME"]));
  homes.set(key, home);
  return home;
}

export function insidePath(path: string): string {
  return onMachine(path)?.inside ?? path;
}

export function machineClaudeConfig(machine: string): string {
  return onMac(machine, posix.join(machineHome(machine), ".claude.json"));
}

export function places(machine: string): { repos: string; root: string } {
  const known = machineNamed(machine);
  const home = known.repos.startsWith("~") || known.worktrees.startsWith("~") ? machineHome(machine) : "";
  return { repos: onMac(machine, machineFolder(known.repos, home)), root: onMac(machine, machineFolder(known.worktrees, home)) };
}

export function localPlaces(): { repos: string; root: string } {
  const local = settings().local;
  if (!local) throw new Error(`set local.repos and local.worktrees in ${settingsFile} to say where repositories and worktrees live on this computer.`);
  return { repos: onThisSide(local.repos), root: onThisSide(local.worktrees) };
}

export function macRepos(): string {
  return localPlaces().repos;
}

export function repoName(repo: string, repos = macRepos()): string | undefined {
  const rest = within(repos, resolve(repo));
  return rest ? rest.split(sep).join("/") : undefined;
}

function matches(pattern: string, name: string): boolean {
  const want = pattern.split("/");
  const have = name.split("/");
  if (want.length !== have.length) return false;
  return want.every((part, i) => new RegExp(`^${part.split("*").map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`).test(have[i]!));
}

export function routeFor(repo: string, route = settings().route, repos = macRepos()): string | undefined {
  const name = repoName(repo, repos);
  if (!name) return undefined;
  return route.find((one) => matches(one.pattern, name))?.machine;
}

export type MachineTree = { clone: string; root: string };

export function treeFor(repo: string, machine: Machine, repos = macRepos(), home = () => machineHome(machine.name)): MachineTree {
  const name = repoName(repo, repos);
  if (!name) throw new Error(`--repo must be inside ${repos} to find its clone on the machine ${machine.name}.`);
  const needsHome = machine.repos.startsWith("~") || machine.worktrees.startsWith("~");
  const at = needsHome ? home() : "";
  const clone = posix.join(machineFolder(machine.repos, at), name);
  return { clone: onMac(machine.name, clone), root: onMac(machine.name, machineFolder(machine.worktrees, at)) };
}

export function cloneArgs(from: string, inside: string): string[] {
  const fromRemote = !isAbsolute(from) && !from.startsWith("file:");
  return ["git", "clone", "--quiet", ...(fromRemote ? ["--filter=blob:none"] : []), from, inside];
}

function failure(error: unknown): string {
  return String((error as { stderr?: string }).stderr ?? "").trim() || (error as Error).message;
}

export function makeFolder(path: string): void {
  const at = onMachine(path);
  if (!at) {
    mkdirSync(path, { recursive: true });
    return;
  }
  try { runOn(machineNamed(at.machine), ["mkdir", "-p", at.inside]); }
  catch (error) { throw new Error(`mkdir -p ${at.inside} on the machine ${at.machine} failed: ${failure(error)}`); }
  readdirSync(dirname(path));
}

export function cloneOnto(source: string, clone: string): void {
  const at = onMachine(clone);
  if (!at) throw new Error(`${clone} is not on a machine.`);
  makeFolder(dirname(clone));
  const sourceThere = onMachine(source);
  const from = sourceThere?.machine === at.machine ? sourceThere.inside : source;
  const [bin, args] = runArgv(machineNamed(at.machine), cloneArgs(from, at.inside));
  try {
    execFileSync(bin, args, {
      encoding: "utf8", timeout: 300_000, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  } catch (error) {
    throw new Error(`git clone ${source} into ${at.inside} on the machine ${at.machine} failed: ${failure(error)}`);
  }
  readdirSync(dirname(clone));
  if (!existsSync(clone)) throw new Error(`git clone into ${at.inside} on the machine ${at.machine} finished, but ${clone} is not visible from here.`);
}

export function existsThere(path: string): boolean | undefined {
  const at = onMachine(path);
  if (!at) return undefined;
  const [bin, args] = runArgv(machineNamed(at.machine), ["sh", "-c", 'test -e "$1" || test -L "$1"', "sh", at.inside]);
  return spawnSync(bin, args, { timeout: 30_000, stdio: "ignore" }).status === 0;
}

const envOptionsWithValue = new Set(["-u", "--unset", "-C", "--chdir"]);
const envAssignment = /^[A-Za-z_][A-Za-z0-9_]*=/;
const enterFolderWords = ["sh", "-c", ...enterFolder.split(" "), "sh"];

export function commandOn(machine: Machine, args: string): string | undefined {
  const words = args.trim().split(/\s+/);
  const [bin, ...prefix] = machine.run;
  if (!words[0] || basename(words[0]) !== basename(bin!)) return undefined;
  if (!prefix.every((word, i) => words[i + 1] === word)) return undefined;
  let at = machine.run.length;
  for (;;) {
    if (enterFolderWords.every((word, i) => words[at + i] === word)) {
      at += enterFolderWords.length + 1;
      continue;
    }
    if (words[at] === "env" || words[at]?.endsWith("/env")) {
      at++;
      while (words[at] !== undefined && (words[at]!.startsWith("-") || envAssignment.test(words[at]!))) at += envOptionsWithValue.has(words[at]!) ? 2 : 1;
      continue;
    }
    if (machine.launch?.length && machine.launch.every((word, i) => words[at + i] === word)) {
      at += machine.launch.length;
      continue;
    }
    return words[at];
  }
}

export function machineRunning(args: string, agent: string, known = machines()): string | undefined {
  for (const machine of known) {
    const command = commandOn(machine, args);
    if (command === agent || command?.endsWith(`/${agent}`) === true) return machine.name;
  }
  return undefined;
}

export function runsOnMachine(args: string, agent: string): boolean {
  return machineRunning(args, agent) !== undefined;
}

const ids = new Map<string, string>();

function machineId(machine: Machine): string | undefined {
  const known = ids.get(machine.name);
  if (known) return known;
  const files = filesOf(machine);
  if (files === undefined) return undefined;
  try {
    const id = readFileSync(join(files, "etc", "machine-id"), "utf8").trim();
    if (id) ids.set(machine.name, id);
    return id || undefined;
  } catch { return undefined; }
}

export function machineOfPidDomain(pidDomain: string | undefined, known = machines()): string | undefined {
  if (!pidDomain) return undefined;
  const parts = pidDomain.split(":");
  return known.find((machine) => {
    const id = machineId(machine);
    return id !== undefined && parts.includes(id);
  })?.name;
}

export const machineProvider = {
  onMachine, onMac, routeFor, places, localPlaces, cloneOnto, gitArgv, macLines, makeFolder, existsThere, machineClaudeConfig, machineRunning, machineOfPidDomain,
  treeFor(repo: string, name: string, repos?: string) {
    const machine = machineNamed(name);
    requireFiles(machine);
    return treeFor(repo, machine, repos);
  },
  runWords(name: string, argv: readonly string[], options?: RunOptions) { return runWords(machineNamed(name), argv, options); },
  sessionEnv(name: string) { return machineNamed(name).env; },
  initialPrompt(name: string) { return machineNamed(name).prompt; },
  launchPrefix(name: string) { return machineNamed(name).launch ?? []; },
};
