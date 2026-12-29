import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { batch } from "./batch.ts";
import { change, checker, EditedInPlace, installed, stage, swap } from "./plugins.ts";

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
mkdirSync(join(root, "line"));
writeFileSync(join(root, "line", ".passe-plugin.json"), JSON.stringify({
  kind: "git", source: "https://github.com/axkirillov/passe.git", subpath: "plugins/line", managedByInit: true,
}));
const groups = installed(root);
assert.ok(![...groups.values()].flat().some(plugin => plugin.name === "line"), "the app owns updates for init.ts defaults");
assert.deepEqual([...groups.keys()], [repo]);
const [other, self] = groups.get(repo)!;
assert.equal(change(other, build), undefined);
writeFileSync(join(other.dir, "obsolete.ts"), "obsolete");
const changes = [change(other, build)!, change(self, build)!];
const cache = join(self.dir, "__pycache__");
mkdirSync(cache);
writeFileSync(join(cache, "resources.cpython-314.pyc"), "generated during update");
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
mkdirSync(cache);
writeFileSync(join(cache, "resources.cpython-314.pyc"), "generated after update");
assert.equal(change(self, build), undefined);
assert.ok(change(self, { ...build, files: build.files.map(file => ({ ...file, sha: "changed" })) }));
const selfRecord = join(self.dir, ".passe-plugin.json");
assert.ok(JSON.parse(readFileSync(selfRecord, "utf8")).files["index.ts"]);
writeFileSync(join(self.dir, "plugin.json"), "custom settings");
writeFileSync(join(self.dir, "index.ts"), "edited");
writeFileSync(join(self.dir, "extra.ts"), "added");
assert.throws(() => change(self, build), (error: unknown) => error instanceof EditedInPlace && error.files.join() === "extra.ts,index.ts");
const edited = await checker(async () => build, undefined, async () => assert.fail("unexpected retry"))(home);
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
const recovered = await checker(async project => {
  reads.push(project);
  if (reads.length === 1) throw new Error("private output");
  return build;
}, undefined, wait)(recovery);
assert.deepEqual(reads, ["owner/another", "owner/plugin-update", "owner/another"]);
assert.equal(waits, 1);
assert.deepEqual(recovered.problems, []);
assert.deepEqual(recovered.jobs.flatMap(job => job.labels), ["plugin-update build-1111111"]);

reads.length = waits = 0;
const failed = await checker(async project => {
  reads.push(project);
  throw { killed: true, stderr: "private output" };
}, undefined, wait)(recovery);
assert.equal(waits, 1);
assert.deepEqual(reads, ["owner/another", "owner/plugin-update", "owner/another", "owner/plugin-update"]);
assert.deepEqual(failed.problems, ["owner/another (GitHub request timed out)", "owner/plugin-update (GitHub request timed out)"]);

for (const [failure, reason] of [
  [{ stderr: "private output (HTTP 401)" }, "gh sign-in required"],
  [{ stderr: "gh: Forbidden (HTTP 403)", stdout: "HTTP/2.0 403 Forbidden\nX-Ratelimit-Remaining: 4000\n\n{}" }, "GitHub access denied"],
  [{ code: "ENOENT" }, "gh not found"],
] as const) {
  const partial = await checker(async project => {
    if (project === "owner/another") throw failure;
    return build;
  }, undefined, async () => assert.fail("unexpected retry"))(recovery);
  assert.deepEqual(partial.problems, ["owner/another (" + reason + ")"]);
  assert.deepEqual(partial.jobs.flatMap(job => job.labels), ["plugin-update build-1111111"]);
}

const start = Date.UTC(2026, 11, 18, 15, 0, 0);
const head = "2".repeat(40);
const oldTree = build.files.filter(file => file.path.startsWith(other.subpath + "/"));
const duringRelease = { head_sha: head, status: "in_progress", conclusion: null };
const finished = { head_sha: head, status: "completed", conclusion: "success" };
const noRetry = async () => assert.fail("unexpected immediate retry");
function publication(released = oldTree, main = build.files, runs: (typeof duringRelease | typeof finished)[] = [duringRelease], publishDuringCheck = false) {
  const requests: string[] = [];
  let latest = build.sha;
  const check = checker(undefined, undefined, noRetry, () => start, async (project, path) => {
    assert.equal(project, repo);
    requests.push(path);
    switch (path) {
      case "releases/latest": return { tag_name: "build-" + latest.slice(0, 7), target_commitish: latest };
      case "git/trees/" + build.sha + "?recursive=1": return { tree: released };
      case "git/ref/heads/main": return { object: { sha: head } };
      case "git/trees/" + head + "?recursive=1": return { tree: main };
      case "actions/runs?branch=main&event=push&head_sha=" + head:
        if (publishDuringCheck) latest = head;
        return { workflow_runs: runs };
      default: assert.fail(path);
    }
  });
  return { check: () => check(home), requests, publish() { latest = head; } };
}

const gap = publication();
assert.deepEqual(await gap.check(), { jobs: [], problems: [], retryAt: start + 60_000 });
gap.publish();
gap.requests.length = 0;
const published = await gap.check();
assert.deepEqual(published.problems, []);
assert.equal(published.retryAt, undefined);
assert.deepEqual(published.jobs.flatMap(job => job.labels), ["plugin-update build-2222222"]);
assert.deepEqual(gap.requests, ["releases/latest", "git/trees/" + head + "?recursive=1"]);

const race = await publication(oldTree, build.files, [finished], true).check();
assert.deepEqual(race.problems, []);
assert.deepEqual(race.jobs.flatMap(job => job.labels), ["plugin-update build-2222222"]);

const absent = await publication(oldTree, oldTree).check();
assert.deepEqual(absent, { jobs: [], problems: [self.name] });
for (const runs of [[], [finished], [{ ...duringRelease, head_sha: build.sha }], [{ ...finished, conclusion: "failure" }]]) {
  assert.deepEqual(await publication(oldTree, build.files, runs).check(), { jobs: [], problems: [self.name] });
}
const selfTree = build.files.filter(file => file.path.startsWith(self.subpath + "/"));
const mixed = publication([], selfTree);
assert.deepEqual(await mixed.check(), { jobs: [], problems: [other.name], retryAt: start + 60_000 });
assert.equal(mixed.requests.length, 5);
const sibling = await publication(selfTree).check();
assert.deepEqual(sibling.jobs.flatMap(job => job.labels), ["plugin-update build-1111111"]);
assert.deepEqual(sibling.problems, []);
assert.equal(sibling.retryAt, start + 60_000);

for (const [failure, cooldown] of [
  [{ stderr: "gh: API rate limit exceeded (HTTP 403)", stdout: "HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: " + (start / 1000 + 300) + "\r\n\r\n{}" }, 300_000],
  [{ stderr: "gh: Too Many Requests (HTTP 429)", stdout: "HTTP/2.0 429 Too Many Requests\nRetry-After: 30\nX-Ratelimit-Remaining: 0\nX-Ratelimit-Reset: " + (start / 1000 + 900) + "\n\n{}" }, 30_000],
  [{ stderr: "gh: You have exceeded a secondary rate limit (HTTP 403)", stdout: "HTTP/2.0 403 Forbidden\nX-Ratelimit-Remaining: 4000\n\n{\"message\":\"You have exceeded a secondary rate limit\"}" }, 60_000],
  [{ stderr: "gh: API rate limit exceeded for private account (HTTP 403)" }, 60_000],
  [{ stderr: "private output (HTTP 429)" }, 60_000],
] as const) {
  let time = start;
  const requests: string[] = [];
  let throttled = true;
  const github = checker(async project => {
    requests.push(project);
    if (throttled) throw failure;
    return build;
  }, undefined, async () => assert.fail("no retry while throttled"), () => time);
  const first = await github(recovery);
  assert.deepEqual(requests, ["owner/another"]);
  assert.deepEqual(first, { jobs: [], problems: [], retryAt: start + cooldown });
  time = start + cooldown - 1;
  throttled = false;
  const during = await github(recovery);
  assert.deepEqual(requests, ["owner/another"]);
  assert.deepEqual(during, first);
  time = start + cooldown;
  const after = await github(recovery);
  assert.deepEqual(requests, ["owner/another", "owner/another", "owner/plugin-update"]);
  assert.deepEqual(after.problems, []);
  assert.equal(after.retryAt, undefined);
  assert.deepEqual(after.jobs.flatMap(job => job.labels), ["plugin-update build-1111111"]);
}

const partial = checker(async project => {
  if (project === "owner/another") throw { stderr: "HTTP 401" };
  throw { stderr: "HTTP 429" };
}, undefined, undefined, () => start);
assert.deepEqual(await partial(recovery), {
  jobs: [], problems: ["owner/another (gh sign-in required)"], retryAt: start + 60_000,
});

const warnings: any[] = [];
let checks = 0;
const healing = batch();
healing.extend("Plugins", async () => ++checks === 1
  ? { jobs: [], problems: [], retryAt: Date.now() - 1000 }
  : { jobs: [], problems: ["owner/another (GitHub access denied)"] });
await healing.check({ taskHome: home, post: card => warnings.push(card) });
assert.deepEqual(warnings, []);
for (let tries = 0; !warnings.length && tries < 100; tries++) await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(checks, 2);
assert.equal(warnings[0].title, "Update check failed");
assert.equal(warnings[0].detail, "Could not check owner/another (GitHub access denied)");

const calls: string[] = [];
const cards: any[] = [];
const api = { taskHome: home, post: (card: any) => cards.push(card) };
const updates = batch();
updates.extend("Plugins", checker(async project => {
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

const old = batch(), fresh = batch();
const handed: any[] = [];
const hand = { taskHome: home, post: (card: any) => handed.push(card) };
let finishUpdate = () => {};
let updated = false;
old.extend("Slow", async () => ({ jobs: [{ labels: ["slow"], apply: () => new Promise<void>((_, reject) => { finishUpdate = () => { updated = true; reject(new Error("failed")); }; }) }], problems: [] }));
fresh.extend("Slow", async () => ({ jobs: updated ? [{ labels: ["after"], async apply() {} }] : [{ labels: ["too early"], async apply() {} }], problems: [] }));
await old.check(hand);
const taking = old.take(handed[0].id, hand);
await new Promise(resolve => setImmediate(resolve));
old.activity.onStop(hand);
assert.equal(handed.at(-1).state, "running", "stopping leaves a running update alone");
const checking = fresh.check(hand);
finishUpdate();
await Promise.all([taking, checking]);
const ended = handed.find(card => card.title === "Some updates need attention");
assert.equal(ended.action, undefined, "a stopped copy offers no button it could not answer");
assert.equal(handed.at(-1).detail, "after", "the next copy checks once the running update has ended");
fresh.activity.onStop(hand);
assert.ok(handed.at(-1).gone, "stopping withdraws the offer");
const quiet = handed.length;
await fresh.check(hand);
assert.equal(handed.length, quiet, "a stopped copy posts nothing");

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
console.log("ok standalone plugins, self-update, release integrity, settings, rollback, one batch action and a shared GitHub cooldown");
