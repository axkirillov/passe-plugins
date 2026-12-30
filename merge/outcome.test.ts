import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeCli, openMergeCard, runMerge, type AskCardRunResult, type MergePr } from "./index.ts";
import { startMergeLog } from "./outcome.ts";

const home = mkdtempSync(join(tmpdir(), "merge-outcomes-"));
const taskId = "task";
const log = { home, taskId };
const dir = join(home, "tasks", taskId, "log");
const summary = join(dir, "SUMMARY.md");
const pr: MergePr = {
  number: 7, url: "https://github.com/o/r/pull/7", title: "Test change", headRefOid: "a".repeat(40),
  state: "OPEN", isDraft: false,
};
const merged = { ...pr, state: "MERGED", mergeCommit: { oid: "c".repeat(40) } };
const pages = () => readdirSync(dir).filter(name => name.startsWith("merge-"));
const page = (name: string) => readFileSync(join(dir, name), "utf8");

try {
  mkdirSync(dir, { recursive: true });
  writeFileSync(summary, "# Existing log\n");
  const owner = { sessionId: "owner", cwd: home, taskId };
  let data: unknown;
  await mergeCli.run(["example", "--message", summary], {
    taskHome: home, caller: () => owner, ask: async item => { data = item.data; return 0; },
  }, async () => JSON.stringify(pr));
  assert.equal((data as { taskId: string }).taskId, taskId);
  assert.deepEqual(pages(), []);

  let submitted = 0;
  let result: AskCardRunResult | undefined;
  let atDispatch = "";
  const card = openMergeCard({
    sessionId: owner.sessionId, file: "ask", taskHome: home, data,
    session: async () => ({ ...owner, worktree: "repo" }),
    update() {}, openUrl() {}, decline: async () => assert.fail(), replyAndClose: async () => assert.fail(),
    complete: async run => { result = await run(); return { ok: true }; },
  }, {
    runGh: async () => JSON.stringify(submitted ? merged : pr),
    runShell: async () => {
      submitted++;
      atDispatch = page(pages()[0]!);
      return { code: 0, output: "command output" };
    },
  });
  await card.press("merge");
  assert.equal(submitted, 1);
  assert.equal(result?.ok, true);
  assert.match(atDispatch, /outcome unknown/);
  assert.ok(atDispatch.includes(pr.url) && atDispatch.includes(pr.headRefOid));
  const finished = page(pages()[0]!);
  assert.ok(finished.includes(merged.mergeCommit.oid));
  assert.doesNotMatch(finished, /outcome unknown|command output|example/);
  assert.ok(page("SUMMARY.md").startsWith("# Existing log\n"));
  assert.ok(page("SUMMARY.md").includes("(" + pages()[0] + ")"));

  startMergeLog(log, [pr]);
  assert.equal(pages().length, 2);
  assert.equal(pages().filter(name => page(name).includes("outcome unknown")).length, 1);
  const noRepeat = async () => { submitted++; return { code: 0, output: "" }; };
  const already = await runMerge(home, "example", [pr], async () => JSON.stringify(merged), noRepeat, log);
  assert.equal(already.ok, true);
  assert.equal(submitted, 1);
  const invalid = await runMerge(home, "example", [pr], async () => JSON.stringify(pr), noRepeat, { home, taskId: "../other" });
  assert.equal(invalid.ok, false);
  assert.equal(submitted, 1);
  assert.equal(pages().length, 2);

  const other = { ...pr, number: 8, url: "https://github.com/o/r/pull/8" };
  let sent = false;
  const partial = await runMerge(home, "example", [pr, other], async args => {
    if (args[2] === pr.url) return JSON.stringify(sent ? merged : pr);
    if (sent) throw new Error("offline");
    return JSON.stringify(other);
  }, async () => { sent = true; throw new Error("interrupted"); }, log);
  assert.equal(partial.ok, false);
  const both = pages().map(page).find(text => text.includes(other.url))!;
  assert.ok(both.includes(merged.mergeCommit.oid));
  assert.match(both, /outcome unknown/);
  assert.doesNotMatch(both, /offline|interrupted/);

  for (const final of [pr, { ...merged, headRefOid: "b".repeat(40) }, { ...merged, url: other.url }]) {
    let calls = 0;
    const unverified = await runMerge(home, "example", [pr], async () => JSON.stringify(calls++ ? final : pr), noRepeat, log);
    assert.equal(unverified.ok, false);
  }
  console.log("ok the merge card records attempts before dispatch and only confirms the reviewed head");
} finally {
  rmSync(home, { recursive: true, force: true });
}
