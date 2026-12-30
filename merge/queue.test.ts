import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { panel } from "./index.ts";
import { ageOf, byRepo, hidesTab, pickRepo, shownMerges, stillWaiting } from "./panel.ts";
import { plainTitle, queuedMerge, serveQueue, type WaitingAsks } from "./queue.ts";

assert.equal(plainTitle("AB-7 Close registered work"), "Close registered work");
assert.equal(plainTitle("[AB-7] Count the age"), "Count the age");
assert.equal(plainTitle("fix(shop): name the pill (AB-7)"), "Name the pill");
assert.equal(plainTitle("AB-7 fix(suite): show a placeholder"), "Show a placeholder");
assert.equal(plainTitle("Add diff button"), "Add diff button");

const pr = (repo: string, number: number, title: string) => ({ number, title, url: `https://github.com/o/${repo}/pull/${number}` });
const ask = (file: string, at: number, data: unknown) => ({ file, sessionId: file, at, hidden: true, data });

const one = queuedMerge(ask("one", 1, { command: "gh pr merge", prs: [pr("shop", 7, "AB-7 Close work")] }), "x.atlassian.net");
assert.deepEqual(one, {
  file: "one",
  at: 1,
  repo: "shop",
  title: "Close work",
  prs: [{ number: 7, url: "https://github.com/o/shop/pull/7" }],
  ticket: { key: "AB-7", url: "https://x.atlassian.net/browse/AB-7" },
});
assert.deepEqual(queuedMerge(ask("two", 2, { command: "gh pr merge https://github.com/o/api/pull/8" })), {
  file: "two",
  at: 2,
  repo: "api",
  title: "gh pr merge https://github.com/o/api/pull/8",
  prs: [{ number: 8, url: "https://github.com/o/api/pull/8" }],
});
assert.equal(queuedMerge(ask("three", 3, undefined)).repo, "other");
console.log("ok   a waiting merge names its repository, pull requests and ticket");

const at = (repo: string, when: number) => ({ file: `${repo}${when}`, at: when, repo, title: "", prs: [] });
assert.deepEqual(byRepo([at("b", 3), at("a", 2), at("b", 1)]).map(([repo, merges]) => [repo, merges.map(merge => merge.at)]), [["b", [1, 3]], ["a", [2]]]);
assert.deepEqual([ageOf(5 * 60_000), ageOf(3 * 3_600_000), ageOf(50 * 3_600_000)], ["5m", "3h", "2d"]);
console.log("ok   merges are grouped by repository, oldest first");

const waiting = [at("b", 3), at("a", 2), at("c", 1)];
assert.deepEqual(shownMerges(waiting, new Set()), waiting);
assert.deepEqual(shownMerges(waiting, new Set(["a", "c"])).map(merge => merge.repo), ["a", "c"]);
assert.deepEqual([...pickRepo(new Set(["a", "c"]), "b", false)], ["b"]);
assert.deepEqual([...pickRepo(new Set(["a", "c"]), "a", false)], ["a"]);
assert.deepEqual([...pickRepo(new Set(["a"]), "a", false)], []);
assert.deepEqual([...pickRepo(new Set(["a"]), "b", true)], ["a", "b"]);
assert.deepEqual([...pickRepo(new Set(["a", "b"]), "a", true)], ["b"]);
assert.deepEqual([...stillWaiting(new Set(["a", "gone"]), waiting)], ["a"]);
console.log("ok   the repository filter narrows the queue and forgets repositories with nothing waiting");

const taskHome = mkdtempSync(join(tmpdir(), "merge-queue-"));
try {
  mkdirSync(join(taskHome, "plugins", "jira-inbox"), { recursive: true });
  writeFileSync(join(taskHome, "plugins", "jira-inbox", "plugin.json"), JSON.stringify({ site: "x.atlassian.net" }));
  const sent: any[] = [];
  const opened: string[] = [];
  let tell: ((waiting: WaitingAsks) => void) | undefined;
  const server = panel.serve({
    taskHome,
    send: message => { sent.push(message); },
    asks: {
      watch(kind, handler) {
        assert.equal(kind, "merge");
        tell = handler;
        return () => { tell = undefined; };
      },
      open(kind, file) {
        opened.push(`${kind}:${file}`);
        return { ok: true };
      },
    },
  });
  tell!({ asks: [ask("one", 1, { prs: [pr("shop", 7, "AB-7 Close work")] })] });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].merges[0].ticket.url, "https://x.atlassian.net/browse/AB-7");
  assert.deepEqual(server.receive("queue"), sent[0], "a panel that mounts later asks for the current queue");
  assert.deepEqual(server.receive({ open: "one" }), { ok: true });
  assert.deepEqual(opened, ["merge:one"]);
  assert.equal(hidesTab(sent[0]), false);
  assert.equal(hidesTab({ merges: [] }), true);
  server.dispose();
  assert.equal(tell, undefined);

  const older = panel.serve({ taskHome, send() {} });
  assert.deepEqual(older.receive("queue"), { merges: [] }, "a Passe build without asks keeps the tab hidden");
  assert.equal((older.receive({ open: "one" }) as { ok: boolean }).ok, false);
  older.dispose();
  console.log("ok   the tab follows the queue and opens one card");
} finally {
  rmSync(taskHome, { recursive: true, force: true });
}
