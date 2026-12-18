import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { queue, drain } from "./index.ts";

test("only final events with registered machines enqueue work, including tasks without tickets", async t => {
  const home = mkdtempSync(join(tmpdir(), "cleanup-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  queue(home, "unknown");
  assert.equal(existsSync(join(home, "cleanup")), false);
  const dir = join(home, "cleanup", "new-task");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "passe-linux.json"), "{}");
  queue(home, "new-task");
  const attempts: string[] = [];
  await drain(home, async machine => { attempts.push(machine); throw new Error("offline"); });
  await drain(home, async (machine, request) => {
    attempts.push(machine);
    assert.deepEqual(request, { finished: "new-task" });
    return "";
  });
  assert.deepEqual(attempts, ["passe-linux", "passe-linux"]);
});
