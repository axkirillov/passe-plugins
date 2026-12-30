import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  askCard,
  mergeCli as cli,
  pullRequests,
  commandOf,
  fenceFor,
  formatDiffDocument,
  guardPrs,
  mergeFace,
  mergePrUrls,
  openMergeCard,
  parseMergeArgs,
  prLinks,
  readPrDiffs,
  runMerge,
  type AskCardActivity,
  type AskCardContext,
  type DiffReviewResult,
  type AskCardRunResult,
  type MergePr,
  type PluginCliApi,
  type RunGh,
  type RunShell,
} from "./index.ts";

const sha = "a".repeat(40);
const otherSha = "b".repeat(40);
const pr7: MergePr = {
  number: 7,
  url: "https://github.com/o/r/pull/7",
  title: "Add diff button",
  headRefOid: sha,
  state: "OPEN",
  isDraft: false,
};
const pr8: MergePr = {
  number: 8,
  url: "https://github.com/o/r/pull/8",
  title: "Follow up",
  headRefOid: sha,
  state: "OPEN",
  isDraft: false,
};

assert.deepEqual(prLinks("gh pr merge https://github.com/o/r/pull/7 https://github.com/o/r/pull/7 --squash"), [pr7.url]);
assert.deepEqual(prLinks("gh pr merge --squash"), []);
assert.equal(commandOf({ command: " gh pr merge 7 " }), "gh pr merge 7");
assert.equal(commandOf(" gh pr merge 7 "), "gh pr merge 7");
assert.equal(commandOf({}), undefined);

assert.deepEqual(parseMergeArgs(["gh pr merge 7 --squash", "--message", "note.md"]), { command: "gh pr merge 7 --squash", messageFile: "note.md", after: [] });
assert.deepEqual(parseMergeArgs(["--message=note.md", "gh pr merge 7"]), { command: "gh pr merge 7", messageFile: "note.md", after: [] });
assert.deepEqual(
  parseMergeArgs(["gh pr merge 7", "--after", "https://github.com/o/api/pull/3/", "--after=https://github.com/o/r/pull/4", "--message", "note.md"]).after,
  ["https://github.com/o/api/pull/3", "https://github.com/o/r/pull/4"],
);
assert.throws(() => parseMergeArgs(["gh pr merge 7", "--after", "--message", "note.md"]), /full PR URL/);
assert.throws(() => parseMergeArgs(["gh pr merge 7"]), /usage: passe pr merge/);
assert.throws(() => parseMergeArgs(["--message", "note.md"]), /usage: passe pr merge/);

assert.equal(fenceFor("plain diff"), "```");
assert.equal(fenceFor("+```ts\n+const x = 1;\n+```"), "````");
assert.equal(fenceFor("+````md\n+```ts\n+````"), "`````");

const formatted = formatDiffDocument([
  { label: "PR #7: Add diff button", url: pr7.url, patch: "+```md\n+hello\n+```\n" },
]);
assert.ok(formatted.includes("# PR #7: Add diff button\n\nhttps://github.com/o/r/pull/7\n\n````diff\n+```md\n+hello\n+```\n````\n"));

const emptyFormatted = formatDiffDocument([{ label: "PR #7", patch: "   \n" }]);
assert.ok(emptyFormatted.includes("_No diff returned._"));

{
  const runGh: RunGh = async (args) => {
    if (args[1] === "view") return JSON.stringify(pr7);
    throw new Error(`unexpected: ${args.join(" ")}`);
  };
  assert.deepEqual(await guardPrs("/repo", `gh pr merge ${pr7.url} --squash`, runGh), { ok: true, prs: [pr7] });

  const draftGh: RunGh = async () => JSON.stringify({ ...pr7, isDraft: true });
  assert.deepEqual(await guardPrs("/repo", `gh pr merge ${pr7.url}`, draftGh), {
    ok: false,
    why: "#7 is not open and ready to merge.",
  });
}

{
  let calls = 0;
  const runGh: RunGh = async () => {
    calls++;
    return JSON.stringify(calls === 1 ? pr7 : { ...pr7, state: "MERGED" });
  };
  const shell: RunShell = async () => ({ code: 0, output: "Merged" });
  assert.deepEqual(await runMerge("/repo", `gh pr merge ${pr7.url}`, [pr7], runGh, shell), {
    ok: true,
    note: "#7 merged.\nMerged",
  });

  const movedGh: RunGh = async () => JSON.stringify({ ...pr7, headRefOid: otherSha });
  let ranShell = false;
  const moved = await runMerge("/repo", `gh pr merge ${pr7.url}`, [pr7], movedGh, async () => {
    ranShell = true;
    return { code: 0, output: "" };
  });
  assert.equal(ranShell, false);
  assert.equal(moved.ok, false);
  assert.match(moved.why, /got new commits/);

  const draftGh: RunGh = async () => JSON.stringify({ ...pr7, isDraft: true });
  const draft = await runMerge("/repo", `gh pr merge ${pr7.url}`, [pr7], draftGh, async () => {
    assert.fail("a PR converted to a draft must not be merged");
  });
  assert.deepEqual(draft, { ok: false, why: "#7 is not open and ready to merge." });
}

{
  const reading = mergeFace("reading", `gh pr merge ${pr7.url} --squash`);
  assert.equal(reading.heading, "Merge PR?");
  assert.equal(reading.subtitle, `gh pr merge ${pr7.url} --squash`);
  assert.equal(reading.subtitleKind, "command");
  assert.equal(mergeFace("reading").subtitleKind, undefined);
  assert.deepEqual(
    reading.buttons.map((b) => [b.id, b.disabled]),
    [
      ["merge", true],
      ["not-yet", false],
      ["diff", false],
      ["open", false],
    ],
  );

  const ready = mergeFace({ ok: true, prs: [pr7, pr8] }, `gh pr merge ${pr7.url} ${pr8.url}`);
  assert.equal(ready.heading, "Merge 2 PRs? #7, #8");
  assert.equal(ready.subtitleKind, "command");
  assert.equal(ready.subtitle, `gh pr merge ${pr7.url} ${pr8.url}`);
  assert.equal(ready.buttons.find((b) => b.id === "open")?.label, "Open PRs");
  assert.equal(ready.buttons.find((b) => b.id === "merge")?.disabled, false);
  assert.deepEqual(mergeFace("reading", undefined, { canDiff: false }).buttons.map((b) => b.id), ["merge", "not-yet", "open"], "no diff button without a diff review plugin");
  assert.deepEqual(mergePrUrls({ ok: true, prs: [pr7, pr8] }), [pr7.url, pr8.url]);
}

{
  const seen: string[][] = [];
  const runGh: RunGh = async (args) => {
    seen.push(args);
    return "diff --git a/a.ts b/a.ts\n+ok\n";
  };
  const diffs = await readPrDiffs("/repo", `gh pr merge ${pr7.url}`, { ok: true, prs: [pr7] }, runGh);
  assert.deepEqual(seen, [["pr", "diff", pr7.url]]);
  assert.equal(diffs[0]!.label, "PR #7: Add diff button");

  const fallback = await readPrDiffs("/repo", "gh pr merge --squash", "reading", runGh);
  assert.deepEqual(seen[1], ["pr", "diff"]);
  assert.equal(fallback[0]!.label, "PR diff");
}

{
  const openedUrls: string[] = [];
  const relays: { content: string; name?: string; cwd?: string }[] = [];
  const replies: string[] = [];
  let declined = 0;
  let completedRun: (() => Promise<AskCardRunResult>) | undefined;
  let completedActivity: AskCardActivity | undefined;
  let relayOutcome: DiffReviewResult = { edited: false };

  const ctx: AskCardContext = {
    sessionId: "sid-1",
    file: "/tmp/merge-ask.md",
    data: { command: `gh pr merge ${pr7.url} --squash` },
    taskHome: "/tmp/.task",
    session: async () => ({ sessionId: "sid-1", cwd: "/repo", worktree: "repo" }),
    update: () => {},
    decline: async () => {
      declined++;
      return { ok: true };
    },
    complete: async (run, activity) => {
      completedRun = run;
      completedActivity = activity;
      return { ok: true };
    },
    openUrl: (url) => openedUrls.push(url),
    reviewDiff: async (options) => {
      relays.push(options);
      return relayOutcome;
    },
    replyAndClose: async (text) => {
      replies.push(text);
      return { ok: true };
    },
  };

  let viewCount = 0;
  const runGh: RunGh = async (args) => {
    if (args[1] === "view") {
      viewCount++;
      return JSON.stringify(viewCount >= 3 ? { ...pr7, state: "MERGED" } : pr7);
    }
    if (args[1] === "diff") return "diff --git a/README.md b/README.md\n+```ts\n+hi\n+```\n";
    throw new Error(`unexpected ${args.join(" ")}`);
  };
  const runShell: RunShell = async () => ({ code: 0, output: "squashed" });

  const ready = openMergeCard({
    ...ctx,
    data: { command: `gh pr merge ${pr7.url} --squash`, prs: [pr7] },
  }, { runGh, runShell });
  assert.equal(ready.face().heading, "Merge PR #7? Add diff button");
  await Promise.resolve();
  assert.equal(viewCount, 0);
  ready.dispose?.();

  const card = openMergeCard(ctx, { runGh, runShell });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(card.face().heading, "Merge PR #7? Add diff button");

  assert.deepEqual(await card.press("open"), { ok: true });
  assert.deepEqual(openedUrls, [pr7.url]);

  relayOutcome = { edited: false };
  assert.deepEqual(await card.press("diff"), { ok: true });
  assert.equal(relays.length, 1);
  assert.equal(relays[0]!.name, "pr-7-diff.md");
  assert.equal(relays[0]!.cwd, "/repo");
  assert.ok(relays[0]!.content.includes("````diff\n"));
  assert.deepEqual(replies, []);

  relayOutcome = { edited: true, diff: "@@ -1 +1 @@\n-old\n+please fix\n" };
  assert.deepEqual(await card.press("diff"), { ok: true });
  assert.deepEqual(replies, ["@@ -1 +1 @@\n-old\n+please fix\n"]);

  const { reviewDiff: _reviewDiff, ...withoutReview } = ctx;
  const plainGh: RunGh = async () => JSON.stringify(pr7);
  const plain = openMergeCard(withoutReview, { runGh: plainGh, runShell });
  assert.equal(plain.face().buttons.some((b) => b.id === "diff"), false);
  assert.deepEqual(await plain.press("diff"), { ok: false, why: "No installed plugin reviews diffs." });
  plain.dispose?.();

  assert.deepEqual(await card.press("not-yet"), { ok: true });
  assert.equal(declined, 1);

  assert.deepEqual(await card.press("merge"), { ok: true });
  assert.ok(completedRun);
  assert.equal(completedActivity?.quiet, true);
  const firstRun = completedRun!;
  completedRun = undefined;
  const openGh: RunGh = async () => JSON.stringify(pr7);
  const sameWorktree = openMergeCard(ctx, { runGh: openGh, runShell });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(await sameWorktree.press("merge"), { ok: true }, "a running merge in the same worktree does not block another card");
  assert.ok(completedRun);
  completedRun = firstRun;
  const mergeResult = await completedRun!();
  assert.deepEqual(mergeResult, { ok: true, note: "#7 merged.\nsquashed" });
}

{
  const command = `gh pr merge ${pr7.url} --squash`;
  let queued = 0;
  let completedRun: (() => Promise<AskCardRunResult>) | undefined;
  const queueingCtx: AskCardContext = {
    sessionId: "sid-1",
    file: "/tmp/merge-ask.md",
    data: { command, prs: [pr7] },
    taskHome: "/tmp/.task",
    session: async () => ({ sessionId: "sid-1", cwd: "/repo", worktree: "repo" }),
    update: () => {},
    decline: async () => assert.fail("a queued card is not declined"),
    queue: async () => { queued++; return { ok: true }; },
    complete: async (run) => { completedRun = run; return { ok: true }; },
    openUrl: () => {},
    replyAndClose: async () => ({ ok: true }),
  };
  let views = 0;
  const runGh: RunGh = async () => JSON.stringify(++views > 1 ? { ...pr7, state: "MERGED" } : pr7);
  const queuedCard = openMergeCard(queueingCtx, { runGh, runShell: async () => ({ code: 0, output: "" }) });
  const face = queuedCard.face();
  assert.equal(face.heading, "Merge PR #7? Add diff button");
  assert.deepEqual(face.buttons.map((b) => [b.id, b.label]), [["merge", "Merge"], ["queue", "Queue"], ["not-yet", "Not yet"], ["open", "Open PR"]]);
  assert.deepEqual(await queuedCard.press("queue"), { ok: true });
  assert.equal(queued, 1);
  assert.equal(completedRun, undefined, "queueing a card does not merge it");
  assert.deepEqual(await queuedCard.press("merge"), { ok: true });
  assert.deepEqual(await completedRun!(), { ok: true, note: "#7 merged." });
  queuedCard.dispose?.();

  const queueOff = openMergeCard({ ...queueingCtx, queueing: () => false }, { runGh: async () => JSON.stringify(pr7) });
  assert.deepEqual(queueOff.face().buttons.map((b) => b.id), ["merge", "not-yet", "open"], "an older Passe build cannot queue one card while its queue is off");
  queueOff.dispose?.();

  assert.deepEqual(
    mergeFace("merging", command, { canQueue: true }).buttons.map((b) => [b.id, b.disabled]),
    [["merge", true], ["queue", true], ["not-yet", true], ["diff", true], ["open", false]],
  );

  const { queue: _queue, ...olderPasse } = queueingCtx;
  assert.deepEqual(openMergeCard(olderPasse).face().buttons.map((b) => b.id), ["merge", "not-yet", "open"]);
}

{
  const tmp = mkdtempSync(join(tmpdir(), "merge-plugin-cli-"));
  try {
    const msg = join(tmp, "ready.md");
    writeFileSync(msg, "All checks green.\n");
    const asked: unknown[] = [];
    const passe: PluginCliApi = {
      taskHome: tmp,
      caller: () => ({ sessionId: "caller", cwd: "/repo" }),
      ask: async (options) => {
        asked.push(options);
        return 0;
      },
    };
    const args = [`gh pr merge ${pr7.url} --squash`, "--message", msg];
    const both = [`gh pr merge ${pr7.url} && gh pr merge ${pr8.url}`, "--message", msg];
    await assert.rejects(cli.run(both, passe, async (args) => {
      if (args[2] === pr7.url) return JSON.stringify(pr7);
      throw new Error("Command failed: gh pr view #8\naccess denied");
    }), /The PR could not be read: Command failed: gh pr view #8\naccess denied/);
    await assert.rejects(cli.run(args, passe, async () => "{}"), /invalid pull request/);
    for (const pr of [{ ...pr7, isDraft: true }, { ...pr7, state: "CLOSED" }]) {
      await assert.rejects(cli.run(args, passe, async () => JSON.stringify(pr)), /#7 is not open and ready/);
    }
    await assert.rejects(cli.run(["gh pr merge --squash", "--message", msg], passe, async (args, cwd) => {
      assert.equal(cwd, "/repo");
      assert.equal(args[2], "--json");
      throw new Error("no PR for current branch");
    }), /no PR for current branch/);
    const remote = { ...passe, caller: () => ({ sessionId: "caller", cwd: "/mounted/repo", machine: "passe-linux" }) };
    let remoteLookups = 0;
    for (const command of ["gh pr merge --squash", "gh pr merge 7 --squash"]) {
      await assert.rejects(cli.run([command, "--message", msg], remote, async () => {
        remoteLookups++;
        return JSON.stringify(pr7);
      }), /passe-linux.*full PR URL in the merge command/);
    }
    assert.equal(remoteLookups, 0);
    assert.deepEqual(asked, []);

    const code = await cli.run(args, remote, async (args, cwd) => {
      assert.equal(cwd, "/mounted/repo");
      assert.equal(args[2], pr7.url);
      return JSON.stringify(pr7);
    });
    assert.equal(code, 0);
    assert.deepEqual(asked, [
      {
        kind: "merge",
        message: "All checks green.\n",
        data: { command: `gh pr merge ${pr7.url} --squash`, prs: [pr7] },
        declinedText: "not yet",
      },
    ]);
    assert.equal(askCard.kind, "merge");
    assert.equal(askCard.wakeOnAnswer, true);
    assert.deepEqual(pullRequests(remote.caller(), tmp), [{ number: 7, url: pr7.url }]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

console.log("ok   merge plugin CLI, guard, merge, and diff card work");
