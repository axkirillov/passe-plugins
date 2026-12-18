import assert from "node:assert/strict";
import { parseSettings } from "./settings.ts";

const box = { run: ["orb", "-m", "box"], files: "~/OrbStack/box", prompt: "Run project commands in this VM.", repos: "~/code", worktrees: "/srv/trees" };
assert.deepEqual(parseSettings({}), { machines: [], route: [] });
assert.deepEqual(parseSettings({ machines: { box }, route: { "org/*": "box" } }), {
  machines: [{ name: "box", ...box, env: {}, shared: [] }],
  route: [{ pattern: "org/*", machine: "box" }],
});
assert.deepEqual(parseSettings({ local: { repos: "~/code", worktrees: "~/trees" } }).local, { repos: "~/code", worktrees: "~/trees" });
assert.deepEqual(parseSettings({ machines: { box: { ...box, link: ["AGENTS.md", ".claude/skills/*"] } } }).machines[0]!.link, ["AGENTS.md", ".claude/skills/*"]);
assert.deepEqual(parseSettings({ machines: { box: { ...box, launch: ["/usr/local/bin/sandbox", "--"] } } }).machines[0]!.launch, ["/usr/local/bin/sandbox", "--"]);
for (const [invalid, why] of [
  [{ machines: [] }, /machines must be an object/],
  [{ machines: { "bad name": box } }, /machine's name/],
  [{ machines: { box: true } }, /machines.box must be an object/],
  [{ machines: { box: {} } }, /machines.box.run/],
  [{ machines: { box: { run: [] } } }, /machines.box.run/],
  [{ machines: { box: { ...box, files: "relative" } } }, /machines.box.files/],
  [{ machines: { box: { ...box, shared: ["relative"] } } }, /machines.box.shared/],
  [{ machines: { box: { ...box, repos: "relative" } } }, /machines.box.repos/],
  [{ machines: { box: { ...box, repos: undefined } } }, /machines.box.repos/],
  [{ machines: { box: { ...box, worktrees: undefined } } }, /machines.box.worktrees/],
  [{ local: { repos: "~/code" } }, /local.worktrees/],
  [{ local: { repos: "code", worktrees: "~/trees" } }, /local.repos/],
  [{ local: { repos: "~/code", worktrees: "~/trees", scratch: "~/s" } }, /unknown field local.scratch/],
  [{ local: "~/code" }, /local must be an object/],
  [{ machines: { box: { ...box, worktrees: "~/a/../b" } } }, /machines.box.worktrees/],
  [{ machines: { box: { ...box, env: { "a b": "1" } } } }, /machines.box.env/],
  [{ machines: { box: { ...box, env: { A: 1 } } } }, /machines.box.env/],
  [{ machines: { box: { ...box, prompt: " " } } }, /machines.box.prompt/],
  [{ machines: { box: { ...box, link: "AGENTS.md" } } }, /machines.box.link/],
  [{ machines: { box: { ...box, launch: [] } } }, /machines.box.launch/],
  [{ machines: { box: { ...box, launch: [""] } } }, /machines.box.launch/],
  [{ machines: { box: { ...box, link: [""] } } }, /machines.box.link/],
  [{ machines: { box: { ...box, disk: 1 } } }, /unknown field machines.box.disk/],
  [{ route: { "org/*": "missing" } }, /must name a machine/],
  [{ machines: { box }, route: { "/org": "box" } }, /repository's path/],
  [{ route: [] }, /route must be an object/],
] as const) assert.throws(() => parseSettings(invalid), why);
