import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { UpdateError, type Job, type Passe, type Plan } from "./batch.ts";

const execute = promisify(execFile);
const record = ".passe-plugin.json";
type Entry = { path: string; sha: string; mode: string; type: string };
type Plugin = { name: string; dir: string; source: string; repo: string; subpath: string };
type Build = { tag: string; sha: string; files: Entry[] };
type PushRun = { head_sha: string; status: string; conclusion: string | null };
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
    const { source, kind, subpath, managedByInit } = JSON.parse(readFileSync(join(dir, record), "utf8"));
    if (managedByInit === true) continue;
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

function headers(output: string) {
  const head = output.split(/\r?\n\r?\n/, 1)[0].split(/\r?\n/);
  const status = /^HTTP\/\S+ (\d{3})/.exec(head[0] ?? "")?.[1];
  const fields = new Map<string, string>();
  for (const line of head.slice(1)) {
    const at = line.indexOf(":");
    if (at > 0) fields.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
  }
  return { status, fields, body: output.slice(output.search(/\r?\n\r?\n|$/)).trim() };
}

function body(output: string) {
  return /^HTTP\//.test(output) ? headers(output).body : output;
}

export function throttledUntil(output: string, stderr: string, now: number) {
  const { status, fields, body: text } = headers(output);
  const limited = /rate limit/i.test(text + stderr) || status === "429" || (!status && /HTTP 429/.test(stderr));
  if (status ? !["403", "429"].includes(status) : !limited) return;
  const after = fields.get("retry-after");
  const reset = fields.get("x-ratelimit-reset");
  let until: number | undefined;
  if (after && /^\d+$/.test(after)) until = now + Number(after) * 1000;
  else if (fields.get("x-ratelimit-remaining") === "0" && reset && /^\d+$/.test(reset)) until = Number(reset) * 1000;
  else if (limited) until = now + 60_000;
  return until === undefined ? undefined : Math.min(Math.max(until, now + 1000), now + 3_600_000);
}

function lookupFailure(error: unknown, now: number): { reason: string; retry?: true; until?: number } {
  if (error instanceof InvalidBuild) return { reason: error.message };
  if (error instanceof SyntaxError) return { reason: "invalid GitHub response" };
  const { code, killed, stderr = "", stdout = "" } = (error ?? {}) as { code?: string; killed?: boolean; stderr?: string; stdout?: string };
  if (code === "ENOENT") return { reason: "gh not found" };
  if (killed) return { reason: "GitHub request timed out", retry: true };
  const until = throttledUntil(String(stdout), String(stderr), now);
  if (until) return { reason: "GitHub rate limit reached", until };
  if (/HTTP 401|gh auth login/i.test(stderr)) return { reason: "gh sign-in required" };
  if (/HTTP 403/i.test(stderr)) return { reason: "GitHub access denied" };
  if (/HTTP 404/i.test(stderr)) return { reason: "release or tree unavailable" };
  return { reason: "GitHub request failed", retry: true };
}

async function github(repo: string, path: string) {
  return JSON.parse(body(await run("gh", ["api", "--include", "repos/" + repo + "/" + path])));
}

async function tree(repo: string, sha: string, api: typeof github): Promise<Entry[]> {
  const result = await api(repo, "git/trees/" + sha + "?recursive=1");
  if (result.truncated || !Array.isArray(result.tree)) throw new InvalidBuild("incomplete release tree");
  return result.tree;
}

export async function published(repo: string, api = github): Promise<Build> {
  const release = await api(repo, "releases/latest");
  const { tag_name: tag, target_commitish: sha } = release;
  if (release.prerelease || release.draft || !/^[a-f0-9]{40}$/.test(sha) || tag !== "build-" + sha.slice(0, 7)) throw new InvalidBuild("unrecognized build");
  return { tag, sha, files: await tree(repo, sha, api) };
}

async function pendingPlugins(repo: string, build: Build, group: Plugin[], api: typeof github): Promise<Plugin[] | "recheck"> {
  const paths = new Set(build.files.map(file => file.path));
  const missing = group.filter(plugin => !paths.has(plugin.subpath + "/index.ts"));
  if (!missing.length) return [];

  const head = await api(repo, "git/ref/heads/main");
  const sha = head.object?.sha;
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new InvalidBuild("unrecognized main commit");
  if (sha === build.sha) return [];
  const files = await tree(repo, sha, api);
  const added = missing.filter(plugin => files.some(file => file.path === plugin.subpath + "/index.ts" &&
    file.type === "blob" && ["100644", "100755"].includes(file.mode)));
  if (!added.length) return [];

  const { workflow_runs }: { workflow_runs: PushRun[] } = await api(repo, "actions/runs?branch=main&event=push&head_sha=" + sha);
  const runs = workflow_runs.filter(run => run.head_sha === sha);
  if (runs.some(run => ["queued", "in_progress", "pending", "waiting", "requested"].includes(run.status))) return added;
  if (runs.some(run => run.conclusion === "success")) return "recheck";
  return [];
}

function blob(file: string) {
  const data = readFileSync(file);
  return createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex");
}

function pythonBytecode(path: string) {
  return /(?:^|\/)__pycache__\/[^/]+\.pyc$/.test(path);
}

function snapshot(dir: string, base = ""): string {
  const parts: string[] = [];
  for (const name of readdirSync(join(dir, base)).sort()) {
    const path = join(base, name);
    if (name === "node_modules" || name === ".git") continue;
    const file = join(dir, path);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      const nested = snapshot(dir, path);
      if (nested) parts.push(nested);
    } else if (stat.isFile() && pythonBytecode(path)) continue;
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
    else if (stat.isFile() && !pythonBytecode(path)) found[path] = createHash("sha256").update(readFileSync(join(dir, path))).digest("hex");
  }
  return found;
}

export class EditedInPlace extends Error {
  files: string[];
  constructor(files: string[]) {
    super("edited in place: " + files.join(", "));
    this.files = files;
  }
}

export function editedInPlace(dir: string): string[] {
  const { files } = JSON.parse(readFileSync(join(dir, record), "utf8"));
  if (!files || typeof files !== "object" || Array.isArray(files)) return [];
  const current = hashes(dir);
  return [...new Set([...Object.keys(files), ...Object.keys(current)])].sort().filter(path => !pythonBytecode(path) && files[path] !== current[path]);
}

export function change(plugin: Plugin, build: Build): Change | undefined {
  const prefix = plugin.subpath + "/";
  const files = build.files.filter(file => file.path.startsWith(prefix) && file.type !== "tree")
    .map(file => ({ ...file, path: file.path.slice(prefix.length) }))
    .filter(file => !pythonBytecode(file.path) && !/\.test\.(?:ts|mjs)$/.test(file.path) && !file.path.split("/").includes("node_modules"));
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

function clock(time: number) {
  return new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function checker(lookup = published, apply = install, waitToRetry = () => delay(10_000), now = Date.now, api = github) {
  let pausedUntil = 0;
  const paused = () => "GitHub rate limit reached, checking again at " + clock(pausedUntil);
  return async function plugins(home: string, passe?: Passe): Promise<Plan> {
    const fits = passe?.settingsProblems?.bind(passe);
    const root = join(home, "plugins");
    const jobs: Job[] = [];
    const problems: string[] = [];
    let pending = false;
    const retries = new Map<string, Plugin[]>();
    async function check(repo: string, group: Plugin[], canRetry: boolean) {
      if (now() < pausedUntil) {
        problems.push(repo + " (" + paused() + ")");
        return;
      }
      let build: Build | undefined;
      try {
        build = await lookup(repo, api);
        const waiting = await pendingPlugins(repo, build, group, api);
        if (waiting === "recheck") build = await lookup(repo, api);
        else if (waiting.length) {
          pending = true;
          group = group.filter(plugin => !waiting.includes(plugin));
        }
      } catch (error) {
        const { reason, retry, until } = lookupFailure(error, now());
        if (until) {
          pausedUntil = Math.max(pausedUntil, until);
          problems.push(repo + " (" + paused() + ")");
        } else if (canRetry && retry) {
          retries.set(repo, group);
          return;
        } else problems.push(repo + " (" + reason + ")");
        if (!build) return;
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
      if (!changes.length) return;
      const target = build;
      jobs.push({
        labels: changes.map(item => item.plugin.name + " " + target.tag),
        apply: () => apply(root, repo, target, changes, fits),
      });
    }
    for (const [repo, group] of installed(root)) await check(repo, group, true);
    if (retries.size) {
      if (now() >= pausedUntil) await waitToRetry();
      for (const [repo, group] of retries) await check(repo, group, false);
    }
    if (now() < pausedUntil) return { jobs, problems, retryAt: pausedUntil };
    return pending ? { jobs, problems, retryAt: now() + 60_000 } : { jobs, problems };
  };
}

export const plugins = checker();
