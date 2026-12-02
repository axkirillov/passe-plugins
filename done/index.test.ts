import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { doneHistory } from "./index.ts";

const home = mkdtempSync(join(tmpdir(), "passe-done-"));
try {
  const dir = join(home, "done");
  assert.equal(doneHistory.directory(home), dir);
  doneHistory.record({ session: { worktree: "plain" }, doneAt: 0 }, home);
  assert.deepEqual(doneHistory.list(home), []);
  assert.equal(existsSync(dir), false);

  const ticket = { key: "EXAMPLE-1", url: "https://example.invalid/browse/EXAMPLE-1" };
  const doneAt = new Date(2026, 9, 29, 10).getTime();
  doneHistory.record({ session: { worktree: "tree", named: "named", ticket }, task: "task-1", doneAt }, home);
  const [written] = doneHistory.list(home);
  assert.match(written.id, /^20261029-100000-[a-f0-9]{8}$/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, `${written.id}.json`), "utf8")), { name: "named", ticket, task: "task-1", doneAt });

  const id = "20261028-090000-aaaaaaaa";
  writeFileSync(join(dir, `${id}.json`), JSON.stringify({ name: "legacy", ticket, doneAt: 1 }));
  writeFileSync(join(dir, "20261028-090000-bbbbbbbb.json"), "{");
  writeFileSync(join(dir, "20261028-090000-cccccccc.json"), JSON.stringify({ name: "missing ticket", doneAt }));
  writeFileSync(join(dir, "stray.json"), JSON.stringify({ name: "stray", ticket, doneAt }));
  const link = { label: ticket.key, url: ticket.url };
  assert.deepEqual(doneHistory.list(home), [
    { id: written.id, name: "named", link, task: "task-1", doneAt },
    { id, name: "legacy", link, doneAt: 1 },
  ]);
  doneHistory.record({ session: { worktree: "unnamed", ticket }, doneAt: doneAt + 1 }, home);
  assert.equal(doneHistory.list(home)[0].name, "unnamed");
} finally { rmSync(home, { recursive: true, force: true }); }
