import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tools } from "./index.ts";
import { compare, pinValues, type Pin } from "./releases.ts";
import { activate, updateFlake } from "./profile.ts";
import { reviewCommand } from "../codex-hook-review/index.ts";
import { mac } from "../codex-hook-review/activity.ts";

const config = JSON.parse(readFileSync(new URL("./plugin.json", import.meta.url), "utf8"));
assert.ok(compare("1.10.0", "1.9.9") > 0);
assert.throws(() => compare("1.0.1-beta.1", "1.0.0"));
const version = "2.0.0";
const checksum = "a".repeat(64);
const assets = ["codex", "codex-code-mode-host"].map(name => ({
  name: name + "-aarch64-unknown-linux-musl.tar.gz", digest: "sha256:" + checksum,
}));
const [codex, claude] = config.tools.map((tool: any) => tool.install.VM as Pin);
const release = { version, data: { assets } };
assert.deepEqual(await pinValues(codex, release), { version, cli: checksum, host: checksum });
await assert.rejects(pinValues(codex, { version, data: { assets: assets.slice(0, 1) } }));
await assert.rejects(pinValues(codex, { version, data: { assets: [assets[0], { ...assets[1], digest: "sha256:bad" }] } }));
const manifest = { version, platforms: { "linux-arm64": { binary: "claude.zst", checksum } } };
assert.deepEqual(await pinValues(claude, release, async url => {
  assert.ok(url.includes("/" + version + "/"));
  return manifest;
}), { version, checksum });
await assert.rejects(pinValues(claude, release, async () => ({ ...manifest, version: "2.0.1" })));
await assert.rejects(pinValues(claude, release, async () => ({ version, platforms: {} })));

const tmp = mkdtempSync(join(tmpdir(), "passe-release-"));
const dir = join(tmp, "vm");
mkdirSync(dir);
const file = join(dir, "flake.nix");
const start = [
  '  first = { version = "1.0.0"; checksum = "' + checksum + '"; };',
  '  second = {',
  '    version = "1.0.0";',
  '    cli = "' + checksum + '";',
  '    host = "' + checksum + '";',
  '  };',
].join("\n");
const before = "1.0.0";
const next = "b".repeat(64);
const edits = [
  { pin: "first", before, values: { version, checksum: next } },
  { pin: "second", before, values: { version, host: next, cli: next } },
];
const expected = start.replaceAll(before, version).replaceAll(checksum, next);
assert.equal(edits.reduce(updateFlake, start), expected);
assert.throws(() => updateFlake(start + "\n" + start, edits[0]));
assert.throws(() => updateFlake(start, { ...edits[0], pin: ".*" }));
assert.throws(() => updateFlake(start, { ...edits[0], pin: "second" }));
assert.throws(() => updateFlake(start, { ...edits[0], before: "0.1.0" }), /differs/);
const read = () => readFileSync(file, "utf8");
const same = async () => true;
const fail = async () => { throw new Error("failed"); };
writeFileSync(file, start);
await assert.rejects(activate(file, edits, fail, same), /restored/);
assert.equal(read(), start);
await activate(file, edits, async () => {
  assert.equal(read(), expected);
  await assert.rejects(activate(file, edits, fail, same), /lock/);
}, same);
assert.equal(read(), expected);
writeFileSync(file, start);
await assert.rejects(activate(file, edits, fail, async () => false), /verified/);
assert.equal(read(), expected);
writeFileSync(file, start);
await assert.rejects(activate(file, edits, async () => {
  writeFileSync(file, "someone else's edit");
  await fail();
}, same), /changed/);
assert.equal(read(), "someone else's edit");

const guest = { name: "Linux", prefix: ["orb", "-m", "Linux"], shared: ["/Users"] };
assert.match(reviewCommand(guest), /^'orb' '-m' 'Linux' 'node' '.*\/provider\/review.ts'$/);
assert.match(reviewCommand(mac), /^'node' '/);
const calls: string[] = [];
const services: Parameters<typeof tools>[1] = {
  async resolve(name) { return name === "VM" ? [guest] : [mac]; },
  async latest() { return release; },
  async installed() { return before; },
  async command(action, install) { calls.push([action.target.name, ...install.command].join(" ")); },
  async upgrade(group) { calls.push(group.map(item => item.install.pin).join(" ")); },
};
const plan = await tools(config, services);
assert.deepEqual(plan.problems, []);
assert.equal(plan.jobs.flatMap(job => job.labels).length, 6);
assert.deepEqual(calls, []);
for (const job of plan.jobs) await job.apply();
assert.deepEqual(calls, ["Mac codex update", "Mac pi update --self --no-approve", "Linux pi update --self --no-approve", "Mac twg upgrade --yes", "codexPin claudePin"]);
const reads: string[] = [];
const retryPlan = await tools(config, {
  ...services,
  async installed(target, tool) {
    const name = target.name + " " + tool.name;
    reads.push(name);
    if (target === mac) return version;
    if (!reads.includes("wait")) throw new Error("machine unavailable");
    return before;
  },
}, async () => { reads.push("wait"); });
assert.deepEqual(reads, [
  "Mac Codex", "Linux Codex", "Linux Claude Code", "Mac Pi", "Linux Pi", "Mac TWG",
  "wait", "Linux Codex", "Linux Claude Code", "Linux Pi",
]);
assert.deepEqual(retryPlan.problems, []);
assert.deepEqual(retryPlan.jobs.map(job => job.labels.length), [1, 2]);
assert.equal(calls.length, 5);

let attempts = 0;
const unavailable = await tools(config, {
  ...services,
  async installed(target, tool) {
    attempts++;
    if (target === mac) throw Object.assign(new Error("private arguments"), { code: "ENOENT" });
    if (tool.name === "Pi") return version;
    throw Object.assign(new Error("private arguments"), { killed: tool.name === "Codex", code: 127 });
  },
}, async () => {});
assert.equal(attempts, 8);
assert.deepEqual(unavailable.problems, [
  "Codex on Mac (command not found)", "Pi on Mac (command not found)", "TWG on Mac (command not found)",
  "Codex on Linux (version check timed out)", "Claude Code on Linux (command exited with code 127)",
]);
assert.deepEqual(unavailable.jobs, []);

const custom = { targets: { workstation: {} }, tools: [{
  name: "Other", check: ["other", "version"], release: { url: "https://example.org" },
  install: { workstation: { command: ["other", "upgrade"] } },
}] };
const customPlan = await tools(custom, services);
await customPlan.jobs[0].apply();
assert.equal(calls.at(-1), "Mac other upgrade");
assert.deepEqual(await tools(custom, { ...services, installed: async () => version }), { jobs: [], problems: [] });
const partial = await tools(config, { ...services, resolve: async name => name === "VM" ? fail() : [mac] });
assert.deepEqual(partial.problems, ["VM"]);
assert.equal(partial.jobs.length, 3);
console.log("ok configured tools, grouped profile activation, rollback and hook review");
