import assert from "node:assert/strict";
import { lineButton } from "./index.ts";

assert.equal(lineButton.group, "working");
assert.deepEqual(await lineButton.run([]), { ok: true, note: "No working sessions to park." });
const calls: string[] = [];
const ready = (worktree: string) => ({ worktree, async park() { calls.push(worktree); return { ok: true as const, note: "writing handoff" }; } });
assert.deepEqual(await lineButton.run([ready("feature"), ready("triage")]), { ok: true, note: "Asked 2 working sessions to park." });
assert.deepEqual(calls, ["feature", "triage"]);
assert.deepEqual(await lineButton.run([
  { worktree: "one", async park() { throw new Error("pane gone"); } },
  ready("two"),
  { worktree: "three", async park() { return { ok: false, why: "three is already parking" }; } },
]), { ok: false, why: "Asked 1 working session to park.\none: pane gone\nthree is already parking" });

const refused = (worktree: string, why: string, skipped?: "left-group" | "in-transition") => ({ worktree, async park() { return { ok: false as const, why, ...(skipped && { skipped }) }; } });
const closing = refused("one", "one: closing, in any wording", "in-transition");
const moved = refused("two", "two went elsewhere", "left-group");
assert.deepEqual(await lineButton.run([...Array.from({ length: 7 }, (_, i) => ready(String(i))), closing, moved]), {
  ok: true,
  note: "Asked 7 working sessions to park.\nSkipped 2.\none: closing, in any wording\ntwo went elsewhere",
});
const stalled = "three: It stopped without writing its note.";
assert.deepEqual(await lineButton.run([closing, refused("three", stalled)]), {
  ok: false,
  why: `Asked 0 working sessions to park.\nSkipped 1.\none: closing, in any wording\n${stalled}`,
});
const untyped = "four: Closing — waiting for its note.";
assert.deepEqual(await lineButton.run([refused("four", untyped)]), { ok: false, why: `Asked 0 working sessions to park.\n${untyped}` });
