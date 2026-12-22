import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { InvalidSettings, syncTick } from "./codex-sync.ts";
import { settings } from "./session-provider.ts";

const home = mkdtempSync(join(tmpdir(), "codex-sync-"));
const config = pathToFileURL(join(home, "plugin.json"));
const targets = () => settings(config).syncTo;
writeFileSync(config, JSON.stringify({ syncTo: "guest" }));
assert.throws(targets, /syncTo/);
writeFileSync(config, JSON.stringify({ syncTo: ["guest", "guest"] }));
const calls: string[] = [];
const notices: { title: string; detail?: string; gone?: true }[] = [];
let enabled = false;
let failure: Error | undefined = new Error("guest did not answer within 20 seconds");
let clock = 0;
const minute = 60_000;
const tick = syncTick({ harnessEnabled: id => id === "codex" && enabled, post: notice => notices.push(notice) }, targets, async name => {
  calls.push(name);
  if (failure) throw failure;
}, () => clock);
await tick();
assert.deepEqual(calls, []);
const handed: { id: string; gone?: true }[] = [];
let release = () => {};
const old = syncTick({ post: notice => handed.push(notice) }, () => ["guest"], async () => {
  if (handed.length) await new Promise<void>(resolve => { release = resolve; });
  throw new Error("unreachable");
}, () => handed.length * 10 * 60_000);
await old();
const inFlight = old();
old.stop();
release();
await inFlight;
await old();
assert.deepEqual(handed.map(({ id, gone }) => [id, gone]), [["provider:codex:guest", undefined], ["provider:codex:guest", true]], "stopping withdraws the card, and a sync that ends later posts nothing");
enabled = true;
await Promise.all([tick(), tick()]);
assert.deepEqual(calls, ["guest"]);
assert.equal(notices.length, 1);
assert.match(notices[0].detail!, /did not answer.*passing outage.*one minute/, "an outage says it is passing and when Passe retries");
await tick();
assert.equal(calls.length, 1, "an outage waits for its back-off");
clock += minute;
await tick();
assert.equal(calls.length, 2);
assert.match(notices[1].detail!, /two minutes/, "the second outage backs off to two minutes");
clock += 2 * minute;
await tick();
assert.match(notices[2].detail!, /five minutes/, "the third outage backs off to five minutes");
clock += 5 * minute;
await tick();
assert.equal(calls.length, 4);
assert.equal(notices.length, 3, "an unchanged outage is not posted again");
failure = undefined;
clock += 5 * minute;
await tick();
assert.equal(notices[3].gone, true, "a successful sync clears the card");
await tick();
assert.equal(calls.length, 5, "after a success the next sync waits five minutes");
clock += 5 * minute;
failure = new InvalidSettings("the guest config.toml is not valid TOML (Expected '=')");
await tick();
assert.match(notices[4].detail!, /^the guest config.toml is not valid TOML.*Check both config.toml files.*five minutes/, "bad settings name the file and do not claim an outage");
clock += minute;
await tick();
assert.equal(calls.length, 6, "bad settings retry after five minutes, not one");
writeFileSync(config, "{}");
clock += 5 * minute;
await tick();
assert.equal(calls.length, 6, "a target that is no longer configured is not synced");
assert.equal(notices.at(-1)!.gone, true, "and its card is cleared");

const source = join(home, "host.toml");
const target = join(home, ".codex", "config.toml");
mkdirSync(join(home, ".codex"));
const sync = () => execFileSync("python3", ["-I", join(import.meta.dirname, "sync-codex.py"), source],
  { env: { ...process.env, HOME: home }, stdio: "pipe" });
const rejection = () => {
  try { sync(); } catch (error) {
    const failed = error as { status: number; stderr: Buffer };
    return { status: failed.status, said: failed.stderr.toString().trim() };
  }
  throw new Error("the sync was expected to fail");
};
const fields = `model = "sample"
model_reasoning_effort = "high"
service_tier = "fast"
personality = "none"
model_auto_compact_token_limit = 200000
`;
const local = `notify = ["local"]
[hooks.state.example]
enabled = true
[projects."/local"]
trust_level = "trusted"
[other]
model = "other"
`;
writeFileSync(source, fields + 'notify = ["host"]\n[hooks.state.example]\nenabled = false\n');
writeFileSync(target, 'model = "old"\n' + local);
sync();
assert.equal(readFileSync(target, "utf8"), fields + local);
const inode = statSync(target).ino;
sync();
assert.equal(statSync(target).ino, inode);
const changed = 'model = "another"\n';
writeFileSync(source, changed);
sync();
assert.equal(readFileSync(target, "utf8"), changed + local);
for (const invalid of ["", "model = ", "model = 123"]) {
  writeFileSync(source, invalid);
  assert.throws(sync);
  assert.equal(readFileSync(target, "utf8"), changed + local);
}
writeFileSync(source, "model = ");
assert.match(rejection().said, /^the Mac config.toml is not valid TOML/);
writeFileSync(source, "model = 123");
assert.deepEqual(rejection(), { status: 3, said: "the Mac config.toml has the wrong type for model" });
writeFileSync(source, fields);
writeFileSync(target, "invalid = ");
assert.deepEqual(rejection().status, 3);
assert.match(rejection().said, /^the guest config.toml is not valid TOML/);
assert.equal(readFileSync(target, "utf8"), "invalid = ");
unlinkSync(target);
symlinkSync(source, target);
assert.throws(sync);
assert.equal(readFileSync(source, "utf8"), fields);
