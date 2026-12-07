import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { worktreeReady } from "./worktree-hook.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "core.excludesFile=/dev/null", ...args], { cwd, encoding: "utf8" });
const home = mkdtempSync(join(tmpdir(), "worktrees-exclude-"));
try {
  const settings = join(home, "plugin.json");
  writeFileSync(settings, "{}");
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
      writeFileSync(exclude, "/AGENTS.md\r\n/local-only");
    }
    const event = { main, worktree, machine };
    worktreeReady({ ...event, how: "created" }, settings);
    const rules = readFileSync(exclude, "utf8");
    assert.equal(rules, machine ? "/AGENTS.md\r\n/local-only\r\n/.pi\r\n" : "/.pi\n/AGENTS.md\n");
    worktreeReady({ ...event, how: "restored" }, settings);
    worktreeReady({ ...event, how: "rebuilt" }, settings);
    assert.equal(readFileSync(exclude, "utf8"), rules);

    symlinkSync(settings, join(worktree, "AGENTS.md"));
    writeFileSync(join(worktree, ".pi/untracked"), "private");
    writeFileSync(join(worktree, ".pi/tracked"), "edited");
    mkdirSync(join(worktree, "docs"));
    writeFileSync(join(worktree, "docs/AGENTS.md"), "nested");
    assert.equal(git(worktree, "status", "--porcelain", "--untracked-files=all"), " M .pi/tracked\n?? docs/AGENTS.md\n");
    git(worktree, "add", ".");
    assert.equal(git(worktree, "diff", "--cached", "--name-only"), ".pi/tracked\ndocs/AGENTS.md\n");
    symlinkSync(settings, join(main, "AGENTS.md"));
    assert.equal(git(main, "status", "--porcelain"), "");
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
