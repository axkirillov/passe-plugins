import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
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
await watch.modelsChanged();
assert.equal(published.length, before + 1);
watch.dispose();
await watch.modelsChanged();
assert.equal(published.length, before + 1);
console.log("ok   subscription limits and local spend refresh independently and stop together");
