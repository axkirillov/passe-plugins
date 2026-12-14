import assert from "node:assert/strict";
import { syncTools } from "./install-vm.ts";

const expected = "/nix/store/123abc-vm-tools";
const path = "/shared/dotfiles/vm";
const entry = { active: true, originalUrl: `path:${path}`, attrPath: "packages.aarch64-linux.default", storePaths: [expected] };
let vm: typeof entry | undefined;
let fail = false;
const writes: string[][] = [];
function run(args: string[]) {
  if (args[0] === "test") { assert.equal(args[2], `${path}/flake.lock`); return ""; }
  if (args[0] === "bash") { assert.equal(args.at(-1), expected); return ""; }
  assert.equal(args[0], "nix");
  if (args[1] === "eval") return expected;
  if (args[2] === "list") return JSON.stringify({ elements: { vm } });
  writes.push(args);
  if (!fail) vm = entry;
  return "";
}
assert.throws(() => syncTools("install", run), /--flake/);
assert.throws(() => syncTools("check", run, path), /out of date/);
assert.deepEqual(writes, []);
assert.equal(syncTools("install", run, path), expected);
assert.equal(syncTools("install", run), expected);
assert.equal(syncTools("check", run), expected);
assert.deepEqual(writes, [["nix", "profile", "add", "--no-write-lock-file", `path:${path}`]]);
assert.throws(() => syncTools("install", run, "/other/vm"), /unrelated/);
vm = { ...entry, active: false };
assert.throws(() => syncTools("install", run), /disabled/);
vm = { ...entry, storePaths: ["/nix/store/old-vm-tools"] };
assert.throws(() => syncTools("check", run), /out of date/);
assert.equal(writes.length, 1);
fail = true;
assert.throws(() => syncTools("install", run), /did not activate/);
fail = false;
assert.equal(syncTools("install", run), expected);
assert.deepEqual(writes.at(-1), ["nix", "profile", "upgrade", "--no-write-lock-file", "vm"]);
