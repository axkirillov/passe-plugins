import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "passe-codex-usage-"));
const fakePi = join(home, "pi");
const payload = Buffer.from(
  JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "account-test" } }),
).toString("base64url");
const access = `header.${payload}.signature`;
writeFileSync(
  fakePi,
  [
    "#!/bin/sh",
    "if [ \"$2\" = \"check\" ]; then",
    "  if [ \"$FAKE_PI_AUTH\" = \"absent\" ]; then",
    "    printf '%s\\n' '{\"status\":\"not_ready\",\"provider\":\"openai-codex\",\"reason\":\"credentials_not_configured\"}'",
    "    exit 1",
    "  fi",
    "  printf '%s\\n' '{\"status\":\"ready\",\"provider\":\"openai-codex\",\"authType\":\"oauth\"}'",
    "  exit 0",
    "fi",
    "if [ \"$FAKE_PI_AUTH\" = \"broken\" ]; then exit 1; fi",
    `printf '%s\\n' '${access}'`,
    "",
  ].join("\n"),
);
chmodSync(fakePi, 0o700);
process.env.PASSE_PI = fakePi;

const { accountIdOf, auth, call, merge, piBinary, piPath, primaryPct, spendOf, staleMs } = await import("./codex-usage.ts");

let fails = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) return console.log(`ok   ${name}`);
  fails++;
  console.log(`FAIL ${name}\n     got  ${g}\n     want ${w}`);
}

const live = {
  plan_type: "team",
  rate_limit: {
    allowed: true,
    primary_window: {
      used_percent: 23,
      limit_window_seconds: 18_000,
      reset_after_seconds: 17_699,
      reset_at: 2_000,
    },
    secondary_window: {
      used_percent: 9,
      limit_window_seconds: 604_800,
      reset_after_seconds: 586_488,
      reset_at: 9_000,
    },
  },
  credits: { has_credits: false, unlimited: false, balance: null },
  spend_control: { reached: false, individual_limit: null },
  rate_limit_reset_credits: { available_count: 0 },
};

check("the live response becomes its two provider windows", spendOf(live), {
  session: { pct: 23, minutes: 300, resetsAt: 2_000_000 },
  week: { pct: 9, minutes: 10_080, resetsAt: 9_000_000 },
  primary: "session",
  allowed: true,
});

const weeklyPrimary = spendOf({
  rate_limit: { primary_window: { used_percent: 5, limit_window_seconds: 604_800, reset_at: 9_000 } },
});
check("a provider primary that is weekly is not labelled five-hour", weeklyPrimary, {
  week: { pct: 5, minutes: 10_080, resetsAt: 9_000_000 },
  primary: "week",
});
check("polling and holds still follow that provider primary", primaryPct(weeklyPrimary), 5);

check(
  "purchased credit balance and banked resets stay distinct",
  spendOf({
    rate_limit: {},
    credits: { has_credits: true, unlimited: false, balance: " 25.4 " },
    rate_limit_reset_credits: { available_count: 2 },
  }),
  { credits: { unlimited: false, balance: "25.4" }, resetCredits: 2 },
);

check(
  "unlimited purchased credits do not require a balance",
  spendOf({ credits: { has_credits: true, unlimited: true, balance: null } }).credits,
  { unlimited: true },
);

check(
  "workspace spend control becomes a consumed monthly window",
  spendOf({
    spend_control: {
      individual_limit: { limit: "1000", used: "125", remaining_percent: 87.5, reset_at: 3_000 },
    },
  }).monthly,
  { pct: 12.5, spent: "125", limit: "1000", resetsAt: 3_000_000 },
);

check(
  "additional provider-named limits are preserved",
  spendOf({
    additional_rate_limits: [
      {
        metered_feature: "codex_sonic",
        limit_name: "GPT-5.6 Sonic",
        rate_limit: {
          primary_window: { used_percent: 41, limit_window_seconds: 3_600, reset_at: 4_000 },
        },
      },
    ],
  }).additional,
  [{ name: "GPT-5.6 Sonic", primary: { pct: 41, minutes: 60, resetsAt: 4_000_000 } }],
);
check(
  "an empty display name falls back to the provider feature name",
  spendOf({
    additional_rate_limits: [
      {
        metered_feature: "codex_sonic",
        limit_name: "",
        rate_limit: { primary_window: { used_percent: 3 } },
      },
    ],
  }).additional?.[0]?.name,
  "codex_sonic",
);

check("zero banked resets are omitted", spendOf({ rate_limit_reset_credits: { available_count: 0 } }).resetCredits, undefined);
check("an empty answer says it has no numbers", spendOf({}).why, "the Codex usage call answered with none of the numbers");
check("strings are not accepted as percentages", spendOf({ rate_limit: { primary_window: { used_percent: "23" } } }).why, "the Codex usage call answered with none of the numbers");

check("the account id comes only from the bearer claim", accountIdOf(access), "account-test");
check("an arbitrary token has no account id", accountIdOf("not-a-token"), null);
check("an explicit pi binary wins", piBinary("/named/pi", () => false), "/named/pi");
check(
  "a GUI path can still find the standard pi install",
  piBinary("", (path) => path === "/usr/local/bin/pi"),
  "/usr/local/bin/pi",
);
check("an unknown install falls back to PATH", piBinary("", () => false), "pi");
check(
  "the GUI child can resolve pi's node shebang",
  piPath("/usr/local/bin/pi", "/usr/bin:/bin"),
  "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
);
check(
  "runtime paths are not duplicated",
  piPath("/usr/local/bin/pi", "/usr/local/bin:/usr/bin"),
  "/usr/local/bin:/opt/homebrew/bin:/usr/bin",
);

process.env.FAKE_PI_AUTH = "";
const ready = await auth();
check("pi owns credential discovery and refresh", ready.ready, true);
if (ready.ready) check("the account id is derived without another credential store", ready.accountId, "account-test");

process.env.FAKE_PI_AUTH = "absent";
const absent = await auth();
check("an account not configured in pi is an absence", absent.ready ? null : absent.absent, true);

process.env.FAKE_PI_AUTH = "broken";
const broken = await auth();
check("a refresh failure is not mistaken for an absent account", broken.ready ? null : broken.absent, false);

process.env.FAKE_PI_AUTH = "";
let sentHeaders: Headers | undefined;
const called = await call(access, "account-test", async (_url, init) => {
  sentHeaders = new Headers(init?.headers);
  return new Response(JSON.stringify(live), { status: 200, headers: { "content-type": "application/json" } });
});
check("the provider response is what the call returns", called.session?.pct, 23);
check("the bearer is sent in the authorization header", sentHeaders?.get("authorization"), `Bearer ${access}`);
check("the account selects the ChatGPT workspace", sentHeaders?.get("chatgpt-account-id"), "account-test");
check(
  "a provider refusal has a bounded message",
  (await call(access, "account-test", async () => new Response("", { status: 429 }))).why,
  "the Codex usage call was refused",
);
check(
  "another provider failure reports only its status",
  (await call(access, "account-test", async () => new Response("", { status: 503 }))).why,
  "the Codex usage call came back 503",
);
check(
  "a non-JSON provider answer is not parsed as usage",
  (await call(access, "account-test", async () => new Response("not json", { status: 200 }))).why,
  "the Codex usage call answered with something that is not JSON",
);
check(
  "a network failure stays inside Codex",
  (await call(access, "account-test", async () => { throw new Error("offline"); })).why,
  "the Codex usage call did not go through — offline",
);

const good = { ...spendOf(live), at: 1_000 };
check("a good answer is stamped", merge(null, spendOf(live), 5_000).at, 5_000);
check("a short failure leaves standing values unlabelled", merge(good, { why: "miss" }, 1_000 + staleMs - 1).why, undefined);
check(
  "a stale Codex answer names its provider and age",
  merge(good, { why: "miss" }, 1_000 + staleMs).why,
  "Codex numbers are 15 minutes old",
);
check(
  "a window is dropped once its provider reset has passed",
  merge(good, { why: "miss" }, 2_000_000).session,
  undefined,
);
check(
  "a longer window remains until its own reset",
  merge(good, { why: "miss" }, 2_000_000).week?.pct,
  9,
);
check(
  "nothing stale survives all of its reset windows",
  merge({ session: good.session, week: good.week, at: 1_000 }, { why: "miss" }, 9_000_000).why,
  "miss",
);

process.exit(fails ? 1 : 0);
