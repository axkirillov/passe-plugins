import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { note } from "../relay/contract/task.js";
import { cli, fixRequest, promptOf, settingsOf } from "./index.ts";
import { proposal } from "./proposal.ts";
import { recall } from "./recall.ts";

const home = mkdtempSync(join(tmpdir(), "fixer-evidence-"));
const relay = join(home, "relay");
process.env.RELAY_QUEUE_DIR = join(relay, "queue");
const worktree = join(home, "repo");
const path = (id: string) => join(home, "tasks", id);
const reason = "the workflow's current session is missing; no replacement was started.";
const report = (why: string, phase: string) => ({
  title: "Workflow blocked", detail: "feature · " + phase + ": " + why, where: "Activity", target: "repo",
});
function task(day: number, phase: string, why: string, log: string) {
  const id = "202612" + day + "-130000-fix-passe-error-workflow-blocked";
  mkdirSync(join(path(id), "log"), { recursive: true });
  writeFileSync(join(path(id), "request.md"), fixRequest([report(why, phase)], "Shared prompt boilerplate"));
  writeFileSync(join(path(id), "log", "where-it-stands.md"), "# Status\n" + log);
  return id;
}

function edit(day: number, answer: string) {
  const id = "202612" + day + "-131000-answer";
  const dir = join(relay, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "sent.md"), "Use this option.");
  writeFileSync(join(dir, "accepted.md"), "Use this option.\n" + answer);
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ cwd: worktree }));
  note(worktree, id);
}

try {
  assert.equal(cli.name, "fixer");
  const prompt = promptOf(settingsOf());
  assert.match(prompt, /sessions --journal/);
  assert.match(prompt, /disconnected host leaves the outcome unknown/);
  assert.match(prompt, /Never promote.*obsolete workaround/);
  assert.match(prompt, /passe fixer propose/);
  const old = task(10, "build", reason, "The host confirmed exit.");
  const prior = task(11, "review", reason, "Checked ownership.\nRestored the original run.");
  const other = task(12, "review", "source moved", "Patch for an obsolete build.");
  const current = task(13, "review", reason, "Verified the original run resumed.");
  task(14, "review", reason, "Future evidence");
  const dir = join(path(prior), "conversations", "codex");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "session.json"), JSON.stringify({
    taskId: prior, worktrees: [worktree],
    startedAt: new Date(2026, 11, 11, 13).getTime(), endedAt: new Date(2026, 11, 11, 14).getTime(),
  }));
  edit(10, "Older unrelated exchange");
  edit(11, "Hold off.");
  edit(12, "A new task in the same worktree");
  const matches = await recall(home, current, "");
  assert.deepEqual(matches.results.map(result => result.task), [prior, old]);
  assert.match(matches.notice, /only to their source task/);
  const top = JSON.stringify(matches.results[0]);
  assert.match(top, /Restored the original run/);
  assert.match(top, /Hold off/);
  assert.doesNotMatch(top, /Older unrelated|new task/);
  assert.match(JSON.stringify(matches.results[1]), /unavailable/);
  assert.deepEqual((await recall(home, current, "obsolete")).results.map(result => result.task), [other]);
  assert.deepEqual((await recall(home, current, "boilerplate")).results, []);
  const multi = fixRequest([report(reason, "review"), report("source moved", "build")], "");
  writeFileSync(join(path(current), "request.md"), multi);
  assert.equal((await recall(home, current, "")).results.length, 3);
  assert.equal((await recall(home, current, "missing")).results.length, 2);
  assert.equal((await recall(home, current, "no such cause")).results.length, 0);
  assert.equal((await recall(home, current, "original run")).results.length, 1);
  console.log("ok Fixer shows earlier evidence and corrections within the recorded session, excluding prompt echoes");

  const skill = join(home, "SKILL.md");
  const file = join(home, "proposal.json");
  const before = "Check the owner.";
  writeFileSync(skill, before);
  const item = {
    priorTask: prior, skill, before, after: "Check the run identity.", currentEvidence: "Verified the original run resumed.",
    priorEvidence: "Restored the original run.", exception: "The session was handed off.",
  };
  function draft(changes = {}) {
    writeFileSync(file, JSON.stringify({ ...item, ...changes }));
    return proposal(home, current, file);
  }
  const offered = draft();
  assert.ok(offered.includes(prior) && offered.includes(current) && offered.includes(item.exception));
  assert.ok(offered.includes("-" + before + "\n+" + item.after));
  assert.throws(() => draft({ priorTask: current }), /different earlier/);
  assert.throws(() => draft({ priorEvidence: "Unverified." }), /Quote verified/);
  assert.throws(() => draft({ exception: "" }), /exception/);
  assert.throws(() => draft({ currentEvidence: "unrelated" }), /Quote verified/);
  assert.equal(readFileSync(skill, "utf8"), before);
  writeFileSync(skill, "Newer instructions.");
  assert.throws(() => draft(), /unique passage/);
  assert.equal(readFileSync(skill, "utf8"), "Newer instructions.");
  console.log("ok one reviewable proposal needs two real excerpts and a current target, and never modifies a skill");
} finally {
  rmSync(home, { recursive: true, force: true });
}
