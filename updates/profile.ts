import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { mac, Notice, run, type Target } from "./activity.ts";
import { download, version, type Release } from "./releases.ts";

type Tool = "codex" | "claude";
function checksum(value: string) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Notice("Missing release checksum.");
  return value;
}

export function codexPin(release: Release) {
  function hash(name: string) {
    const file = name + "-aarch64-unknown-linux-musl.tar.gz";
    const digest = release.assets?.find(asset => asset.name === file)?.digest;
    if (!digest?.startsWith("sha256:")) throw new Notice("Missing SHA-256 for " + file);
    return checksum(digest.slice(7));
  }
  return { version: version(release.version), cli: hash("codex"), host: hash("codex-code-mode-host") };
}

export function claudePin(expected: string, manifest: any) {
  const linux = manifest.platforms?.["linux-arm64"];
  if (manifest.version !== expected || linux?.binary !== "claude.zst") throw new Notice("Unexpected Claude release manifest.");
  return { version: version(expected), checksum: checksum(linux.checksum) };
}

async function pin(tool: Tool, release: Release) {
  if (tool === "codex") return codexPin(release);
  const url = "https://downloads.claude.ai/claude-code-releases/" + version(release.version) + "/manifest.zst.json";
  return claudePin(release.version, await (await download(url)).json());
}

async function profile(target: Target) {
  const data = JSON.parse(await run(target, ["nix", "profile", "list", "--json"]));
  const vm = data.elements?.vm;
  if (!vm?.active || vm.attrPath !== "packages.aarch64-linux.default" || !/^path:\/[^\0\n\r?#]+\/vm$/.test(vm.originalUrl) || vm.storePaths?.length !== 1) {
    throw new Notice("Expected an active ARM Linux vm profile backed by a local flake.");
  }
  const folder = vm.originalUrl.slice(5);
  if (!target.shared.some(root => folder.startsWith(root + "/")) || realpathSync(folder) !== folder) {
    throw new Notice("The VM flake must be in a shared folder.");
  }
  return { folder, active: vm.storePaths[0] };
}

function replace(file: string, before: string, after: string) {
  if (realpathSync(file) !== file || readFileSync(file, "utf8") !== before) throw new Notice("VM flake changed. Review it before retrying.");
  const temporary = file + "." + randomUUID();
  writeFileSync(temporary, after, { flag: "wx" });
  renameSync(temporary, file);
}

type Pin = ReturnType<typeof codexPin> | ReturnType<typeof claudePin>;

export function updateFlake(source: string, current: string, next: Pin) {
  const pattern = "cli" in next
    ? /^([ \t]*codexPin\s*=\s*\{\s*version\s*=\s*")([\d.]+)("\s*;\s*cli\s*=\s*")[a-f0-9]{64}("\s*;\s*host\s*=\s*")[a-f0-9]{64}("\s*;\s*\};)/gm
    : /^([ \t]*claudePin\s*=\s*\{\s*version\s*=\s*")([\d.]+)("\s*;\s*checksum\s*=\s*")[a-f0-9]{64}("\s*;\s*\};)/gm;
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw new Notice("Expected one matching tool definition in vm/flake.nix.");
  const [block, start, previous, middle, suffix, end] = matches[0];
  if (previous !== current) throw new Notice("The pin differs from the active version. Check the VM profile.");
  const values = "cli" in next ? checksum(next.cli) + suffix + checksum(next.host) + end : checksum(next.checksum) + suffix;
  return source.replace(block, () => start + version(next.version) + middle + values);
}

export async function activate(file: string, current: string, next: Pin, install: () => Promise<void>, unchanged: () => Promise<boolean>) {
  const lock = join(dirname(dirname(file)), ".passe-vm-update");
  try { mkdirSync(lock); }
  catch { throw new Notice("Cannot lock the VM flake. Check for another update."); }
  try {
    const original = readFileSync(file, "utf8");
    const updated = updateFlake(original, current, next);
    replace(file, original, updated);
    try {
      await install();
    } catch {
      if (!await unchanged().catch(() => false)) throw new Notice("Activation could not be verified. Check the profile and local pin.");
      replace(file, updated, original);
      throw new Notice("The VM upgrade failed. The previous pin was restored.");
    }
  } finally { rmdirSync(lock); }
}

export function upgrade(tool: Tool) {
  return async (target: Target, current: string, release: Release) => {
    const next = await pin(tool, release);
    const before = await profile(target);
    const vm = (action: string) => run(mac, ["passe", "vm", action, target.name, "--flake", before.folder], 900_000);
    try { await vm("check"); }
    catch { throw new Notice("The active profile must match the locked flake. Run passe vm check " + target.name + "."); }
    await activate(join(before.folder, "flake.nix"), current, next,
      async () => { await vm("install"); },
      async () => {
        const after = await profile(target);
        return before.active === after.active && before.folder === after.folder;
      });
  };
}
