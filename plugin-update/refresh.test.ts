import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { batch } from "./batch.ts";
import { checker, stage, swap } from "./plugins.ts";

const repo = "owner/project";
const subpath = "provider";
const released = "released";
const build = {
  sha: "1".repeat(40), tag: "build-1111111",
  files: [{
    type: "blob", mode: "100644", path: subpath + "/index.ts",
    sha: createHash("sha1").update("blob " + released.length + "\0" + released).digest("hex"),
  }],
};

function scenario(recorded: boolean) {
  const home = mkdtempSync(join(tmpdir(), "passe-refresh-"));
  const dir = join(home, "plugins", "provider");
  const source = join(home, "source");
  mkdirSync(join(source, subpath), { recursive: true });
  writeFileSync(join(source, subpath, "index.ts"), released);
  function installNamed(files: Record<string, string>) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
    const hashes = Object.fromEntries(Object.entries(files).map(([path, content]) => [path, createHash("sha256").update(content).digest("hex")]));
    writeFileSync(join(dir, ".passe-plugin.json"), JSON.stringify({
      kind: "git", source: "https://github.com/" + repo, subpath, ...(recorded && { files: hashes }),
    }));
  }
  const cards: any[] = [];
  const passe = { taskHome: home, post: (card: any) => cards.push(card) };
  const updates = batch();
  updates.extend("Plugins", checker(async () => build, async (_root, _repo, target, changes) => {
    const folder = mkdtempSync(join(home, "stage-"));
    for (const item of changes) stage(item, source, join(folder, item.plugin.name), target);
    swap(changes, folder, mkdtempSync(join(home, "backup-")));
  }));
  installNamed({ "index.ts": "older" });
  return {
    cards, installNamed,
    edit: () => writeFileSync(join(dir, "index.ts"), "local edit"),
    index: () => readFileSync(join(dir, "index.ts"), "utf8"),
    has: (path: string) => existsSync(join(dir, path)),
    check: () => updates.check(passe),
    take: (id: string) => updates.take(id, passe),
  };
}

const named = scenario(true);
await named.check();
const [offer] = named.cards;
assert.equal(offer.detail, "provider build-1111111");
named.installNamed({ "index.ts": released, "tsconfig.json": "{}" });
await named.check();
assert.equal(named.cards.length, 1, "an identical offer stays in place");
await named.take(offer.id);
assert.equal(named.cards.at(-1).state, "success", named.cards.at(-1).detail);
assert.equal(named.index(), released);
assert.equal(named.has("tsconfig.json"), false);

const late = scenario(true);
await late.check();
await late.check();
late.edit();
await late.take(late.cards[0].id);
assert.equal(late.cards.at(-1).state, "attention");
assert.match(late.cards.at(-1).detail, /Plugin changed since the offer/);
assert.equal(late.index(), "local edit");

const edited = scenario(true);
await edited.check();
edited.edit();
await edited.check();
assert.ok(edited.cards[1].gone, "a local edit withdraws the offer");
assert.equal(edited.cards.at(-1).state, "attention");
assert.match(edited.cards.at(-1).detail, /provider \(edited in place: index\.ts\)/);
await edited.take(edited.cards[0].id);
assert.equal(edited.index(), "local edit");

const unrecorded = scenario(false);
await unrecorded.check();
unrecorded.edit();
await unrecorded.check();
const [reviewed, withdrawn, renewed] = unrecorded.cards;
assert.ok(withdrawn.gone, "an edit without recorded hashes withdraws the offer");
assert.equal(renewed.detail, reviewed.detail);
assert.notEqual(renewed.id, reviewed.id);
await unrecorded.take(reviewed.id);
assert.equal(unrecorded.index(), "local edit");
await unrecorded.take(renewed.id);
assert.equal(unrecorded.index(), released);
console.log("ok refreshed plans, final snapshot guard and renewed review after local edits");
