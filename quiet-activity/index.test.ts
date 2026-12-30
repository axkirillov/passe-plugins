import assert from "node:assert/strict";
import { activity } from "./index.ts";

const post = (title: string, state: string) => activity.onPost({ id: "one", title, state });

for (const [title, state] of [["Waking", "running"], ["Waking", "success"], ["Done", "success"],
  ["Snoozing", "running"], ["Opening", "success"], ["Task started", "success"], ["Workflow unblocked", "success"],
  ["Parking", "running"], ["Ending the task", "running"], ["Merging", "running"], ["Posting to Slack", "running"], ["Logging in", "running"],
]) {
  assert.deepEqual(post(title, state), { id: "one", title, state, gone: true });
}
for (const [title, state] of [
  ["It was not woken", "attention"], ["Waking", "attention"], ["Needs attention", "attention"],
  ["Ending the task", "success"], ["It ended with a problem", "attention"], ["Updates complete", "success"],
  ["passe is up to date", "success"], ["Routing the task again", "running"], ["Worktree removed", "attention"],
]) assert.equal(post(title, state), undefined, `${title} stays`);
assert.equal(activity.onPost({ id: "one", title: "", state: "attention", gone: true }), undefined);
