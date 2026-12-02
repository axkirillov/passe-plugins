import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, dirname, isAbsolute } from "node:path";

export type CodexWindow = { pct: number; minutes?: number; resetsAt?: number };

export type CodexCredits = { balance?: string; unlimited: boolean };

export type CodexMonthly = {
  pct: number;
  spent: string;
  limit: string;
  resetsAt?: number;
};

export type CodexLimit = {
  name: string;
  primary?: CodexWindow;
  secondary?: CodexWindow;
};

export type CodexSpend = {
  session?: CodexWindow;
  week?: CodexWindow;
  primary?: "session" | "week";
  credits?: CodexCredits;
  monthly?: CodexMonthly;
  resetCredits?: number;
  additional?: CodexLimit[];
  allowed?: boolean;
  why?: string;
  at?: number;
};

export type CodexAuth =
  | { ready: true; access: string; accountId: string }
  | { ready: false; absent: boolean; why: string };

export const endpoint = "https://chatgpt.com/backend-api/wham/usage";
export const staleMs = 15 * 60_000;

const authMs = 20_000;
const callMs = 10_000;

export async function auth(): Promise<CodexAuth> {
  const checked = await pi(["auth", "check", "--provider", "openai-codex", "--json", "--no-refresh"]);
  if (!checked.ok) {
    const state = json(checked.stdout);
    if (field(state, "reason") === "credentials_not_configured") {
      return { ready: false, absent: true, why: "OpenAI Codex is not signed in through pi" };
    }
    return { ready: false, absent: false, why: "pi could not read the OpenAI Codex credential" };
  }

  const state = json(checked.stdout);
  if (field(state, "status") !== "ready" || field(state, "authType") !== "oauth") {
    return { ready: false, absent: true, why: "OpenAI Codex is not signed in through pi" };
  }

  const printed = await pi([
    "auth",
    "print-bearer-token",
    "--provider",
    "openai-codex",
    "--min-expiry",
    "10m",
  ]);
  if (!printed.ok) {
    return { ready: false, absent: false, why: "pi could not refresh the OpenAI Codex credential" };
  }

  const access = printed.stdout.trim();
  const accountId = accountIdOf(access);
  if (!access || !accountId) {
    return { ready: false, absent: false, why: "pi returned an invalid OpenAI Codex credential" };
  }
  return { ready: true, access, accountId };
}

export async function read(): Promise<CodexSpend | null> {
  const credential = await auth();
  if (!credential.ready) return credential.absent ? null : { why: credential.why };
  return call(credential.access, credential.accountId);
}

export async function call(
  access: string,
  accountId: string,
  fetcher: typeof fetch = fetch,
): Promise<CodexSpend> {
  let response: Response;
  try {
    response = await fetcher(endpoint, {
      headers: {
        Authorization: `Bearer ${access}`,
        "ChatGPT-Account-Id": accountId,
        "User-Agent": "passe",
      },
      signal: AbortSignal.timeout(callMs),
    });
  } catch (err) {
    return { why: `the Codex usage call did not go through — ${(err as Error).message}` };
  }
  if (response.status === 429) return { why: "the Codex usage call was refused" };
  if (!response.ok) return { why: `the Codex usage call came back ${response.status}` };
  try {
    return spendOf(await response.json());
  } catch {
    return { why: "the Codex usage call answered with something that is not JSON" };
  }
}

export function spendOf(body: unknown): CodexSpend {
  const rate = field(body, "rate_limit");
  const windows = ordinaryWindows(
    windowOf(field(rate, "primary_window")),
    windowOf(field(rate, "secondary_window")),
  );
  const credits = creditsOf(field(body, "credits"));
  const monthly = monthlyOf(field(field(body, "spend_control"), "individual_limit"));
  const resetCredits = positiveInt(field(field(body, "rate_limit_reset_credits"), "available_count"));
  const additional = array(field(body, "additional_rate_limits")).flatMap((item) => {
    const parsed = limitOf(item);
    return parsed ? [parsed] : [];
  });
  const allowed = bool(field(rate, "allowed"));

  if (!windows.session && !windows.week && !credits && !monthly && resetCredits === null && additional.length === 0) {
    return { why: "the Codex usage call answered with none of the numbers" };
  }

  const spend: CodexSpend = {};
  if (windows.session) spend.session = windows.session;
  if (windows.week) spend.week = windows.week;
  if (windows.primary) spend.primary = windows.primary;
  if (credits) spend.credits = credits;
  if (monthly) spend.monthly = monthly;
  if (resetCredits !== null) spend.resetCredits = resetCredits;
  if (additional.length > 0) spend.additional = additional;
  if (allowed !== null) spend.allowed = allowed;
  return spend;
}

export function merge(had: CodexSpend | null, next: CodexSpend, now: number): CodexSpend {
  if (!next.why) return { ...next, at: now };
  if (!had || !hasValues(had)) return next;

  const kept = unexpired(had, now);
  if (!hasValues(kept)) return next;
  kept.at = had.at ?? now;
  const age = now - kept.at;
  if (age >= staleMs) kept.why = `Codex numbers are ${Math.round(age / 60_000)} minutes old`;
  return kept;
}

export function primaryPct(spend: CodexSpend): number | undefined {
  return spend.primary === "week" ? spend.week?.pct : spend.session?.pct;
}

export function accountIdOf(access: string): string | null {
  try {
    const parts = access.split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as unknown;
    const claim = field(payload, "https://api.openai.com/auth");
    const accountId = field(claim, "chatgpt_account_id");
    return typeof accountId === "string" && accountId.length > 0 ? accountId : null;
  } catch {
    return null;
  }
}

function unexpired(spend: CodexSpend, now: number): CodexSpend {
  const kept: CodexSpend = {};
  if (validAt(spend.session, now)) kept.session = spend.session;
  if (validAt(spend.week, now)) kept.week = spend.week;
  if (spend.primary && kept[spend.primary]) kept.primary = spend.primary;
  if (spend.credits) kept.credits = spend.credits;
  if (spend.monthly && (spend.monthly.resetsAt === undefined || spend.monthly.resetsAt > now)) {
    kept.monthly = spend.monthly;
  }
  if (spend.resetCredits !== undefined) kept.resetCredits = spend.resetCredits;
  const additional = (spend.additional ?? []).flatMap((limit) => {
    const primary = validAt(limit.primary, now) ? limit.primary : undefined;
    const secondary = validAt(limit.secondary, now) ? limit.secondary : undefined;
    return primary || secondary ? [{ name: limit.name, primary, secondary }] : [];
  });
  if (additional.length > 0) kept.additional = additional;
  if (spend.allowed !== undefined) kept.allowed = spend.allowed;
  return kept;
}

function validAt(window: CodexWindow | undefined, now: number): window is CodexWindow {
  return window !== undefined && (window.resetsAt === undefined || window.resetsAt > now);
}

function hasValues(spend: CodexSpend): boolean {
  return Boolean(
    spend.session ||
      spend.week ||
      spend.credits ||
      spend.monthly ||
      spend.resetCredits !== undefined ||
      spend.additional?.length,
  );
}

function ordinaryWindows(
  primary: CodexWindow | null,
  secondary: CodexWindow | null,
): Pick<CodexSpend, "session" | "week" | "primary"> {
  const windows: Pick<CodexSpend, "session" | "week" | "primary"> = {};
  if (primary) {
    const role = roleOf(primary, "session");
    windows[role] = primary;
    windows.primary = role;
  }
  if (secondary) {
    let role = roleOf(secondary, windows.primary === "week" ? "session" : "week");
    if (windows[role]) role = role === "session" ? "week" : "session";
    windows[role] = secondary;
  }
  return windows;
}

function roleOf(window: CodexWindow, fallback: "session" | "week"): "session" | "week" {
  if (window.minutes === 300) return "session";
  if (window.minutes === 10_080) return "week";
  return fallback;
}

function windowOf(value: unknown): CodexWindow | null {
  const pct = num(field(value, "used_percent"));
  if (pct === null) return null;
  const seconds = num(field(value, "limit_window_seconds"));
  const reset = num(field(value, "reset_at"));
  const window: CodexWindow = { pct };
  if (seconds !== null && seconds > 0) window.minutes = Math.ceil(seconds / 60);
  if (reset !== null && reset > 0) window.resetsAt = reset * 1_000;
  return window;
}

function creditsOf(value: unknown): CodexCredits | null {
  const unlimited = field(value, "unlimited") === true;
  const available = field(value, "has_credits") === true;
  if (!unlimited && !available) return null;
  const balance = field(value, "balance");
  return {
    unlimited,
    ...(typeof balance === "string" && balance.trim() ? { balance: balance.trim() } : {}),
  };
}

function monthlyOf(value: unknown): CodexMonthly | null {
  const remaining = num(field(value, "remaining_percent"));
  const spent = amount(field(value, "used"));
  const limit = amount(field(value, "limit"));
  if (remaining === null || spent === null || limit === null) return null;
  const reset = num(field(value, "reset_at"));
  return {
    pct: 100 - Math.max(0, Math.min(100, remaining)),
    spent,
    limit,
    ...(reset !== null && reset > 0 ? { resetsAt: reset * 1_000 } : {}),
  };
}

function limitOf(value: unknown): CodexLimit | null {
  const preferred = field(value, "limit_name");
  const fallback = field(value, "metered_feature");
  const name = typeof preferred === "string" && preferred.trim() ? preferred : fallback;
  if (typeof name !== "string" || !name.trim()) return null;
  const rate = field(value, "rate_limit");
  const primary = windowOf(field(rate, "primary_window"));
  const secondary = windowOf(field(rate, "secondary_window"));
  if (!primary && !secondary) return null;
  return {
    name: name.trim(),
    ...(primary ? { primary } : {}),
    ...(secondary ? { secondary } : {}),
  };
}

export function piBinary(
  named = process.env.PASSE_PI,
  exists: (path: string) => boolean = existsSync,
): string {
  if (named) return named;
  for (const candidate of ["/usr/local/bin/pi", "/opt/homebrew/bin/pi"]) {
    if (exists(candidate)) return candidate;
  }
  return "pi";
}

export function piPath(executable: string, current = process.env.PATH): string {
  const paths = [
    ...(isAbsolute(executable) ? [dirname(executable)] : []),
    "/usr/local/bin",
    "/opt/homebrew/bin",
    ...(current?.split(delimiter) ?? []),
  ];
  return [...new Set(paths.filter(Boolean))].join(delimiter);
}

function pi(args: string[]): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((done) => {
    const executable = piBinary();
    execFile(
      executable,
      args,
      {
        timeout: authMs,
        maxBuffer: 1 << 20,
        env: { ...process.env, PATH: piPath(executable) },
      },
      (err, stdout) => done({ ok: !err, stdout }),
    );
  });
}

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function amount(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const parsed = Number(trimmed);
  return trimmed && Number.isFinite(parsed) && parsed >= 0 ? trimmed : null;
}

function positiveInt(value: unknown): number | null {
  const parsed = num(value);
  return parsed !== null && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}
