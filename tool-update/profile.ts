import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { UpdateError } from "../plugin-update/batch.ts";
import { installed, pinValues, run, verify, version, type Target, type Pinned } from "./releases.ts";

async function profile(target: Target) {
  const data = JSON.parse(await run(target, ["nix", "profile", "list", "--json"]));
  const entry = target.profile && data.elements?.[target.profile];
  if (!entry?.active || !target.system || entry.attrPath !== "packages." + target.system + ".default" ||
      !/^path:\/[^\0\n\r?#]+$/.test(entry.originalUrl) || entry.storePaths?.length !== 1) {
    throw new UpdateError("Expected an active profile backed by a local flake.");
  }
  const folder = entry.originalUrl.slice(5);
  if (basename(folder) !== target.profile || !target.shared.some(root => folder.startsWith(root + "/")) || realpathSync(folder) !== folder) {
    throw new UpdateError("Check the shared profile folder.");
  }
  return { folder, active: entry.storePaths[0] };
}

function replace(file: string, before: string, after: string) {
  if (realpathSync(file) !== file || readFileSync(file, "utf8") !== before) throw new UpdateError("Flake changed. Review it before retrying.");
  const temporary = file + "." + randomUUID();
  writeFileSync(temporary, after, { flag: "wx" });
  renameSync(temporary, file);
}

type Edit = { pin: string; before: string; values: Record<string, string> };

export function updateFlake(source: string, { pin, before, values }: Edit) {
  if (!/^[a-zA-Z_][\w-]*$/.test(pin)) throw new UpdateError("Invalid pin name.");
  const pattern = new RegExp("^([ \\t]*" + pin + "\\s*=\\s*\\{)([^{}]*)(\\}\\s*;)", "gm");
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw new UpdateError("Expected one " + pin + " in flake.nix.");
  const [block, start, body, end] = matches[0];
  const fields = /([a-zA-Z_][\w-]*)(\s*=\s*")([^"]*)("\s*;)/g;
  const keys = new Set(Object.keys(values));
  if (!keys.has("version") || keys.size < 2 || body.replace(fields, "").trim()) throw new UpdateError("Unexpected pin format.");
  const changed = body.replace(fields, (_, key, open, old, close) => {
    if (!keys.delete(key)) throw new UpdateError("Unexpected pin field.");
    if (key === "version") {
      if (old !== before) throw new UpdateError("The pin differs from the active version. Check the profile.");
      version(values[key]);
    } else if (![old, values[key]].every(hash => /^[a-f0-9]{64}$/.test(hash))) {
      throw new UpdateError("Invalid pin checksum.");
    }
    return key + open + values[key] + close;
  });
  if (keys.size) throw new UpdateError("Missing pin field.");
  return source.replace(block, () => start + changed + end);
}

export async function activate(file: string, edits: Edit[], install: () => Promise<void>, unchanged: () => Promise<boolean>) {
  const lock = join(dirname(file), ".passe-profile-update");
  try { mkdirSync(lock); }
  catch { throw new UpdateError("Cannot lock the flake. Check for another update."); }
  try {
    const original = readFileSync(file, "utf8");
    const updated = edits.reduce(updateFlake, original);
    replace(file, original, updated);
    try {
      await install();
    } catch {
      if (!await unchanged().catch(() => false)) throw new UpdateError("Activation could not be verified. Check the profile and local pins.");
      replace(file, updated, original);
      throw new UpdateError("Upgrade failed. The previous pins were restored.");
    }
  } finally { rmdirSync(lock); }
}

export async function upgrade(actions: Pinned[]) {
  const { target } = actions[0];
  const edits = await Promise.all(actions.map(async ({ install, before, release }) => ({
    pin: install.pin, before, values: await pinValues(install, release),
  })));
  const versions = await Promise.all(actions.map(action => installed(target, action.tool)));
  if (actions.some((action, index) => action.before !== versions[index])) throw new UpdateError("Installed versions changed. Check again.");
  const before = await profile(target);
  const vm = (action: string) => run(undefined, ["passe", "vm", action, target.name, "--flake", before.folder], 900_000);
  try { await vm("check"); }
  catch { throw new UpdateError("The active profile must match the locked flake. Run passe vm check " + target.name + "."); }
  await activate(join(before.folder, "flake.nix"), edits,
    async () => {
      await vm("install");
      await Promise.all(actions.map(verify));
    },
    async () => {
      const after = await profile(target);
      return before.active === after.active && before.folder === after.folder;
    });
}
