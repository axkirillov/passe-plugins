import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const temp = realpathSync(mkdtempSync(join(tmpdir(), "tool-update-recovery-")));
const repository = dirname(dirname(fileURLToPath(import.meta.url)));
for (const plugin of ["machines", "plugin-update", "tool-update"]) cpSync(join(repository, plugin), join(temp, plugin), { recursive: true });
writeFileSync(join(temp, "package.json"), '{"type":"module"}');
const state = join(temp, "state");
mkdirSync(state);
const transport = join(temp, "transport");
writeFileSync(transport, `#!/bin/sh
state=$1 name=$2
shift 2
echo "$name $*" >> "$state/calls"
[ "$1" = alpha ] || { touch "$state/installer"; exit 0; }
mode=$(head -n 1 "$state/$name.startup" 2>/dev/null)
if [ -n "$mode" ]; then
  tail -n +2 "$state/$name.startup" > "$state/$name.rest"
  mv "$state/$name.rest" "$state/$name.startup"
else
  mode=$(cat "$state/$name")
fi
case $mode in
  hang) exec sleep 60 ;;
  empty) exit 0 ;;
  *) echo "alpha $mode" ;;
esac
`, { mode: 0o755 });
const machine = (name: string) => ({ run: [transport, state, name], repos: "~/development/repos", worktrees: "~/development/worktrees" });
writeFileSync(join(temp, "machines", "plugin.json"), JSON.stringify({ machines: { flaky: machine("flaky"), steady: machine("steady") } }));
const releaseUrl = "https://releases.example.test/alpha";
writeFileSync(join(temp, "tool-update", "plugin.json"), JSON.stringify({
  targets: { Guests: { machine: "*" } },
  tools: [{ name: "Alpha", check: ["alpha", "--version"], release: { url: releaseUrl }, install: { Guests: { command: ["alpha-install"] } } }],
}));

const guest = (name: string, version: string, startup: string[] = []) => {
  writeFileSync(join(state, name), version);
  writeFileSync(join(state, name + ".startup"), startup.map(mode => mode + "\n").join(""));
};
const calls = () => existsSync(join(state, "calls")) ? readFileSync(join(state, "calls"), "utf8").trim().split("\n") : [];
const realFetch = globalThis.fetch;
globalThis.fetch = async input => {
  assert.equal(String(input), releaseUrl);
  return new Response("2.0.0\n");
};

type Card = { id: string; state: string; title: string; detail?: string; action?: string; gone?: true };
const posts: Card[] = [];
const passe = { taskHome: temp, post(card: Card) { posts.push(card); } };
const shown = () => {
  const live = new Map<string, Card>();
  for (const card of posts) card.gone ? live.delete(card.id) : live.set(card.id, card);
  return [...live.values()];
};

try {
  await import(pathToFileURL(join(temp, "tool-update", "index.ts")).href);
  const { updates } = await import(pathToFileURL(join(temp, "plugin-update", "batch.ts")).href);

  guest("flaky", "2.0.0", ["hang", "empty"]);
  guest("steady", "2.0.0");
  const started = Date.now();
  updates.activity.onReady(passe);
  await updates.check(passe);
  assert.ok(Date.now() - started >= 29_000);
  assert.deepEqual(calls(), ["flaky alpha --version", "steady alpha --version", "flaky alpha --version"]);
  const [retry] = shown();
  assert.deepEqual(shown(), [{
    id: retry.id, state: "attention", title: "Update check failed",
    detail: "Could not check Alpha on flaky (unrecognized version)", action: "Retry",
  }]);

  updates.activity.onAction(retry.id, passe);
  await updates.check(passe);
  assert.deepEqual(posts.at(-1), { id: retry.id, state: "attention", title: "", gone: true });
  assert.deepEqual(shown(), []);
  assert.equal(calls().length, 5);

  guest("flaky", "2.0.0", ["empty", "empty"]);
  guest("steady", "1.0.0");
  await updates.check(passe);
  const [partial] = shown();
  assert.deepEqual(shown(), [{
    id: partial.id, state: "offer", title: "1 update available",
    detail: "Alpha on steady 1.0.0 → 2.0.0\nCould not check Alpha on flaky (unrecognized version)", action: "Update all",
  }]);

  await updates.check(passe);
  const [recovered] = shown();
  assert.notEqual(recovered.id, partial.id);
  assert.ok(posts.some(card => card.id === partial.id && card.gone));
  assert.deepEqual(shown(), [{
    id: recovered.id, state: "offer", title: "1 update available", detail: "Alpha on steady 1.0.0 → 2.0.0", action: "Update all",
  }]);
  assert.ok(calls().every(call => call.endsWith(" alpha --version")));
  assert.equal(existsSync(join(state, "installer")), false);
  console.log("ok machine read recovery clears stale update cards without installing");
} finally {
  globalThis.fetch = realFetch;
  rmSync(temp, { recursive: true, force: true });
}
