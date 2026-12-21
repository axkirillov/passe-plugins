import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { providersIn } from "./config.ts";
import { latest } from "./usage.ts";
import { usage, watchUsage } from "./index.ts";
import { sectionsOf } from "./sections.ts";

const dir = mkdtempSync(join(tmpdir(), "passe-usage-watch-"));
const file = join(dir, "usage.json");
const now = Date.now();
const gemini = { today: 1.25, week: 3.5, month: 8, total: 12 };
const ctx = { relayHome: dir, taskHome: dir, piSessionsDir: dir, models: () => [] };
writeFileSync(file, JSON.stringify({ claude: { session: { pct: 104 }, at: now }, codex: { week: { pct: 0 }, at: now }, gemini: { ...gemini, at: now } }));
const report = await usage.read(ctx);
assert.equal(report.hasValues, true);
assert.match(report.text, /Claude 5h\s+104%/);
assert.match(report.text, /Codex week\s+0%/);
assert.match(report.text, /Gemini total\s+\$12.00/);
let finish!: (value: { session: { pct: number } }) => void;
const published: ReturnType<typeof sectionsOf>[] = [];
const watch = watchUsage({
  claude: () => new Promise(resolve => { finish = resolve; }),
  codex: async () => ({ session: { pct: 100 } }),
  gemini: async () => gemini,
}, file, sections => published.push(sections));
await setImmediate();
assert.deepEqual(published.at(-1)?.map(s => s.name), ["CODEX", "GEMINI"]);
finish({ session: { pct: 104 } });
await setImmediate();
assert.deepEqual(published.at(-1)?.map(s => s.name), ["CLAUDE", "CODEX", "GEMINI"]);
assert.equal(JSON.parse(readFileSync(file, "utf8")).claude.session.pct, 104);
const before = published.length;
await watch.modelsChanged!();
assert.equal(published.length, before + 1);
watch.dispose();
await watch.modelsChanged!();
assert.equal(published.length, before + 1);
const calls: string[] = [];
const onlyCodex = {
  claude: async () => { calls.push("claude"); return {}; },
  codex: async () => { calls.push("codex"); return { week: { pct: 5 } }; },
  gemini: async () => { calls.push("gemini"); return gemini; },
};
const names = providersIn({ providers: ["codex"] });
assert.throws(() => providersIn({ providers: ["typo"] }), /providers/);
assert.throws(() => providersIn({}), /providers/);
assert.deepEqual(await latest(now, onlyCodex, file, []), {});
assert.deepEqual(Object.keys(await latest(now, onlyCodex, file, names)), ["codex"]);
assert.deepEqual(calls, []);
const fresh = join(dir, "fresh.json");
assert.deepEqual(Object.keys(await latest(now, onlyCodex, fresh, names)), ["codex"]);
const one = watchUsage(onlyCodex, fresh, sections => published.push(sections), names);
await setImmediate();
assert.equal(one.modelsChanged, undefined);
assert.deepEqual(published.at(-1)?.map(s => s.name), ["CODEX"]);
assert.deepEqual(calls, ["codex", "codex"]);
one.dispose();
console.log("ok   provider selection gates cached output, fresh reads and live polling");
console.log("ok   subscription limits and local spend refresh independently and stop together");

{
  const { prices } = await import("./index.ts");
  const opus = { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 };
  assert.deepEqual(prices.prices(undefined), {});
  assert.deepEqual(prices.prices({ providers: ["claude"] }), {});
  assert.deepEqual(prices.prices({ providers: ["claude"], prices: { "claude-opus-5-5": opus } }), { "claude-opus-5-5": opus });
  assert.throws(() => prices.prices([]), /must be an object/);
  assert.throws(() => prices.prices({ prices: [] }), /prices must be an object of models/);
  const shipped = JSON.parse(readFileSync(new URL("./plugin.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(prices.prices(shipped)), ["claude-opus-5-5", "claude-fable-5-2", "claude-sonnet-5-5", "claude-haiku-5-5"]);
  console.log("ok usage gives prices from its plugin.json");
}
