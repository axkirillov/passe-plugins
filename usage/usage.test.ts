import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "passe-usage-")));
const file = join(home, "usage.json");

const {
  askMissCapMs,
  askMissMs,
  askMs,
  askNearMs,
  latest: readLatest,
  merge,
  nextAsk,
  plainSpend,
  sessionEta,
  share: store,
  shared: cached,
  shareMs,
  spendOf,
  tokenOf,
  trackSession,
} = await import("./usage.ts");

const share = store.bind(null, file);
const shared = cached.bind(null, file);
const latest = (now: number, readers: import("./usage.ts").UsageReaders) => readLatest(now, readers, file);

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const his = {
  five_hour: { utilization: 22.0 },
  seven_day: { utilization: 64.0 },
  extra_usage: {
    is_enabled: true,
    monthly_limit: 350000,
    used_credits: 320447.0,
    utilization: 91.5562857142857,
    currency: "EUR",
    decimal_places: 2,
    disabled_reason: null,
    user_disabled: false,
    spend_limit_reached: false,
    credits_ever_enabled: true,
    daily: null,
    weekly: null,
  },
};

check("his own answer reads back as the three numbers", spendOf(his), {
  session: { pct: 22 },
  week: { pct: 64 },
  credits: { pct: 91.5562857142857, spent: 3204.47, limit: 3500, currency: "EUR" },
});

check("minor units become money by the places the account states", spendOf({
  extra_usage: { is_enabled: true, monthly_limit: 350000, used_credits: 311002, currency: "EUR", decimal_places: 2 },
}).credits, { pct: (311002 / 350000) * 100, spent: 3110.02, limit: 3500, currency: "EUR" });

check("a currency with no minor unit is not divided", spendOf({
  extra_usage: { is_enabled: true, monthly_limit: 40000, used_credits: 12345, currency: "JPY", decimal_places: 0 },
}).credits, { pct: (12345 / 40000) * 100, spent: 12345, limit: 40000, currency: "JPY" });

check(
  "credits turned off on the account leave the two percentages standing",
  spendOf({ five_hour: { utilization: 3 }, seven_day: { utilization: 9 }, extra_usage: { is_enabled: false } }),
  { session: { pct: 3 }, week: { pct: 9 } },
);

check(
  "a bucket the answer does not carry is left out rather than shown as zero",
  spendOf({ seven_day: { utilization: 64 } }),
  { week: { pct: 64 } },
);

check("an answer with none of them says so", spendOf({}).why, "the usage call answered with none of the numbers");
check("so does an answer that is not an object", spendOf(null).why, "the usage call answered with none of the numbers");
check("a string where a number belongs is not a number", spendOf({ five_hour: { utilization: "22" } }).why, "the usage call answered with none of the numbers");

check("a nonsense currency falls back rather than reaching Intl", spendOf({
  extra_usage: { is_enabled: true, monthly_limit: 100, used_credits: 50, currency: "credits", decimal_places: 2 },
}).credits?.currency, "USD");

check("a zero limit is no limit at all", spendOf({
  extra_usage: { is_enabled: true, monthly_limit: 0, used_credits: 50, currency: "EUR", decimal_places: 2 },
}).credits, undefined);

check(
  "the token comes out of the keychain item's own shape",
  tokenOf(JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-xyz", expiresAt: 1 } })),
  "sk-ant-oat01-xyz",
);
check("an item without that shape has no token in it", tokenOf(JSON.stringify({ accessToken: "loose" })), null);
check("an empty token is no token", tokenOf(JSON.stringify({ claudeAiOauth: { accessToken: "" } })), null);
check("neither has one that is not JSON", tokenOf("security: SecKeychainSearchCopyNext"), null);
check("nor an empty read", tokenOf(""), null);

check(
  "the plain report names Claude and spells the money out",
  plainSpend({ claude: spendOf(his) }),
  "Claude 5h        22%\nClaude week      64%\nClaude credits   92%  3204.47 of 3500.00 EUR",
);
check("a Claude failure reports itself and nothing else", plainSpend({ claude: { why: "no access token" } }), "no access token");
check(
  "the plain report uses the provider duration for a weekly Codex primary",
  plainSpend({
    codex: {
      week: { pct: 5, minutes: 10_080, resetsAt: 9_000_000 },
      primary: "week",
      credits: { unlimited: false, balance: "25.4" },
      resetCredits: 2,
    },
  }),
  "Codex week        5%  resets 1970-01-01T02:30:00.000Z\nCodex credits   25.4\nCodex resets    2",
);
check(
  "provider reset timestamps survive the Claude response",
  spendOf({ five_hour: { utilization: 22, resets_at: "2026-09-09T17:15:00Z" } }).session,
  { pct: 22, resetsAt: Date.parse("2026-09-09T17:15:00Z") },
);

check(
  "a sample outside the 15-minute window is dropped, the new one kept",
  trackSession([{ t: 0, pct: 10 }], 15, 1_000_000),
  [{ t: 1_000_000, pct: 15 }],
);
check(
  "a sample still inside the window stays alongside the new one",
  trackSession([{ t: 0, pct: 10 }], 12, 500_000),
  [{ t: 0, pct: 10 }, { t: 500_000, pct: 12 }],
);

check("one sample is not a trend", sessionEta([{ t: 0, pct: 20 }]), undefined);
check(
  "two samples a minute apart are not enough span to trust",
  sessionEta([{ t: 0, pct: 20 }, { t: 60_000, pct: 21 }]),
  undefined,
);
check(
  "a flat percentage never reaches 100",
  sessionEta([{ t: 0, pct: 20 }, { t: 600_000, pct: 20 }]),
  undefined,
);
check(
  "a falling percentage never reaches 100 either",
  sessionEta([{ t: 0, pct: 30 }, { t: 600_000, pct: 20 }]),
  undefined,
);
check(
  "a steady climb projects forward to the moment it hits 100",
  sessionEta([{ t: 0, pct: 20 }, { t: 600_000, pct: 30 }]),
  4_800_000,
);

check("a reading well under the wall is worth asking for every five minutes", nextAsk({ session: { pct: 22 } }, 0), askMs);
check("a reading against the wall is worth asking for every minute", nextAsk({ session: { pct: 96 } }, 0), askNearMs);
check("ninety is already near enough", nextAsk({ session: { pct: 90 } }, 0), askNearMs);
check("a weekly Codex primary near its wall also asks every minute", nextAsk({ week: { pct: 96 }, primary: "week" }, 0), askNearMs);
check("an answer with no session in it falls back to the slow rate", nextAsk({ week: { pct: 64 } }, 0), askMs);
check(
  "a session already spent goes back to the slow rate — the only news left is the rollover",
  nextAsk({ session: { pct: 100 } }, 0),
  askMs,
);
check("the first miss on standing numbers waits the base interval", nextAsk({ session: { pct: 96 } }, 1), askMissMs);
check("the second doubles it", nextAsk({ session: { pct: 40 } }, 2), 2 * askMissMs);
check(
  "and that backoff stops climbing at twenty minutes",
  nextAsk({ session: { pct: 40 } }, 9),
  askMissCapMs,
);

check("a band with nothing on it asks again in a minute", nextAsk({}, 1), askNearMs);
check("then two", nextAsk({}, 2), 2 * askNearMs);
check("then four", nextAsk({}, 3), 4 * askNearMs);
check("and settles at the base rate rather than climbing to twenty", nextAsk({}, 9), askMs);

const good = { session: { pct: 40 }, week: { pct: 64 }, sessionEta: 9_000_000 };
check("a good answer is stamped with the moment it was read", merge(null, good, 1_000), { ...good, at: 1_000 });
check(
  "a refusal keeps the numbers standing and says nothing about itself",
  merge({ ...good, at: 1_000 }, { why: "the usage call was refused" }, 60_000),
  { at: 1_000, session: { pct: 40 }, week: { pct: 64 }, sessionEta: 9_000_000 },
);
check(
  "a refusal with nothing to stand on says why",
  merge(null, { why: "the usage call was refused" }, 60_000).why,
  "the usage call was refused",
);
check(
  "numbers half an hour old admit their age",
  merge({ ...good, at: 1_000 }, { why: "the usage call was refused" }, 1_000 + 34 * 60_000).why,
  "these numbers are 34 minutes old",
);
check(
  "and drop the estimate, which no longer projects from anything",
  merge({ ...good, at: 1_000 }, { why: "the usage call was refused" }, 1_000 + 34 * 60_000).sessionEta,
  undefined,
);
check(
  "twenty-nine minutes is still fresh enough to keep quiet about",
  merge({ ...good, at: 1_000 }, { why: "the usage call was refused" }, 1_000 + 29 * 60_000).why,
  undefined,
);
check(
  "half an hour is where it starts saying so",
  merge({ ...good, at: 1_000 }, { why: "the usage call was refused" }, 1_000 + 30 * 60_000).why,
  "these numbers are 30 minutes old",
);

check("with nothing written down there is nothing to share", shared(1_000), null);

share({ claude: { session: { pct: 40 }, week: { pct: 64 }, at: 1_000 } });
check("provider-keyed values are handed back whole", shared(1_000 + shareMs), {
  claude: { session: { pct: 40 }, week: { pct: 64 }, at: 1_000 },
});
check("but not once they are older than the ten minutes they are good for", shared(1_001 + shareMs), null);

writeFileSync(join(home, "usage.json"), JSON.stringify({ session: { pct: 41 }, at: 2_000 }));
check("the old Claude-only cache shape is still read", shared(2_000), {
  claude: { session: { pct: 41 }, at: 2_000 },
});

share({
  claude: { session: { pct: 42 }, at: 10_000 },
  codex: { session: { pct: 23, resetsAt: 9_000_000 }, at: 20_000 },
});
check("each cached provider has its own freshness", shared(10_000 + shareMs + 1), {
  codex: { session: { pct: 23, resetsAt: 9_000_000 }, at: 20_000 },
});

share({ claude: { why: "the usage call was refused", at: 30_000 } });
check("a refusal is nothing to hand on", shared(30_000), null);

writeFileSync(join(home, "usage.json"), "{}\n");
let claudeReads = 0;
let codexReads = 0;
const withoutCodex = await latest(40_000, {
  claude: async () => {
    claudeReads++;
    return { session: { pct: 12 } };
  },
  codex: async () => {
    codexReads++;
    return null;
  },
});
check("an absent Codex credential omits only Codex", withoutCodex, {
  claude: { session: { pct: 12 }, at: 40_000 },
});
check("each missing provider was read once", [claudeReads, codexReads], [1, 1]);

writeFileSync(join(home, "usage.json"), "{}\n");
const oneFailed = await latest(50_000, {
  claude: async () => ({ why: "Claude unavailable" }),
  codex: async () => ({ session: { pct: 34, resetsAt: 9_000_000 } }),
});
check("one provider failure leaves the other provider standing", oneFailed, {
  claude: { why: "Claude unavailable" },
  codex: { session: { pct: 34, resetsAt: 9_000_000 }, at: 50_000 },
});

check(
  "the plain report includes Gemini dollar totals",
  plainSpend({ gemini: { today: 1.5, week: 4.25, month: 12, total: 30.5 } }),
  "Gemini today    $1.50\nGemini week     $4.25\nGemini month    $12.00\nGemini total    $30.50",
);

writeFileSync(join(home, "usage.json"), "{}\n");
const withGemini = await latest(60_000, {
  claude: async () => ({ session: { pct: 10 } }),
  codex: async () => null,
  gemini: async () => ({ today: 0.5, week: 1.5, month: 2.5, total: 3.5 }),
});
check("latest includes Gemini spend when present", withGemini, {
  claude: { session: { pct: 10 }, at: 60_000 },
  gemini: { today: 0.5, week: 1.5, month: 2.5, total: 3.5, at: 60_000 },
});
check("shared hands back cached Gemini spend", shared(60_000 + shareMs), {
  claude: { session: { pct: 10 }, at: 60_000 },
  gemini: { today: 0.5, week: 1.5, month: 2.5, total: 3.5, at: 60_000 },
});

process.exit(fails ? 1 : 0);
