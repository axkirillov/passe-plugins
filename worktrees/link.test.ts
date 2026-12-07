import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { linkInto, linkListOf } from "./link.ts";
import { worktreeReady, worktreeSettings } from "./worktree-hook.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "worktrees-link-")));
try {
  const main = join(home, "main");
  const tree = join(home, "tree");
  const shared = join(home, "shared-agents.md");
  writeFileSync(shared, "shared\n");
  mkdirSync(join(main, ".claude", "skills", "deploy"), { recursive: true });
  mkdirSync(join(main, ".claude", "skills", "worktree"), { recursive: true });
  mkdirSync(join(main, ".pi", "skills", "review"), { recursive: true });
  symlinkSync(shared, join(main, "AGENTS.md"));
  writeFileSync(join(main, "CLAUDE.md"), "rules\n");
  mkdirSync(join(tree, ".claude", "skills", "worktree"), { recursive: true });
  mkdirSync(join(home, "elsewhere"));
  symlinkSync(join(home, "elsewhere"), join(tree, ".pi"));

  const all = ["AGENTS.md", "CLAUDE.md", "MISSING.md", ".claude/skills/*", ".pi/skills/*", ".agents/skills/*"];
  assert.deepEqual(linkInto(main, tree, all), ["AGENTS.md", "CLAUDE.md", ".claude/skills/deploy"]);
  assert.equal(readlinkSync(join(tree, "AGENTS.md")), shared, "a symlink in main is followed to its target");
  assert.equal(readlinkSync(join(tree, "CLAUDE.md")), join(main, "CLAUDE.md"), "a plain file is linked, not copied");
  assert.equal(readlinkSync(join(tree, ".claude", "skills", "deploy")), join(main, ".claude", "skills", "deploy"));
  assert.ok(!lstatSync(join(tree, ".claude", "skills")).isSymbolicLink(), "the folder itself stays real");
  assert.ok(!lstatSync(join(tree, ".claude", "skills", "worktree")).isSymbolicLink(), "what the worktree has is kept");
  assert.throws(() => lstatSync(join(home, "elsewhere", "skills")), "nothing is written through a symlink in the worktree");
  assert.deepEqual(linkInto(main, tree, all), [], "a second run links nothing");

  const fresh = join(home, "fresh");
  mkdirSync(fresh);
  assert.deepEqual(linkInto(main, fresh, [".pi/skills/*"]), [".pi/skills/review"], "the folder is made when the worktree lacks it");
  assert.deepEqual(linkInto(main, join(home, "other"), ["CLAUDE.md"], { exists: () => false, target: (path) => `/inside${path}` }), ["CLAUDE.md"]);
  assert.equal(readlinkSync(join(home, "other", "CLAUDE.md")), `/inside${join(main, "CLAUDE.md")}`, "the place translates the link's target");

  assert.equal(linkListOf(undefined, "link"), undefined);
  for (const bad of ["/abs", "../up", "a/../b", "*", "a/*/b", "a//b", "", 1]) assert.throws(() => linkListOf([bad], "link"), /link/);
  assert.throws(() => linkListOf("AGENTS.md", "link"), /must be a list/);

  const settings = join(home, "plugin.json");
  writeFileSync(settings, "{}");
  assert.deepEqual(worktreeSettings(settings), { link: [], exclude: [] });
  const hooked = join(home, "hooked");
  mkdirSync(hooked);
  worktreeReady({ worktree: hooked, main, how: "created" }, settings);
  writeFileSync(settings, JSON.stringify({ link: ["CLAUDE.md"] }));
  worktreeReady({ worktree: hooked, main, machine: "box", how: "created" }, settings);
  assert.throws(() => lstatSync(join(hooked, "CLAUDE.md")), "a worktree on a machine is left to the machines plugin");
  worktreeReady({ worktree: hooked, main, how: "restored" }, settings);
  assert.equal(readlinkSync(join(hooked, "CLAUDE.md")), join(main, "CLAUDE.md"));
  writeFileSync(settings, JSON.stringify({ links: [] }));
  assert.throws(() => worktreeSettings(settings), /unknown field links/);
} finally {
  rmSync(home, { recursive: true, force: true });
}
