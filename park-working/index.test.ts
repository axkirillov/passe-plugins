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
