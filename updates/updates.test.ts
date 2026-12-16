import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mac, monitor, Notice } from "./activity.ts";
import { compare, updatePi } from "./releases.ts";
import { activate, claudePin, codexPin, updateFlake } from "./profile.ts";
import { reviewCommand } from "../codex-hook-review/index.ts";

const tmp = mkdtempSync(join(tmpdir(), "passe-release-"));
writeFileSync(join(tmp, "package.json"), '{"type":"module"}');
for (const name of ["codex-hook-review", "codex-update-mac", "codex-update-vm", "claude-update-vm", "pi-update-mac", "pi-update-vm"]) {
  const dir = join(tmp, name);
  cpSync(join(import.meta.dirname, "..", name), dir, { recursive: true, dereference: true });
  const { activity } = await import(pathToFileURL(join(dir, "index.ts")).href);
  assert.equal(typeof activity.onReady, "function");
  assert.equal(typeof activity.onAction, "function");
}

assert.ok(compare("1.10.0", "1.9.9") > 0);
assert.ok(compare("1.0.0", "2.0.0") < 0);
assert.equal(compare("1.0.0", "1.0.0"), 0);
assert.throws(() => compare("1.0.1-beta.1", "1.0.0"));
const version = "1.0.0";
const checksum = "a".repeat(64);
const assets = ["codex", "codex-code-mode-host"].map(name => ({
  name: name + "-aarch64-unknown-linux-musl.tar.gz", digest: "sha256:" + checksum,
}));
assert.deepEqual(codexPin({ version, assets }), { version, cli: checksum, host: checksum });
assert.throws(() => codexPin({ version, assets: assets.slice(0, 1) }));
assert.throws(() => codexPin({ version, assets: [assets[0], { ...assets[1], digest: "sha256:bad" }] }));
const manifest = { version, platforms: { "linux-arm64": { binary: "claude.zst", checksum } } };
assert.deepEqual(claudePin(version, manifest), { version, checksum });
assert.throws(() => claudePin("2.0.0", manifest));
assert.throws(() => claudePin(version, { version, platforms: {} }));

const dir = join(tmp, "vm");
mkdirSync(dir);
const file = join(dir, "flake.nix");
const start = [
  '  claudePin = { version = "1.0.0"; checksum = "' + checksum + '"; };',
  '  codexPin = {',
  '    version = "1.0.0";',
  '    cli = "' + checksum + '";',
  '    host = "' + checksum + '";',
  '  };',
].join("\n");
const next = { version: "2.0.0", cli: "b".repeat(64), host: "c".repeat(64) };
const expected = start.replace('version = "1.0.0";\n', 'version = "2.0.0";\n')
  .replace("cli = " + JSON.stringify(checksum), "cli = " + JSON.stringify(next.cli))
  .replace("host = " + JSON.stringify(checksum), "host = " + JSON.stringify(next.host));
assert.equal(updateFlake(start, version, { version: "2.1.0", checksum: next.cli }),
  start.replace(version, "2.1.0").replace(checksum, next.cli));
assert.throws(() => updateFlake(start + "\n" + start, version, next));
assert.throws(() => updateFlake("", version, next));
const read = () => readFileSync(file, "utf8");
const same = async () => true;
const fail = async () => { throw new Error("failed"); };
writeFileSync(file, start);
await assert.rejects(activate(file, version, next, fail, same), /restored/);
assert.equal(read(), start);
await assert.rejects(activate(file, "0.1.0", next, fail, same), /differs/);
await activate(file, version, next, async () => {
  assert.equal(read(), expected);
  await assert.rejects(activate(file, version, next, fail, same), /lock/);
}, same);
assert.equal(read(), expected);
writeFileSync(file, start);
await assert.rejects(activate(file, version, next, fail, async () => false), /verified/);
assert.equal(read(), expected);
writeFileSync(file, start);
await assert.rejects(activate(file, version, next, async () => {
  writeFileSync(file, "someone else's edit");
  await fail();
}, same), /changed/);
assert.equal(read(), "someone else's edit");

const guest = { name: "Linux", prefix: ["orb", "-m", "Linux"], shared: ["/Users"] };
assert.match(reviewCommand(guest), /^'orb' '-m' 'Linux' 'node' '.*\/provider\/review.ts'$/);
assert.match(reviewCommand(mac), /^'node' '/);
await assert.rejects(updatePi({ ...guest, prefix: ["echo", "/Users/shared/pi"] }), /separate Linux/);

let acted = 0;
let ready = false;
let unavailable = false;
const cards: any[] = [];
const api = { post: (card: any) => cards.push(card) };
const watch = monitor("Codex", async () => [mac, guest], async target => {
  if (target === mac || ready) return;
  if (unavailable) throw new Notice("Unavailable");
  return {
    key: version, title: "Available", detail: "Details", action: "Update", progress: "Working",
    async take() { acted++; ready = true; return "Done"; },
  };
}, 5);
await watch.refresh(api);
await watch.refresh(api);
assert.equal(cards.length, 1);
assert.equal(cards[0].target, "Linux");
await watch.take("other", api);
assert.equal(acted, 0);
await Promise.all([watch.take(cards[0].id, api), watch.take(cards[0].id, api)]);
assert.equal(acted, 1);
assert.deepEqual(cards.map(c => c.state), ["offer", "running", "success"]);
ready = false;
unavailable = true;
await watch.refresh(api);
assert.equal(cards.at(-1).state, "attention");
unavailable = false;
await watch.take(cards.at(-1).id, api);
assert.equal(cards.at(-1).state, "offer");
ready = true;
await watch.refresh(api);
assert.equal(cards.at(-1).gone, true);
console.log("ok separate update plugins, release integrity, activation, rollback and Activity actions");
