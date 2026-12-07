import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { worktreeReady, worktreeSettings } from "./worktree-hook.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "core.excludesFile=/dev/null", ...args], { cwd, encoding: "utf8" });
const home = mkdtempSync(join(tmpdir(), "worktrees-exclude-"));
try {
  const settings = join(home, "plugin.json");
  assert.deepEqual(worktreeSettings().exclude, ["/.pi"]);
  for (const exclude of ["/.pi", [7], [""], ["/first\n/second"], ["# END passe worktrees exclude"]]) {
    writeFileSync(settings, JSON.stringify({ exclude }));
    assert.throws(() => worktreeSettings(settings), /exclude must be a list/);
  }
  for (const machine of [undefined, "box"]) {
    const main = join(home, `${machine ?? "local"} clone`);
    const worktree = `${main} worktree`;
    mkdirSync(main);
    git(main, "init", "--quiet", "--template=");
    mkdirSync(join(main, ".pi"));
    writeFileSync(join(main, ".pi/tracked"), "original");
    git(main, "add", ".pi/tracked");
    git(main, "-c", "user.name=CI", "-c", "user.email=ci@example.org", "commit", "--quiet", "-m", "seed");
    git(main, "worktree", "add", "--quiet", "--detach", worktree);

    const info = join(main, ".git/info");
    const exclude = join(info, "exclude");
    if (machine) {
      mkdirSync(info, { recursive: true });
      writeFileSync(exclude, "/first\r\n/local-only");
    }
    const event = { main, worktree, machine };
    worktreeReady({ ...event, how: "created" });
    const rules = readFileSync(exclude, "utf8");
    worktreeReady({ ...event, how: "restored" });
    assert.equal(readFileSync(exclude, "utf8"), rules);

    symlinkSync(settings, join(worktree, "AGENTS.md"));
    writeFileSync(join(worktree, ".pi/untracked"), "private");
    writeFileSync(join(worktree, ".pi/tracked"), "edited");
    assert.equal(git(worktree, "status", "--porcelain", "--untracked-files=all"), " M .pi/tracked\n?? AGENTS.md\n");
    git(worktree, "add", ".");
    assert.equal(git(worktree, "diff", "--cached", "--name-only"), ".pi/tracked\nAGENTS.md\n");
    writeFileSync(join(main, ".pi/untracked"), "private");
    assert.equal(git(main, "status", "--porcelain"), "");

    appendFileSync(exclude, "/unmanaged");
    writeFileSync(settings, JSON.stringify({ exclude: ["/scratch"] }));
    worktreeReady({ ...event, how: "rebuilt" }, settings);
    writeFileSync(join(worktree, "scratch"), "untracked");
    const untracked = () => git(worktree, "ls-files", "--others", "--exclude-standard");
    assert.equal(untracked(), ".pi/untracked\n");
    writeFileSync(settings, JSON.stringify(machine ? {} : { exclude: [] }));
    worktreeReady({ ...event, how: "restored" }, settings);
    assert.equal(untracked(), ".pi/untracked\nscratch\n");
    assert.equal(readFileSync(exclude, "utf8"), machine ? "/first\r\n/local-only\r\n/unmanaged" : "/unmanaged");
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
