import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dependenciesOf, recordAfter, waitingFor } from "./after.ts";
import { mergeCli, openMergeCard, prCli, type AskCardContext, type AskCardRunResult, type MergePr, type PluginCliApi, type RunGh } from "./index.ts";
import { queuedMerge } from "./queue.ts";

const url = (repo: string, number: number) => `https://github.com/o/${repo}/pull/${number}`;
const base = url("backend", 4171);
const security = url("backend", 4189);
const search = url("search", 477);
const front = url("frontends", 4479);
const sha = "a".repeat(40);
const pr = (link: string, state = "OPEN"): MergePr => ({ number: Number(link.split("/").pop()), url: link, title: "T", headRefOid: sha, state, isDraft: false });

const home = mkdtempSync(join(tmpdir(), "merge-after-"));
try {
  recordAfter(home, "add", search, [base]);
  recordAfter(home, "add", front + "/", [base]);
  recordAfter(home, "add", base, [security]);
  assert.deepEqual(dependenciesOf(home, [search]).map(dep => [dep.repo, dep.number]), [["backend", 4171]]);
  assert.deepEqual(dependenciesOf(home, [front]).map(dep => dep.url), [base]);
  assert.deepEqual(dependenciesOf(home, [search, base]).map(dep => dep.url), [security], "a card that merges both PRs only waits for outside ones");
  assert.throws(() => recordAfter(home, "add", security, [search]), /already waits for/);
  assert.throws(() => recordAfter(home, "add", base, [base]), /cannot wait for itself/);
  recordAfter(home, "remove", base, [security]);
  assert.deepEqual(dependenciesOf(home, [base]), []);
  recordAfter(home, "add", base, [security]);

  const deps = dependenciesOf(home, [search, base]).concat(dependenciesOf(home, [front]));
  const states: Record<string, string> = { [security]: "CLOSED", [base]: "OPEN" };
  assert.equal(
    await waitingFor(deps, async link => states[link]!),
    "Waits for backend #4189 (closed without merging), backend #4171 (open) to merge first.",
  );
  assert.equal(await waitingFor(deps, async () => "MERGED"), undefined);
  assert.match((await waitingFor(deps.slice(0, 1), async () => { throw new Error("denied"); }))!, /backend #4189 \(unreadable: denied\)/);
  console.log("ok   pull requests remember what must merge before them");

  const queued = queuedMerge({ file: "f", sessionId: "s", at: 1, hidden: true, data: { command: `gh pr merge ${search}`, prs: [pr(search)] } }, undefined, home);
  assert.deepEqual(queued.after, [{ name: "backend #4171", url: base }]);
  assert.equal(queuedMerge({ file: "f", sessionId: "s", at: 1, hidden: true, data: { prs: [pr(security)] } }, undefined, home).after, undefined);
  console.log("ok   the merge queue tab names what a merge waits for");

  let baseState = "OPEN";
  let ran: (() => Promise<AskCardRunResult>) | undefined;
  let merged = false;
  const runGh: RunGh = async (args) => {
    if (args.includes("state")) return JSON.stringify({ state: args[2] === base ? baseState : "MERGED" });
    return JSON.stringify(pr(args[2]!, merged ? "MERGED" : "OPEN"));
  };
  const ctx: AskCardContext = {
    sessionId: "s",
    file: "/tmp/ask.md",
    data: { command: `gh pr merge ${search} --squash`, prs: [pr(search)] },
    taskHome: home,
    session: async () => ({ sessionId: "s", cwd: "/repo", worktree: "repo" }),
    update: () => {},
    decline: async () => ({ ok: true }),
    complete: async (run) => { ran = run; return { ok: true }; },
    openUrl: () => {},
    replyAndClose: async () => ({ ok: true }),
  };
  const card = openMergeCard(ctx, { runGh, runShell: async () => { merged = true; return { code: 0, output: "" }; } });
  await new Promise(r => setTimeout(r, 20));
  let face = card.face();
  assert.equal(face.trouble, "Waits for backend #4171 (open) to merge first.");
  assert.deepEqual(face.buttons.find(b => b.id === "merge"), { id: "merge", label: "Check again", tone: "default", disabled: false });
  assert.deepEqual(await card.press("merge"), { ok: false, why: "Waits for backend #4171 (open) to merge first." });
  assert.equal(ran, undefined, "a waiting card does not merge");
  baseState = "MERGED";
  assert.deepEqual(await card.press("merge"), { ok: true });
  assert.equal(ran, undefined, "checking again does not merge on its own");
  face = card.face();
  assert.equal(face.trouble, undefined);
  assert.equal(face.buttons.find(b => b.id === "merge")?.label, "Merge");
  baseState = "OPEN";
  assert.deepEqual(await card.press("merge"), { ok: false, why: "Waits for backend #4171 (open) to merge first." }, "Merge checks again before it runs");
  baseState = "MERGED";
  await card.press("merge");
  assert.deepEqual(await card.press("merge"), { ok: true });
  assert.ok(ran);
  assert.equal((await ran!()).ok, true);
  card.dispose?.();
  console.log("ok   a merge card waits until the pull requests before it merge");

  const lines: string[] = [];
  const log = console.log;
  const passe: PluginCliApi = { taskHome: home, caller: () => ({ sessionId: "s", cwd: "/repo" }), ask: async () => 0 };
  console.log = (line: string) => { lines.push(line); };
  try {
    assert.equal(await prCli.run(["after", front], passe), 0);
  } finally {
    console.log = log;
  }
  assert.deepEqual(lines, [base]);
  assert.equal(await prCli.run(["after", "--remove", front, base], passe), 0);
  assert.deepEqual(dependenciesOf(home, [front]), []);
  await assert.rejects(prCli.run(["after", "--remove", front], passe), /usage: passe pr after/);

  const msg = join(home, "ready.md");
  writeFileSync(msg, "Ready.\n");
  let asked = 0;
  await mergeCli.run([`gh pr merge ${front} --squash`, "--after", base, "--message", msg], { ...passe, ask: async () => { asked++; return 0; } }, async () => JSON.stringify(pr(front)));
  assert.equal(asked, 1);
  assert.deepEqual(dependenciesOf(home, [front]).map(dep => dep.url), [base]);
  await assert.rejects(
    mergeCli.run([`gh pr merge ${security} --squash`, "--after", front, "--message", msg], passe, async () => JSON.stringify(pr(security))),
    /already waits for/,
  );
  console.log("ok   agents name pull requests to merge first when asking or later");
} finally {
  rmSync(home, { recursive: true, force: true });
}
