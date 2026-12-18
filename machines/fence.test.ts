import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const temp = realpathSync(mkdtempSync(join(tmpdir(), "machines-fence-")));
const plugin = join(temp, "plugin");
cpSync(dirname(fileURLToPath(import.meta.url)), plugin, { recursive: true });
writeFileSync(join(plugin, "package.json"), '{"type":"module"}');
const shell = join(plugin, "fence-shell");
const view = join(temp, "mount");
const work = join(temp, "guest", "work here");
mkdirSync(join(view, "work here"), { recursive: true });
mkdirSync(work, { recursive: true });
const transport = join(temp, "transport");
writeFileSync(transport, '#!/bin/sh\nroot=$1; shift; dir=$5; shift 5\ncd "$root$dir" && exec "$@"\n', { mode: 0o755 });
writeFileSync(join(plugin, "plugin.json"), JSON.stringify({ machines: { box: { files: view, run: [transport, join(temp, "guest")], repos: "~/development/repos", worktrees: "~/development/worktrees" } } }));
const run = (cwd: string, command: string) => spawnSync(shell, ["-c", command], { cwd, encoding: "utf8", env: { ...process.env, SHELL: "/bin/sh" } });
try {
  assert.equal(run(temp, "pwd").stdout.trim(), temp);
  const vm = join(view, "work here");
  assert.equal(run(vm, "pwd").stdout.trim(), work);
  assert.equal(run(vm, "exit 7").status, 7);
  assert.equal(run(vm, "read x || echo closed").stdout.trim(), "closed");
  const job = spawn(shell, ["-c", "touch ready; (sleep 1; touch survived) & wait"], { cwd: vm, stdio: "ignore" });
  const closed = once(job, "close");
  try {
    for (let n = 0; n < 100 && !existsSync(join(work, "ready")); n++) await delay(50);
    assert.ok(existsSync(join(work, "ready")));
  } finally { job.kill("SIGKILL"); await closed; }
  await delay(1200);
  assert.equal(existsSync(join(work, "survived")), false);
} finally { rmSync(temp, { recursive: true, force: true }); }
