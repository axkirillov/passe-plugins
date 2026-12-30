import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { harnessPlugin } from "../provider/harness.ts";
import { type Passe } from "./activity.ts";
import { check as checkHook, hookMonitor } from "./index.ts";

const taskHome = mkdtempSync(join(tmpdir(), "hook-review-"));
const machine = "guest";
const cards: Parameters<Passe["post"]>[0][] = [];
const passe = { taskHome, post: card => cards.push(card) } satisfies Passe;
let targets = [{ name: machine, prefix: ["guest-runner"], shared: [] }];
const activity = hookMonitor(async () => targets, async () => undefined);
await activity.refresh(passe);
const check = (status: string) => harnessPlugin.beforeWorktree({
  taskHome, machine,
  async run(argv) {
    assert.deepEqual(argv, ["node", join(import.meta.dirname, "../provider/check-hook.ts")]);
    return status;
  },
});
try {
  await check("trusted");
  await assert.rejects(check("unknown"), /Could not check.*guest/);
  assert.ok(!existsSync(join(taskHome, "codex-hook-review.guest")));
  for (let attempt = 1; attempt <= 2; attempt++) {
    await assert.rejects(check("review"), /PreToolUse approval on guest.*Review hook in Activity.*\/hooks/);
    const offers = () => cards.filter(card => card.action === "Review hook");
    for (let n = 0; n < 50 && offers().length < attempt; n++) await pause(100);
    assert.equal(offers().length, attempt);
    assert.equal(offers().at(-1)?.target, machine);
    assert.equal(offers().at(-1)?.state, "offer");
    assert.equal(offers().at(-1)?.id, offers()[0].id);
  }
  assert.equal(cards.filter(card => card.gone).length, 1);
  const before = cards.length;
  activity.onStop(passe);
  assert.ok(cards.at(-1)?.gone, "stopping withdraws an offer that nobody would answer");
  assert.equal(cards.length, before + 1);
  await activity.refresh(passe);
  await assert.rejects(check("review"));
  await pause(1_200);
  assert.equal(cards.length, before + 1, "a stopped copy posts nothing and watches nothing");
} finally {
  targets = [];
  await activity.refresh(passe);
}

for (const [failure, detail] of [
  [{ stderr: "file:///x/server.ts:18\n\nError: Codex app server stopped (exit code 1). Last error output: Operation not permitted\n    at close (file:///x)\n\nNode.js v24.0.0\n" },
    "Could not check the Codex hook: Codex app server stopped (exit code 1). Last error output: Operation not permitted."],
  [Object.assign(new Error("Command failed"), { killed: true }), "Could not check the Codex hook: the check timed out."],
] as const) {
  const posted: typeof cards = [];
  const failing = hookMonitor(async () => [{ name: machine, prefix: [], shared: [] }],
    target => checkHook(target, async () => { throw failure; }));
  const recorder = { taskHome: mkdtempSync(join(tmpdir(), "hook-review-")), post: card => posted.push(card) } satisfies Passe;
  await failing.refresh(recorder);
  failing.onStop(recorder);
  const card = posted.find(({ state }) => state === "attention");
  assert.equal(card?.title, "Codex hook check failed");
  assert.equal(card?.target, machine);
  assert.equal(card?.detail, detail);
}
