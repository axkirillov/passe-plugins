import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lineContribution, wakeCondition } from "./index.ts";
import { note } from "./contract/task.js";
import { requests } from "./requests.ts";

const home = mkdtempSync(join(tmpdir(), "relay-extension-"));
process.env.RELAY_QUEUE_DIR = join(home, "queue");
const id = "20261218-154029-choices";
const record = { wake: { relay: id } };
try {
  assert.deepEqual(requests.queue.list(), []);
  assert.deepEqual(requests.session.env("id"), { RELAY_SESSION: "id" });
  assert.equal(wakeCondition.matches({ command: "true" }), false);
  assert.equal(wakeCondition.matches(record.wake), true);
  assert.equal(wakeCondition.status(record), "waiting");
  const dir = join(home, id);
  mkdirSync(dir);
  const meta = join(dir, "meta.json");
  writeFileSync(meta, JSON.stringify({ abandoned: "2026-12-18T15:40:00Z" }));
  assert.equal(wakeCondition.status(record), "cancel");
  writeFileSync(meta, JSON.stringify({ accepted: "2026-12-18T15:41:00Z" }));
  writeFileSync(join(dir, "accepted.md"), "yes");
  writeFileSync(join(dir, "sent.md"), "no");
  writeFileSync(join(dir, "diff.patch"), "-no\n+yes");
  assert.equal(wakeCondition.status(record), "ready");
  assert.match(wakeCondition.message(record), /\+yes/);
  assert.equal(requests.history.list()[0].id, id);
  note(home, id);
  const rounds = requests.history.rounds(home);
  assert.equal(rounds[0].id, id);
  assert.equal(rounds[0].at.getHours(), 15);
  const groups = lineContribution.groups({ sessions: [
    { sessionId: "x", bucket: "needsYou", request: { round: id } },
    { sessionId: "y", bucket: "needsYou" },
    { sessionId: "z", bucket: "needsYou", request: {} },
  ] });
  assert.deepEqual(groups[0].rows, [{ kind: "session", id: "x" }, { kind: "session", id: "z" }]);
  assert.equal(lineContribution.sender({ card: "done" }), undefined);
  assert.equal(lineContribution.sender({ document: "test.md" }).label, "showing test.md");
} finally {
  rmSync(home, { recursive: true, force: true });
}
