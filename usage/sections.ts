import type { CodexSpend, CodexWindow } from "./codex-usage.ts";
import type { GeminiSpend } from "./gemini-usage.ts";
import type { Spend, Usage } from "./usage.ts";

type Fact = { label: string; value: string };
type Quota = { label: string; pct: number; notes?: string[]; estimate?: string; detail?: Fact };
type Group = { label: string; style: "funding" | "additional"; rows: (Fact | Quota)[] };
type Section = { name: string; why?: string; rows: (Quota | Fact | Group)[]; summary?: { parts: Fact[]; title: string } };

export function sectionsOf(usage: Usage): Section[] {
  const sections: Section[] = [];
  if (usage.claude) sections.push(claudeSection(usage.claude));
  if (usage.codex) sections.push(codexSection(usage.codex));
  if (usage.gemini) sections.push(geminiSection(usage.gemini));
  return sections.filter(s => s.rows.length || s.why || s.summary);
}

function claudeSection(spend: Spend): Section {
  const rows: Section["rows"] = [];
  if (spend.session) {
    const quota = windowRow("5 hours", spend.session, true);
    if (spend.sessionEta !== undefined) quota.estimate = `Estimated full ${time(spend.sessionEta, true)}`;
    rows.push(quota);
  }
  if (spend.week) rows.push(windowRow("Week", spend.week, false));
  if (spend.credits) {
    const { pct, spent, limit, currency } = spend.credits;
    rows.push({ label: "FUNDING", style: "funding", rows: [{ label: "Extra usage", pct, detail: { label: "Spent", value: `${money(spent, currency)} of ${money(limit, currency)}` } }] });
  }
  return { name: "CLAUDE", why: spend.why, rows };
}

function codexSection(spend: CodexSpend): Section {
  const rows: Section["rows"] = [];
  if (spend.session) rows.push(codexWindow(spend.session, "5 hours"));
  if (spend.week) rows.push(codexWindow(spend.week, "Week"));
  const funds: Group["rows"] = [];
  if (spend.credits) funds.push({ label: "Credit balance", value: spend.credits.unlimited ? "unlimited" : spend.credits.balance || "available" });
  if (spend.monthly) {
    const { pct, spent, limit, resetsAt } = spend.monthly;
    const notes = [`${spent} of ${limit} credits`];
    if (resetsAt !== undefined) notes.push(`Resets ${time(resetsAt, false)}`);
    funds.push({ label: "Monthly credits", pct, notes });
  }
  if (spend.resetCredits) funds.push({ label: "Banked resets", value: String(spend.resetCredits) });
  if (funds.length) rows.push({ label: "FUNDING", style: "funding", rows: funds });
  for (const limit of spend.additional ?? []) {
    const windows: Quota[] = [];
    if (limit.primary) windows.push(codexWindow(limit.primary, "Primary"));
    if (limit.secondary) windows.push(codexWindow(limit.secondary, "Secondary"));
    rows.push({ label: limit.name, style: "additional", rows: windows });
  }
  return { name: "CODEX", why: spend.why, rows };
}

function geminiSection(spend: GeminiSpend): Section {
  return { name: "GEMINI", rows: [], summary: {
    parts: [{ label: "today", value: money(spend.today) }, { label: "mo", value: money(spend.month) }],
    title: `Today ${money(spend.today)} · Week ${money(spend.week)} · Month ${money(spend.month)} · Total ${money(spend.total)}`,
  } };
}

function windowRow(label: string, window: CodexWindow, clock: boolean): Quota {
  return { label, pct: window.pct, ...(window.resetsAt !== undefined && { notes: [`Resets ${time(window.resetsAt, clock)}`] }) };
}

function codexWindow(window: CodexWindow, fallback: string): Quota {
  return windowRow(duration(window.minutes, fallback), window, window.minutes !== undefined && window.minutes <= 1440);
}

function duration(minutes: number | undefined, fallback: string): string {
  if (minutes === undefined) return fallback;
  if (minutes === 10_080) return "Week";
  for (const [size, unit] of [[10_080, "week"], [1440, "day"], [60, "hour"], [1, "minute"]] as const) {
    if (minutes % size === 0) return `${minutes / size} ${unit}${minutes === size ? "" : "s"}`;
  }
  return fallback;
}

function time(at: number, clock: boolean): string {
  return new Intl.DateTimeFormat("en-US", { weekday: clock ? undefined : "short", hour: "numeric", minute: "2-digit" }).format(new Date(at));
}

function money(amount: number, currency = "USD"): string {
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(amount); }
  catch { return `${amount.toFixed(2)} ${currency}`; }
}
