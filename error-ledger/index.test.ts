import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  activity,
  cameBack,
  enter,
  itemId,
  ledgerFile,
  ledgerItem,
  readLedger,
  settle,
  taskFromItemId,
  type ActivityUpdate,
} from "./index.ts";

const home = mkdtempSync(join(tmpdir(), "error-ledger-"));
const file = ledgerFile(home);

try {
  assert.deepEqual(readLedger(file), [], "no ledger file is an empty ledger");
  writeFileSync(file, "not json");
  assert.deepEqual(readLedger(file), [], "a broken ledger file is an empty ledger");
  assert.equal(typeof activity.onStop, "function", "passe can replace the running copy");
  console.log("ok a missing or broken ledger reads as empty");

  const entry = enter({
    task: "t1",
    name: "fix-tmux",
    pane: "fix:@1.%1",
    errors: [{ error: "tmux-restart", title: "tmux was not restarted" }],
  }, file);
  assert.equal(entry.cameBack, 0);
  assert.equal(cameBack("pi-update", file), undefined, "an error no session handles is not in the ledger");
  assert.equal(cameBack("tmux-restart", file)?.cameBack, 1);
  assert.equal(cameBack("tmux-restart", file)?.cameBack, 2);
  assert.equal(readLedger(file)[0].cameBack, 2, "the repeat count is kept on disk across restarts");
  console.log("ok handled errors are found in the ledger and counted each time they come back");

  const one = ledgerItem(readLedger(file)[0]);
  assert.deepEqual(one, {
    id: itemId("t1"),
    state: "tracked",
    icon: "↻",
    title: "tmux was not restarted",
    target: "being handled in fix-tmux",
    detail: "came back 2×",
    pane: "fix:@1.%1",
    action: "dismiss",
  });

  enter({
    task: "t2",
    name: "fix-two",
    errors: [
      { error: "a", title: `${"x".repeat(100)}\nhuge stack` },
      { error: "b", title: "Cleanup failed" },
    ],
  }, file);
  const two = ledgerItem(readLedger(file).find((e) => e.task === "t2")!);
  assert.equal(two.title, "2 failures");
  assert.equal(two.detail, `${"x".repeat(79)}…\nCleanup failed`, "one short line per error");
  assert.equal(two.pane, undefined);
  assert.equal(two.action, "dismiss");
  console.log("ok ledger items show a dismiss button, name the session, and list each error on one short line");

  assert.equal(settle("t1", file), true);
  assert.equal(settle("t1", file), false, "settling twice changes nothing");
  assert.equal(cameBack("tmux-restart", file), undefined, "after settling, the error is new again");
  assert.deepEqual(readLedger(file).map((e) => e.task), ["t2"]);

  enter({ task: "t2", name: "fix-two", errors: [{ error: "c", title: "Other" }] }, file);
  assert.deepEqual(readLedger(file).map((e) => e.errors.map((x) => x.error)), [["c"]], "entering a task again replaces its entry");
  assert.equal(taskFromItemId("error-ledger:t2"), "t2");
  assert.equal(taskFromItemId("error-ledger:"), undefined);
  assert.equal(taskFromItemId("other:t2"), undefined);
  console.log("ok settling removes entries and one entry is kept per task");

  const posted: ActivityUpdate[] = [];
  const api = { taskHome: home, post: (update: ActivityUpdate) => posted.push(update) };

  activity.onReady(api);
  assert.deepEqual(posted.map((u) => u.id), ["error-ledger:t2"]);
  posted.length = 0;

  activity.onErrorHandled({
    task: "t3",
    worktree: "/tmp/worktrees/fix-it-was-not-woken",
    dir: "/tmp/tasks/t3",
    pane: "fix:@2.%4",
    reports: [{ title: "It was not woken", detail: "session stayed asleep", where: "Activity", error: "wake:demo" }],
  }, api);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].id, "error-ledger:t3");
  assert.equal(posted[0].state, "tracked");
  assert.equal(posted[0].icon, "↻");
  assert.equal(posted[0].target, "being handled in fix-it-was-not-woken");
  assert.equal(posted[0].pane, "fix:@2.%4");
  assert.equal(posted[0].action, "dismiss");
  posted.length = 0;

  const unrelated: ActivityUpdate = { id: "u1", state: "attention", title: "Something else", error: "other:err" };
  assert.equal(activity.onPost(unrelated, api), undefined);
  assert.equal(posted.length, 0);

  const repeat: ActivityUpdate = { id: "u2", state: "attention", title: "It was not woken", error: "wake:demo" };
  assert.equal(activity.onPost(repeat, api), null, "a repeat of a tracked error is suppressed");
  assert.deepEqual(posted.map((u) => ({ id: u.id, gone: u.gone, detail: u.detail, action: u.action })), [
    { id: "u2", gone: true, detail: undefined, action: undefined },
    { id: "error-ledger:t3", gone: undefined, detail: "came back 1×", action: "dismiss" },
  ]);
  posted.length = 0;

  const linking = { ...api, linksErrors: true as const };
  activity.onReady(linking);
  assert.equal(activity.onPost(repeat, linking), undefined, "a passe that links errors itself keeps the failure's own card");
  activity.onErrorHandled({ task: "t4", worktree: "/tmp/w", dir: "/tmp/t4", pane: "", reports: [{ title: "Other", detail: "", where: "Activity", error: "linked" }] }, linking);
  assert.equal(readLedger(file).some((e) => e.task === "t4"), false);
  assert.equal(posted.length, 0);

  activity.onAction("unrelated:id", api);
  assert.equal(posted.length, 0, "other plugins' actions are ignored");

  activity.onAction("error-ledger:t3", api);
  assert.deepEqual(posted, [{ id: "error-ledger:t3", state: "tracked", title: "", gone: true }]);
  assert.equal(readLedger(file).some((e) => e.task === "t3"), false, "dismissing removes the entry from disk");
  posted.length = 0;

  assert.equal(activity.onPost(repeat, api), undefined, "after dismissing, a repeat shows as a fresh failure");
  assert.equal(posted.length, 0);

  activity.onTaskDone({ task: "t2" }, api);
  assert.deepEqual(posted, [{ id: "error-ledger:t2", state: "tracked", title: "", gone: true }]);
  assert.deepEqual(readLedger(file), []);
  posted.length = 0;

  activity.onTaskDone({ task: "unknown" }, api);
  assert.equal(posted.length, 0);
  console.log("ok activity hooks restore, track, fold repeats, dismiss, and settle on done");
} finally {
  rmSync(home, { recursive: true, force: true });
}
