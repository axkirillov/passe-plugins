import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { merge as mergeCodex, primaryPct, type CodexSpend, type CodexWindow } from "./codex-usage.ts";
import { providerNames, type ProviderName } from "./config.ts";
import type { GeminiSpend } from "./gemini-usage.ts";

export type Limit = { pct: number; resetsAt?: number };

export type Credits = { pct: number; spent: number; limit: number; currency: string };

export type Spend = { session?: Limit; week?: Limit; credits?: Credits; sessionEta?: number; why?: string; at?: number };

export type Usage = { claude?: Spend; codex?: CodexSpend; gemini?: GeminiSpend };

export type UsageReaders = {
  claude: () => Promise<Spend>;
  codex: () => Promise<CodexSpend | null>;
  gemini?: () => Promise<GeminiSpend | null>;
};

export type Sample = { t: number; pct: number };

const etaWindowMs = 15 * 60_000;
const etaMinSpanMs = 5 * 60_000;

export const service = "Claude Code-credentials";
export const endpoint = "https://api.anthropic.com/api/oauth/usage";

export const askMs = 5 * 60_000;
export const askNearMs = 60_000;
export const askMissMs = 5 * 60_000;
export const askMissCapMs = 20 * 60_000;
export const shareMs = 10 * 60_000;

const nearWall = 90;
const limit = 100;
const staleMs = 30 * 60_000;
const readMs = 5_000;
const callMs = 10_000;

export function token(): Promise<string | null> {
  return new Promise((done) => {
    execFile(
      "/usr/bin/security",
      ["find-generic-password", "-s", service, "-w"],
      { timeout: readMs, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err) return done(null);
        done(tokenOf(stdout));
      },
    );
  });
}

export function tokenOf(stored: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return null;
  }
  const oauth = field(parsed, "claudeAiOauth");
  const access = field(oauth, "accessToken");
  return typeof access === "string" && access.length > 0 ? access : null;
}

export async function call(access: string): Promise<Spend> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      headers: {
        Authorization: `Bearer ${access}`,
        "anthropic-beta": "oauth-2025-04-20",
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(callMs),
    });
  } catch (err) {
    return { why: `the usage call did not go through — ${(err as Error).message}` };
  }
  if (response.status === 429) return { why: "the usage call was refused" };
  if (!response.ok) return { why: `the usage call came back ${response.status}` };
  try {
    return spendOf(await response.json());
  } catch {
    return { why: "the usage call answered with something that is not JSON" };
  }
}

export async function read(): Promise<Spend> {
  const access = await token();
  if (!access) return { why: `no access token in the keychain under ${service}` };
  return call(access);
}

export async function latest(
  now: number,
  readers: UsageReaders,
  file: string,
  providers: readonly ProviderName[] = providerNames,
): Promise<Usage> {
  if (!providers.length) return {};
  const standing = shared(file, now) ?? {};
  for (const name of providerNames) if (!providers.includes(name)) delete standing[name];
  const [claudeNext, codexNext, geminiNext] = await Promise.all([
    providers.includes("claude") && !standing.claude ? readers.claude() : null,
    providers.includes("codex") && !standing.codex ? readers.codex() : null,
    providers.includes("gemini") && !standing.gemini ? readers.gemini?.() : null,
  ]);
  const usage: Usage = { ...standing };
  if (claudeNext) usage.claude = merge(null, claudeNext, now);
  if (codexNext) usage.codex = mergeCodex(null, codexNext, now);
  if (geminiNext) usage.gemini = { ...geminiNext, at: now };
  if (hasUsage(usage)) share(file, usage);
  return usage;
}

export function share(file: string, usage: Usage): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(usage) + "\n");
  } catch {}
}

export function shared(file: string, now: number): Usage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
  } catch {
    return null;
  }
  const stored = asUsage(parsed);
  const usage: Usage = {};
  if (fresh(stored.claude, now) && hasClaude(stored.claude)) usage.claude = stored.claude;
  if (fresh(stored.codex, now) && hasCodex(stored.codex)) usage.codex = stored.codex;
  if (fresh(stored.gemini, now) && hasGemini(stored.gemini)) usage.gemini = stored.gemini;
  return usage.claude || usage.codex || usage.gemini ? usage : null;
}

export function nextAsk(spend: Spend | CodexSpend, misses: number): number {
  if (misses > 0) {
    const bare = !hasValues(spend);
    return Math.min((bare ? askNearMs : askMissMs) * 2 ** (misses - 1), bare ? askMs : askMissCapMs);
  }
  const pct = "primary" in spend ? primaryPct(spend) : spend.session?.pct;
  return pct !== undefined && pct >= nearWall && pct < limit ? askNearMs : askMs;
}

export function merge(had: Spend | null, next: Spend, now: number): Spend {
  if (!next.why) return { ...next, at: now };
  if (!had?.session && !had?.week && !had?.credits) return next;
  const age = now - (had.at ?? now);
  const kept: Spend = { at: had.at ?? now };
  if (had.session) kept.session = had.session;
  if (had.week) kept.week = had.week;
  if (had.credits) kept.credits = had.credits;
  if (age >= staleMs) kept.why = `these numbers are ${Math.round(age / 60_000)} minutes old`;
  else if (had.sessionEta !== undefined) kept.sessionEta = had.sessionEta;
  return kept;
}

export function spendOf(body: unknown): Spend {
  const session = limitOf(field(body, "five_hour"));
  const week = limitOf(field(body, "seven_day"));
  const credits = creditsOf(field(body, "extra_usage"));
  if (!session && !week && !credits) return { why: "the usage call answered with none of the numbers" };
  const spend: Spend = {};
  if (session) spend.session = session;
  if (week) spend.week = week;
  if (credits) spend.credits = credits;
  return spend;
}

function creditsOf(extra: unknown): Credits | null {
  if (field(extra, "is_enabled") !== true) return null;
  const spent = num(field(extra, "used_credits"));
  const limit = num(field(extra, "monthly_limit"));
  if (spent === null || limit === null || limit <= 0) return null;
  const places = num(field(extra, "decimal_places"));
  const unit = 10 ** (places !== null && places >= 0 && places <= 6 ? places : 2);
  const currency = field(extra, "currency");
  return {
    pct: pctOf(extra) ?? (spent / limit) * 100,
    spent: spent / unit,
    limit: limit / unit,
    currency: typeof currency === "string" && /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : "USD",
  };
}

function limitOf(bucket: unknown): Limit | null {
  const pct = pctOf(bucket);
  if (pct === null) return null;
  const resetsAt = timestamp(field(bucket, "resets_at"));
  return { pct, ...(resetsAt === null ? {} : { resetsAt }) };
}

function pctOf(bucket: unknown): number | null {
  return num(field(bucket, "utilization"));
}

function timestamp(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}

export function trackSession(history: Sample[], pct: number, now: number): Sample[] {
  return [...history.filter((sample) => now - sample.t <= etaWindowMs), { t: now, pct }];
}

export function sessionEta(history: Sample[]): number | undefined {
  if (history.length < 2) return undefined;
  const span = history[history.length - 1].t - history[0].t;
  if (span < etaMinSpanMs) return undefined;
  const meanT = history.reduce((sum, s) => sum + s.t, 0) / history.length;
  const meanPct = history.reduce((sum, s) => sum + s.pct, 0) / history.length;
  const variance = history.reduce((sum, s) => sum + (s.t - meanT) ** 2, 0);
  if (variance === 0) return undefined;
  const slope = history.reduce((sum, s) => sum + (s.t - meanT) * (s.pct - meanPct), 0) / variance;
  if (slope <= 0) return undefined;
  const intercept = meanPct - slope * meanT;
  return (100 - intercept) / slope;
}

export function plainSpend(usage: Usage): string {
  const lines: string[] = [];
  const claude = usage.claude;
  if (claude?.session) lines.push(`Claude 5h       ${pad(claude.session.pct)}${reset(claude.session.resetsAt)}`);
  if (claude?.week) lines.push(`Claude week     ${pad(claude.week.pct)}${reset(claude.week.resetsAt)}`);
  if (claude?.credits)
    lines.push(`Claude credits  ${pad(claude.credits.pct)}  ${money(claude.credits.spent)} of ${money(claude.credits.limit)} ${claude.credits.currency}`);
  if (claude?.why) lines.push(claude.why);

  const codex = usage.codex;
  if (codex?.session) lines.push(codexLine(codexWindowName(codex.session, "5h"), codex.session));
  if (codex?.week) lines.push(codexLine(codexWindowName(codex.week, "week"), codex.week));
  if (codex?.credits) {
    const value = codex.credits.unlimited ? "unlimited" : codex.credits.balance ? codex.credits.balance : "available";
    lines.push(`Codex credits   ${value}`);
  }
  if (codex?.monthly) lines.push(`Codex monthly   ${pad(codex.monthly.pct)}  ${codex.monthly.spent} of ${codex.monthly.limit} credits${reset(codex.monthly.resetsAt)}`);
  if (codex?.resetCredits) lines.push(`Codex resets    ${codex.resetCredits}`);
  for (const extra of codex?.additional ?? []) {
    if (extra.primary) lines.push(`Codex ${extra.name}  ${pad(extra.primary.pct)}${reset(extra.primary.resetsAt)}`);
    if (extra.secondary) lines.push(`Codex ${extra.name} secondary  ${pad(extra.secondary.pct)}${reset(extra.secondary.resetsAt)}`);
  }
  if (codex?.why) lines.push(codex.why);

  const gemini = usage.gemini;
  if (gemini) {
    lines.push(`Gemini today    $${money(gemini.today)}`);
    lines.push(`Gemini week     $${money(gemini.week)}`);
    lines.push(`Gemini month    $${money(gemini.month)}`);
    lines.push(`Gemini total    $${money(gemini.total)}`);
  }
  return lines.join("\n");
}

function asUsage(value: unknown): Usage {
  if (!value || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  if (record.claude || record.codex || record.gemini) return value as Usage;
  return { claude: value as Spend };
}

function fresh(spend: { at?: number } | undefined, now: number): boolean {
  return typeof spend?.at === "number" && now - spend.at <= shareMs;
}

function hasClaude(spend: Spend | undefined): boolean {
  return Boolean(spend?.session || spend?.week || spend?.credits);
}

function hasCodex(spend: CodexSpend | undefined): boolean {
  return Boolean(
    spend?.session ||
      spend?.week ||
      spend?.credits ||
      spend?.monthly ||
      spend?.resetCredits !== undefined ||
      spend?.additional?.length,
  );
}

function hasGemini(spend: GeminiSpend | undefined): boolean {
  return Boolean(
    spend &&
      typeof spend.today === "number" &&
      typeof spend.week === "number" &&
      typeof spend.month === "number" &&
      typeof spend.total === "number",
  );
}

function hasValues(spend: Spend | CodexSpend): boolean {
  const codex = spend as CodexSpend;
  return Boolean(
    spend.session ||
      spend.week ||
      spend.credits ||
      codex.monthly ||
      codex.resetCredits !== undefined ||
      codex.additional?.length,
  );
}

export function hasUsage(usage: Usage): boolean {
  return hasClaude(usage.claude) || hasCodex(usage.codex) || hasGemini(usage.gemini);
}

function codexLine(name: string, window: CodexWindow): string {
  return `${`Codex ${name}`.padEnd(16)}${pad(window.pct)}${reset(window.resetsAt)}`;
}

function codexWindowName(window: CodexWindow, fallback: string): string {
  if (window.minutes === undefined) return fallback;
  if (window.minutes === 10_080) return "week";
  if (window.minutes % 1_440 === 0) return `${window.minutes / 1_440}d`;
  if (window.minutes % 60 === 0) return `${window.minutes / 60}h`;
  return `${window.minutes}m`;
}

function reset(at: number | undefined): string {
  return at === undefined ? "" : `  resets ${new Date(at).toISOString()}`;
}

function pad(pct: number): string {
  return `${Math.round(pct)}%`.padStart(4);
}

function money(amount: number): string {
  return amount.toFixed(2);
}
