import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { UpdateError } from "../plugin-update/batch.ts";

export type Target = { name: string; prefix: string[]; shared: string[]; profile?: string; system?: string };
export type Destination = { machine?: string; platform?: string; profile?: string; system?: string };
export type Pin = {
  pin: string; manifest?: string; expect?: Record<string, string>;
  hashes: Record<string, { path: string; asset?: string }>;
};
type Source = { url: string; path?: string; prefix?: string };
export type Tool = {
  name: string; check: string[]; release: Source; skipIfSet?: string[]; replaceOffer?: string;
  install: Record<string, Pin | { command: string[]; requireLocal?: boolean }>;
};
export type Release = { version: string; data: unknown };
export type Action = { target: Target; tool: Tool; release: Release; before: string; label: string };
export type Pinned = Action & { install: Pin };

const execute = promisify(execFile);
export async function run(target: Target | undefined, words: string[], timeout = 20_000) {
  const [file, ...args] = [...(target?.prefix ?? []), ...words];
  const result = await execute(file, args, { timeout, cwd: homedir(), encoding: "utf8", maxBuffer: 2 ** 21 });
  return result.stdout.trim();
}

export function version(input: unknown) {
  if (typeof input !== "string" || !/^\d+\.\d+\.\d+$/.test(input)) throw new UpdateError("Expected a stable version number.");
  return input;
}
export function compare(left: string, right: string) {
  return version(left).localeCompare(version(right), "en", { numeric: true });
}

async function download(url: string) {
  if (new URL(url).protocol !== "https:") throw new UpdateError("Release URLs must use HTTPS.");
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "passe-updates" } });
  if (!response.ok) throw new UpdateError("Release lookup failed (HTTP " + response.status + ").");
  return response;
}
function field(data: any, path: string) {
  return path.split(".").reduce((value, part) => value?.[part], data);
}
export async function latest(source: Source): Promise<Release> {
  const response = await download(source.url);
  const data = source.path ? await response.json() : (await response.text()).trim();
  if (data?.draft || data?.prerelease) throw new UpdateError("Expected a stable release.");
  const raw = source.path ? field(data, source.path) : data;
  if (typeof raw !== "string" || !raw.startsWith(source.prefix ?? "")) throw new UpdateError("Unexpected release format.");
  return { version: version(raw.slice(source.prefix?.length ?? 0)), data };
}

export async function pinValues(install: Pin, release: Release, read = async (url: string) => (await download(url)).json()) {
  const expand = (value: string) => value.replaceAll("{version}", version(release.version));
  const data = install.manifest ? await read(expand(install.manifest)) : release.data;
  for (const [path, expected] of Object.entries(install.expect ?? {})) {
    if (field(data, path) !== expand(expected)) throw new UpdateError("Unexpected release manifest.");
  }
  const values: Record<string, string> = { version: version(release.version) };
  for (const [key, spec] of Object.entries(install.hashes)) {
    const value = field(data, spec.path);
    const hash = spec.asset
      ? /^sha256:([a-f0-9]{64})$/.exec(value?.find((item: any) => item.name === spec.asset)?.digest)?.[1]
      : value;
    if (key === "version" || typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) throw new UpdateError("Missing or invalid SHA-256 for " + key);
    values[key] = hash;
  }
  if (Object.keys(values).length < 2) throw new UpdateError("Missing checksums.");
  return values;
}

export async function installed(target: Target, tool: Tool) {
  const text = await run(target, tool.check);
  const match = /(?:^|\s)v?(\d+\.\d+\.\d+)(?=\s|$)/.exec(text);
  if (!match) throw new UpdateError("Could not identify the installed " + tool.name + " release.");
  return match[1];
}
export async function verify({ target, tool, release }: Action) {
  const after = await installed(target, tool);
  if (compare(after, release.version) < 0) throw new UpdateError(tool.name + " still reports " + after + ". Check the executable on PATH.");
}
export async function command(action: Action, install: { command: string[]; requireLocal?: boolean }) {
  const { target, tool, release, before } = action;
  const current = await installed(target, tool);
  if (compare(current, release.version) >= 0) return;
  if (current !== before) throw new UpdateError("The installed version changed. Check again.");
  if (install.requireLocal) {
    const path = await run(target, ["sh", "-c", 'realpath "$(command -v "$1")"', "sh", install.command[0]]);
    if (!path.startsWith("/") || !target.shared.length || target.shared.some(root => path.startsWith(root + "/"))) {
      throw new UpdateError("Install a separate local launcher before updating.");
    }
  }
  await run(target, install.command, 600_000);
  await verify(action);
}
