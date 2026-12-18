import assert from "node:assert/strict";
import { commandOn } from "./machine-provider.ts";
import type { Machine } from "./settings.ts";

const box: Machine = { name: "box", run: ["orb", "-m", "box"], shared: [], env: {}, repos: "~/development/repos", worktrees: "~/development/worktrees" };
const enter = 'orb -m box sh -c cd "$1" && shift && exec "$@" sh /home/me/w';

assert.equal(commandOn(box, `${enter} env -u CLAUDECODE A=1 claude --resume x`), "claude");
assert.equal(commandOn(box, `${enter} env A=1 /usr/local/bin/sandbox claude`), "/usr/local/bin/sandbox");
assert.equal(commandOn({ ...box, launch: ["/usr/local/bin/sandbox"] }, `${enter} env A=1 /usr/local/bin/sandbox claude --resume x`), "claude");
assert.equal(commandOn({ ...box, launch: ["/usr/local/bin/sandbox", "--"] }, `${enter} env A=1 /usr/local/bin/sandbox -- pi`), "pi");
