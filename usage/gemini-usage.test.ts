import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-gemini-usage-")));


const { dayKey, hasGoogleModel, googleDaysOf, monthStartKey, read, weekStartKey } = await import("./gemini-usage.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function turn(at: string, provider: string, model: string, cost: number): string {
  return JSON.stringify({
    type: "message",
    timestamp: at,
    message: { role: "assistant", provider, model, usage: { input: 100, output: 10, cost: { total: cost } } },
  });
}

const wed = new Date(2026, 10, 25, 14, 0, 0).getTime();
check("dayKey formats local dates", dayKey(wed), "2026-11-25");
check("weekStartKey lands on Monday", weekStartKey(wed), "2026-11-23");
check("monthStartKey lands on the first", monthStartKey(wed), "2026-11-01");

const sun = new Date(2026, 10, 29, 14, 0, 0).getTime();
check("Sunday belongs to the week starting Monday", weekStartKey(sun), "2026-11-23");

const parsed = googleDaysOf(
  [
    "not json",
    turn(new Date(2026, 10, 25, 9, 0).toISOString(), "google", "gemini-4-neon", 1.25),
    turn(new Date(2026, 10, 25, 11, 0).toISOString(), "google", "gemini-4-neon", 0.75),
    turn(new Date(2026, 10, 25, 12, 0).toISOString(), "openai-codex", "gpt-6.2-sol", 9.99),
    turn(new Date(2026, 10, 25, 12, 5).toISOString(), "openrouter", "google/gemini-4-neon", 4.5),
    JSON.stringify({ type: "message", timestamp: new Date(2026, 10, 25, 12, 10).toISOString(), message: { role: "user", provider: "google", usage: { cost: { total: 5 } } } }),
    JSON.stringify({ type: "message", message: { role: "assistant", provider: "google", timestamp: new Date(2026, 10, 24, 10, 0).getTime(), usage: { cost: { total: 0.5 } } } }),
    JSON.stringify({ type: "message", message: { role: "assistant", provider: "google", usage: { cost: { total: 0.25 } } } }),
  ].join("\n"),
  new Date(2026, 10, 20, 10, 0).getTime(),
);

check("googleDaysOf sums only direct google assistant costs by local day", parsed, {
  "2026-11-25": 2,
  "2026-11-24": 0.5,
  "2026-11-20": 0.25,
});

const sessions = join(home, "pi-sessions");
const cacheFile = join(home, "cache.json");
check("empty sessions without a Google model omit Gemini", await read(wed, sessions, cacheFile), null);
check("showZero returns zeroes even before any turns exist", await read(wed, sessions, cacheFile, true), {
  today: 0,
  week: 0,
  month: 0,
  total: 0,
});

const treeA = join(sessions, "tree-a");
const treeB = join(sessions, "tree-b");
mkdirSync(treeA, { recursive: true });
mkdirSync(treeB, { recursive: true });

const fileA = join(treeA, "one.jsonl");
const fileB = join(treeB, "two.jsonl");
writeFileSync(
  fileA,
  [
    turn(new Date(2026, 10, 25, 10, 0).toISOString(), "google", "gemini-4-neon", 1.5),
    turn(new Date(2026, 10, 23, 10, 0).toISOString(), "google", "gemini-4-neon", 2.0),
    turn(new Date(2026, 10, 22, 10, 0).toISOString(), "google", "gemini-4-neon", 3.0),
  ].join("\n") + "\n",
);
writeFileSync(
  fileB,
  [
    turn(new Date(2026, 9, 15, 10, 0).toISOString(), "google", "gemini-4-neon", 4.0),
    turn(new Date(2026, 10, 25, 11, 0).toISOString(), "openai-codex", "gpt-6.2-sol", 50.0),
  ].join("\n") + "\n",
);

const first = await read(wed, sessions, cacheFile, false);
check("read buckets today, week, month and total across nested session files", first, {
  today: 1.5,
  week: 3.5,
  month: 6.5,
  total: 10.5,
});

const cached = JSON.parse(readFileSync(cacheFile, "utf8")) as { version: number; files: Record<string, { days: Record<string, number> }> };
check("cache records every scanned session file", [cached.version, Object.keys(cached.files).sort()], [1, [fileA, fileB].sort()]);

appendFileSync(fileA, turn(new Date(2026, 10, 25, 13, 0).toISOString(), "google", "gemini-4-neon", 0.25) + "\n");
const future = new Date(Date.now() + 2000);
utimesSync(fileA, future, future);
const updated = await read(wed, sessions, cacheFile, false);
check("an appended transcript updates totals", updated && {
  today: round(updated.today),
  week: round(updated.week),
  month: round(updated.month),
  total: round(updated.total),
}, {
  today: 1.75,
  week: 3.75,
  month: 6.75,
  total: 10.75,
});

rmSync(fileB);
const pruned = await read(wed, sessions, cacheFile, false);
check("a removed session file is pruned from both totals and cache", pruned, {
  today: 1.75,
  week: 3.75,
  month: 6.75,
  total: 6.75,
});
const afterPrune = JSON.parse(readFileSync(cacheFile, "utf8")) as { files: Record<string, unknown> };
check("deleted file no longer sits in the cache", Object.keys(afterPrune.files), [fileA]);

const google = hasGoogleModel([{ agent: "pi", spec: "google/gemini-4-neon" }]);
rmSync(fileA);
check("a configured google model keeps Gemini visible at zero", await read(wed, sessions, cacheFile, google), {
  today: 0,
  week: 0,
  month: 0,
  total: 0,
});

process.exit(fails ? 1 : 0);
