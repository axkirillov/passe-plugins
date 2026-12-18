import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { batch } from "./batch.ts";
import { change, EditedInPlace, installed, plugins, stage, swap } from "./plugins.ts";

const home = mkdtempSync(join(tmpdir(), "passe-plugins-"));
const root = join(home, "plugins");
const source = join(home, "source");
const stageDir = () => mkdtempSync(join(home, "stage-"));
const repo = "owner/project";
const build = { sha: "1".repeat(40), tag: "build-1111111", files: [] as any[] };
function file(path: string, value: string) {
  const sha = createHash("sha1").update("blob " + Buffer.byteLength(value) + "\0" + value).digest("hex");
  writeFileSync(join(source, path), value);
  build.files.push({ type: "blob", mode: "100644", sha, path });
}
for (const name of ["plugin-update", "another"]) {
  const subpath = "plugins/" + name;
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(source, subpath), { recursive: true });
  writeFileSync(join(dir, ".passe-plugin.json"), JSON.stringify({ kind: "git", source: "https://github.com/" + repo + ".git", subpath }));
  writeFileSync(join(dir, "index.ts"), "current");
  writeFileSync(join(dir, "plugin.json"), "custom");
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  file(subpath + "/index.ts", name === "another" ? "current" : "new");
  file(subpath + "/plugin.json", "default");
  file(subpath + "/skip.test.ts", "ignored");
}
mkdirSync(join(root, "local"));
writeFileSync(join(root, "local", ".passe-plugin.json"), '{"kind":"local"}');
const groups = installed(root);
assert.deepEqual([...groups.keys()], [repo]);
const [other, self] = groups.get(repo)!;
assert.equal(change(other, build), undefined);
writeFileSync(join(other.dir, "obsolete.ts"), "obsolete");
const changes = [change(other, build)!, change(self, build)!];
const staging = stageDir();
for (const item of changes) stage(item, source, join(staging, item.plugin.name), build);
writeFileSync(join(self.dir, "index.ts"), "local edit");
assert.throws(() => swap(changes, staging, stageDir()), /changed/);
assert.ok(existsSync(join(other.dir, "obsolete.ts")));
assert.equal(readFileSync(join(self.dir, "index.ts"), "utf8"), "local edit");
writeFileSync(join(self.dir, "index.ts"), "current");
const backup = stageDir();
swap(changes, staging, backup);
assert.ok(existsSync(join(backup, other.name, "obsolete.ts")));
assert.equal(existsSync(join(other.dir, "obsolete.ts")), false);
assert.equal(readFileSync(join(self.dir, "index.ts"), "utf8"), "new");
assert.equal(readFileSync(join(self.dir, "plugin.json"), "utf8"), "custom");
assert.ok(existsSync(join(self.dir, "package.json")));
assert.equal(existsSync(join(self.dir, "skip.test.ts")), false);
assert.equal(change(self, build), undefined);
assert.equal(change(other, build), undefined);
const selfRecord = join(self.dir, ".passe-plugin.json");
assert.ok(JSON.parse(readFileSync(selfRecord, "utf8")).files["index.ts"]);
writeFileSync(join(self.dir, "plugin.json"), "custom settings");
writeFileSync(join(self.dir, "index.ts"), "edited");
writeFileSync(join(self.dir, "extra.ts"), "added");
assert.throws(() => change(self, build), (error: unknown) => error instanceof EditedInPlace && error.files.join() === "extra.ts,index.ts");
const edited = await plugins(home, async () => build, undefined, async () => assert.fail("unexpected retry"));
assert.deepEqual(edited.problems, ["plugin-update (edited in place: extra.ts, index.ts)"]);
assert.deepEqual(edited.jobs, []);
writeFileSync(join(self.dir, "index.ts"), "new");
rmSync(join(self.dir, "extra.ts"));
assert.equal(change(self, build), undefined);
writeFileSync(join(self.dir, "plugin.json"), "custom");
const checked: string[] = [];
const rejects = (dir: string) => { checked.push(readFileSync(join(dir, "plugin.json"), "utf8")); return ["The settings has an unknown name \"drivers\"."]; };
assert.throws(() => stage(changes[1], source, join(stageDir(), "misfit"), build, rejects),
  /plugin-update's plugin\.json does not fit build-1111111: The settings has an unknown name "drivers"\. The installed build stays\./);
assert.deepEqual(checked, ["custom"]);
stage(changes[1], source, join(stageDir(), "fits"), build, () => []);
writeFileSync(join(source, self.subpath, "index.ts"), "wrong");
assert.throws(() => stage(changes[1], source, join(stageDir(), "bad"), build), /mismatch/);
writeFileSync(join(self.dir, "index.ts"), "old");
const { files: _files, ...legacy } = JSON.parse(readFileSync(selfRecord, "utf8"));
writeFileSync(selfRecord, JSON.stringify(legacy));

const recovery = stageDir();
for (const name of ["another", "plugin-update"]) {
  const dir = join(recovery, "plugins", name);
  cpSync(join(root, name), dir, { recursive: true });
  writeFileSync(join(dir, ".passe-plugin.json"), JSON.stringify({
    kind: "git", source: "https://github.com/owner/" + name, subpath: "plugins/" + name,
  }));
}
const reads: string[] = [];
let waits = 0;
const wait = async () => { waits++; };
const recovered = await plugins(recovery, async project => {
  reads.push(project);
  if (reads.length === 1) throw new Error("private output");
  return build;
}, undefined, wait);
assert.deepEqual(reads, ["owner/another", "owner/plugin-update", "owner/another"]);
assert.equal(waits, 1);
assert.deepEqual(recovered.problems, []);
assert.deepEqual(recovered.jobs.flatMap(job => job.labels), ["plugin-update build-1111111"]);

reads.length = waits = 0;
const failed = await plugins(recovery, async project => {
  reads.push(project);
  throw { killed: true, stderr: "private output" };
}, undefined, wait);
assert.equal(waits, 1);
assert.deepEqual(reads, ["owner/another", "owner/plugin-update", "owner/another", "owner/plugin-update"]);
assert.deepEqual(failed.problems, ["owner/another (GitHub request timed out)", "owner/plugin-update (GitHub request timed out)"]);

for (const [failure, reason] of [
  [{ stderr: "gh: API rate limit exceeded for private account (HTTP 403)" }, "GitHub rate limit reached"],
  [{ stderr: "private output (HTTP 429)" }, "GitHub rate limit reached"],
  [{ stderr: "private output (HTTP 401)" }, "gh sign-in required"],
  [{ code: "ENOENT" }, "gh not found"],
] as const) {
  const partial = await plugins(recovery, async project => {
    if (project === "owner/another") throw failure;
    return build;
  }, undefined, async () => assert.fail("unexpected retry"));
  assert.deepEqual(partial.problems, ["owner/another (" + reason + ")"]);
  assert.deepEqual(partial.jobs.flatMap(job => job.labels), ["plugin-update build-1111111"]);
}

const calls: string[] = [];
const cards: any[] = [];
const api = { taskHome: home, post: (card: any) => cards.push(card) };
const updates = batch();
updates.extend("Plugins", path => plugins(path, async project => {
  assert.equal(project, repo);
  return build;
}, async (_, __, target, items) => {
  assert.equal(target, build);
  calls.push(...items.map(item => item.plugin.name));
}));
await updates.check(api);
assert.equal(cards[0].action, "Update all");
assert.match(cards[0].detail, /plugin-update build-1111111/);
updates.extend("Tools", async () => ({ jobs: [
  { labels: ["broken"], async apply() { throw new Error("private output"); } },
  { labels: ["working"], async apply() { calls.push("working"); } },
], problems: [] }));
await updates.check(api);
assert.ok(cards[1].gone);
assert.equal(cards[2].title, "3 updates available");
await updates.take(cards[0].id, api);
assert.deepEqual(calls, []);
await Promise.all([updates.take(cards[2].id, api), updates.take(cards[2].id, api)]);
assert.deepEqual(calls, ["plugin-update", "working"]);
assert.equal(cards.at(-1).action, "Recheck");
assert.doesNotMatch(cards.at(-1).detail, /private output/);
await updates.check(api);
assert.equal(cards.at(-1).action, "Update all");
updates.extend("Tools", async () => ({ jobs: [], problems: [] }));
await updates.check(api);
await updates.take(cards.at(-1).id, api);
assert.equal(cards.at(-1).state, "success");

const standalone = stageDir();
writeFileSync(join(standalone, "package.json"), '{"type":"module"}');
async function load(name: string) {
  const dir = join(standalone, name);
  cpSync(join(import.meta.dirname, "..", name), dir, { recursive: true, filter: path => !path.endsWith(".test.ts") });
  if (name === "tool-update") {
    const settings = { targets: { local: {} }, tools: [{ name: "test", replaceOffer: "offer-", install: { local: {} } }] };
    writeFileSync(join(dir, "plugin.json"), JSON.stringify(settings));
  }
  return (await import(pathToFileURL(join(dir, "index.ts")).href + "?version=1")).activity;
}
assert.equal(typeof (await load("plugin-update")).onReady, "function");
const extension = await load("tool-update");
assert.equal(extension.onPost({ id: "offer-1.0.0", state: "offer" }), null);
assert.equal(extension.onPost({ id: "offer-1.0.0", state: "running" }), undefined);
assert.equal(extension.onPost({ id: "unrelated", state: "offer" }), undefined);
assert.equal(typeof (await load("codex-hook-review")).onAction, "function");
console.log("ok standalone plugins, self-update, release integrity, settings, rollback and one batch action");
