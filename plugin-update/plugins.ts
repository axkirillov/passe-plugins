import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { UpdateError, type Job, type Plan } from "./batch.ts";

const execute = promisify(execFile);
const record = ".passe-plugin.json";
type Entry = { path: string; sha: string; mode: string; type: string };
type Plugin = { name: string; dir: string; source: string; repo: string; subpath: string };
type Build = { tag: string; sha: string; files: Entry[] };
type Change = { plugin: Plugin; files: Entry[]; snapshot: string };
type Fits = (dir: string) => string[];

async function run(command: string, args: string[]) {
  const { stdout } = await execute(command, args, { timeout: 120_000, encoding: "utf8", maxBuffer: 8 * 1024 ** 2, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  return stdout.trim();
}

export function installed(root: string) {
  const groups = new Map<string, Plugin[]>();
  for (const name of readdirSync(root).sort()) {
    if (!/^[\w][\w.-]*$/.test(name)) continue;
    const dir = join(root, name);
    if (!existsSync(join(dir, record)) || !lstatSync(dir).isDirectory()) continue;
    const { source, kind, subpath } = JSON.parse(readFileSync(join(dir, record), "utf8"));
    if (kind !== "git" || typeof source !== "string" || typeof subpath !== "string") continue;
    const repo = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(source)?.[1];
    if (!repo || !subpath.split("/").every(part => /^[\w][\w.-]*$/.test(part)) || subpath.split("/").at(-1) !== name) continue;
    const group = groups.get(repo) ?? [];
    group.push({ name, dir, source, repo, subpath });
    groups.set(repo, group);
  }
  return groups;
}

class InvalidBuild extends Error {}

function lookupFailure(error: unknown) {
  if (error instanceof InvalidBuild) return { reason: error.message };
  if (error instanceof SyntaxError) return { reason: "invalid GitHub response" };
  const { code, killed, stderr } = (error ?? {}) as { code?: string; killed?: boolean; stderr?: string };
  if (code === "ENOENT") return { reason: "gh not found" };
  if (killed) return { reason: "GitHub request timed out", retry: true };
  if (/rate limit|HTTP 429/i.test(stderr ?? "")) return { reason: "GitHub rate limit reached" };
  if (/HTTP 401|gh auth login/i.test(stderr ?? "")) return { reason: "gh sign-in required" };
  if (/HTTP 403/i.test(stderr ?? "")) return { reason: "GitHub access denied" };
  if (/HTTP 404/i.test(stderr ?? "")) return { reason: "release or tree unavailable" };
  return { reason: "GitHub request failed", retry: true };
}

export async function published(repo: string): Promise<Build> {
  const api = async (path: string) => JSON.parse(await run("gh", ["api", "repos/" + repo + "/" + path]));
  const release = await api("releases/latest");
  const { tag_name: tag, target_commitish: sha } = release;
  if (release.prerelease || release.draft || !/^[a-f0-9]{40}$/.test(sha) || tag !== "build-" + sha.slice(0, 7)) throw new InvalidBuild("unrecognized build");
  const tree = await api("git/trees/" + sha + "?recursive=1");
  if (tree.truncated || !Array.isArray(tree.tree)) throw new InvalidBuild("incomplete release tree");
  return { tag, sha, files: tree.tree };
}

function blob(file: string) {
  const data = readFileSync(file);
  return createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex");
}

function snapshot(dir: string, base = ""): string {
  const parts: string[] = [];
  for (const name of readdirSync(join(dir, base)).sort()) {
    const path = join(base, name);
    if (name === "node_modules" || name === ".git") continue;
    const file = join(dir, path);
    const stat = lstatSync(file);
    if (stat.isDirectory()) parts.push(snapshot(dir, path));
    else if (stat.isFile()) parts.push(path + ":" + blob(file) + ":" + (stat.mode & 0o111));
    else throw new Error("Unexpected link in plugin.");
  }
  return parts.join("\n");
}

function hashes(dir: string, base = ""): Record<string, string> {
  const found: Record<string, string> = {};
  for (const name of readdirSync(join(dir, base)).sort()) {
    const path = base ? base + "/" + name : name;
    if (name === "node_modules" || name === ".git" || path === record || path === "plugin.json") continue;
    const stat = lstatSync(join(dir, path));
    if (stat.isDirectory()) Object.assign(found, hashes(dir, path));
    else if (stat.isFile()) found[path] = createHash("sha256").update(readFileSync(join(dir, path))).digest("hex");
  }
  return found;
}

export class EditedInPlace extends Error {
  constructor(readonly files: string[]) { super("edited in place: " + files.join(", ")); }
}

export function editedInPlace(dir: string): string[] {
  const { files } = JSON.parse(readFileSync(join(dir, record), "utf8"));
  if (!files || typeof files !== "object" || Array.isArray(files)) return [];
  const current = hashes(dir);
  return [...new Set([...Object.keys(files), ...Object.keys(current)])].sort().filter(path => files[path] !== current[path]);
}

export function change(plugin: Plugin, build: Build): Change | undefined {
  const prefix = plugin.subpath + "/";
  const files = build.files.filter(file => file.path.startsWith(prefix) && file.type !== "tree")
    .map(file => ({ ...file, path: file.path.slice(prefix.length) }))
    .filter(file => !/\.test\.(?:ts|mjs)$/.test(file.path) && !file.path.split("/").includes("node_modules"));
  if (!files.some(f => f.path === "index.ts")) throw new Error("Plugin missing from build.");
  const state = snapshot(plugin.dir);
  const settings = existsSync(join(plugin.dir, "plugin.json"));
  const expected = new Set([record, "plugin.json", "package.json", ".claude-plugin/plugin.json"]);
  let changed = false;
  for (const file of files) {
    if (!["100644", "100755"].includes(file.mode) || file.type !== "blob" ||
      file.path.split("/").some(part => !part || [".", "..", ".git", record].includes(part))) throw new Error("Unexpected release entry.");
    expected.add(file.path);
    if (file.path === "plugin.json" && settings) continue;
    const here = join(plugin.dir, file.path);
    if (!existsSync(here) || blob(here) !== file.sha || (file.mode === "100755" && !(lstatSync(here).mode & 0o111))) changed = true;
  }
  if (!changed && state.split("\n").some(row => row && !expected.has(row.split(":")[0]))) changed = true;
  if (!changed) return undefined;
  const edited = editedInPlace(plugin.dir);
  if (edited.length) throw new EditedInPlace(edited);
  return { plugin, files, snapshot: state };
}

export function stage(change: Change, source: string, dest: string, build: Build, fits?: Fits) {
  const { plugin, files } = change;
  mkdirSync(dest);
  for (const file of files) {
    const from = join(source, plugin.subpath, file.path);
    const to = join(dest, file.path);
    if (!lstatSync(from).isFile() || blob(from) !== file.sha) throw new UpdateError("Release content mismatch.");
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
  for (const path of ["plugin.json", "package.json", ".claude-plugin/plugin.json"]) {
    if (existsSync(join(plugin.dir, path)) && (path === "plugin.json" || !existsSync(join(dest, path)))) {
      mkdirSync(dirname(join(dest, path)), { recursive: true });
      copyFileSync(join(plugin.dir, path), join(dest, path));
    }
  }
  const misfits = existsSync(join(dest, "plugin.json")) ? fits?.(dest) ?? [] : [];
  if (misfits.length) throw new UpdateError(plugin.name + "'s plugin.json does not fit " + build.tag + ": " + misfits.join(" ") + " The installed build stays.");
  const meta = { kind: "git", source: plugin.source, subpath: plugin.subpath, build: build.tag, installedAt: new Date().toISOString(), files: hashes(dest) };
  writeFileSync(join(dest, record), JSON.stringify(meta, null, 2) + "\n");
}

export function swap(changes: Change[], folder: string, backup: string) {
  const moved: Change[] = [];
  try {
    for (const item of changes) {
      const { name, dir } = item.plugin;
      if (snapshot(dir) !== item.snapshot) throw new UpdateError("Plugin changed since the offer. Recheck before updating.");
      renameSync(dir, join(backup, name));
      moved.push(item);
      renameSync(join(folder, name), dir);
    }
  } catch (error) {
    for (const { plugin } of moved.reverse()) {
      if (existsSync(plugin.dir)) renameSync(plugin.dir, join(folder, plugin.name));
      renameSync(join(backup, plugin.name), plugin.dir);
    }
    throw error;
  }
}

async function install(root: string, repo: string, build: Build, changes: Change[], fits?: Fits) {
  const folder = mkdtempSync(join(root, ".updating-"));
  const source = join(folder, ".source");
  try {
    await run("gh", ["repo", "clone", repo, source, "--", "--depth=1", "--branch", build.tag]);
    if (await run("git", ["-C", source, "rev-parse", "HEAD"]) !== build.sha) throw new UpdateError("The published tag changed.");
    for (const item of changes) stage(item, source, join(folder, item.plugin.name), build, fits);
    const backups = join(dirname(root), "plugin-backups");
    mkdirSync(backups, { recursive: true, mode: 0o700 });
    swap(changes, folder, mkdtempSync(join(backups, build.tag + "-")));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export async function plugins(home: string, lookup = published, apply = install, waitToRetry = () => delay(10_000), fits?: Fits): Promise<Plan> {
  const root = join(home, "plugins");
  const jobs: Job[] = [];
  const problems: string[] = [];
  const retries = new Map<string, Plugin[]>();
  async function check(repo: string, group: Plugin[], canRetry: boolean) {
    let build: Build;
    try {
      build = await lookup(repo);
    } catch (error) {
      const { reason, retry } = lookupFailure(error);
      if (canRetry && retry) retries.set(repo, group);
      else problems.push(repo + " (" + reason + ")");
      return;
    }
    const changes: Change[] = [];
    for (const plugin of group) {
      try {
        const item = change(plugin, build);
        if (item) changes.push(item);
      } catch (error) {
        problems.push(error instanceof EditedInPlace ? plugin.name + " (" + error.message + ")" : plugin.name);
      }
    }
    if (changes.length) jobs.push({
      labels: changes.map(item => item.plugin.name + " " + build.tag),
      apply: () => apply(root, repo, build, changes, fits),
    });
  }
  for (const [repo, group] of installed(root)) await check(repo, group, true);
  if (retries.size) {
    await waitToRetry();
    for (const [repo, group] of retries) await check(repo, group, false);
  }
  return { jobs, problems };
}
