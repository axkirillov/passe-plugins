import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export type ActivityUpdate = {
  id: string;
  title: string;
  state: "running" | "success" | "attention" | "offer" | "standing" | "tracked";
  icon?: string;
  target?: string;
  detail?: string;
  action?: string;
  pane?: string;
  error?: string;
  gone?: true;
};

export type ErrorReport = { title: string; detail: string; where: string; target?: string; error?: string; item?: string };
export type HandledErrors = {
  reports: ErrorReport[];
  task: string;
  worktree: string;
  dir: string;
  pane: string;
};
export type PluginActivityApi = {
  taskHome: string;
  linksErrors?: true;
  post(update: ActivityUpdate): void;
};

export type FixedError = { error: string; title: string };
export type LedgerEntry = { task: string; name: string; pane?: string; errors: FixedError[]; cameBack: number };

const idPrefix = "error-ledger:";

function atomic(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, text, { flag: "wx", mode: 0o600 });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function ledgerFile(taskHome: string): string {
  return join(taskHome, "error-ledger.json");
}

function entryShaped(value: unknown): value is LedgerEntry {
  if (!value || typeof value !== "object") return false;
  const { task, name, pane, errors, cameBack } = value as Record<string, unknown>;
  return typeof task === "string" && typeof name === "string" && (pane === undefined || typeof pane === "string") &&
    typeof cameBack === "number" && Array.isArray(errors) &&
    errors.every((one) => one && typeof one.error === "string" && typeof one.title === "string");
}

export function readLedger(file: string): LedgerEntry[] {
  if (!existsSync(file)) return [];
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(value) ? value.filter(entryShaped) : [];
  } catch {
    return [];
  }
}

function writeLedger(entries: LedgerEntry[], file: string): void {
  atomic(file, JSON.stringify(entries, null, 2) + "\n");
}

export function enter(entry: Omit<LedgerEntry, "cameBack">, file: string): LedgerEntry {
  const entered = { ...entry, cameBack: 0 };
  writeLedger([...readLedger(file).filter((one) => one.task !== entry.task), entered], file);
  return entered;
}

export function cameBack(error: string, file: string): LedgerEntry | undefined {
  const entries = readLedger(file);
  const entry = entries.find((one) => one.errors.some((fixed) => fixed.error === error));
  if (!entry) return undefined;
  entry.cameBack += 1;
  writeLedger(entries, file);
  return entry;
}

export function settle(task: string, file: string): boolean {
  const entries = readLedger(file);
  const kept = entries.filter((one) => one.task !== task);
  if (kept.length === entries.length) return false;
  writeLedger(kept, file);
  return true;
}

export function itemId(task: string): string {
  return `${idPrefix}${task}`;
}

export function taskFromItemId(id: string): string | undefined {
  return id.startsWith(idPrefix) ? id.slice(idPrefix.length) || undefined : undefined;
}

function oneLine(text: string): string {
  const first = text.trim().split("\n")[0] ?? "";
  return first.length > 80 ? `${first.slice(0, 79)}…` : first;
}

export function ledgerItem(entry: LedgerEntry): ActivityUpdate {
  const came = entry.cameBack ? [`came back ${entry.cameBack}×`] : [];
  const detail = [...(entry.errors.length > 1 ? entry.errors.map((one) => oneLine(one.title)) : []), ...came].join("\n");
  return {
    id: itemId(entry.task),
    state: "tracked",
    icon: "↻",
    title: entry.errors.length === 1 ? oneLine(entry.errors[0].title) : `${entry.errors.length} failures`,
    target: `being handled in ${entry.name}`,
    ...(detail ? { detail } : {}),
    ...(entry.pane ? { pane: entry.pane } : {}),
    action: "dismiss",
  };
}

export const activity = {
  onReady(passe: PluginActivityApi): void {
    if (passe.linksErrors) return;
    for (const entry of readLedger(ledgerFile(passe.taskHome))) passe.post(ledgerItem(entry));
  },

  onStop(): void {},

  onPost(update: ActivityUpdate, passe: PluginActivityApi): ActivityUpdate | null | undefined {
    if (passe.linksErrors || update.state !== "attention" || !update.error || update.gone) return undefined;
    const matched = cameBack(update.error, ledgerFile(passe.taskHome));
    if (!matched) return undefined;
    passe.post({ id: update.id, state: "attention", title: "", gone: true });
    passe.post(ledgerItem(matched));
    return null;
  },

  onAction(id: string, passe: PluginActivityApi): void {
    const task = taskFromItemId(id);
    if (!task) return;
    settle(task, ledgerFile(passe.taskHome));
    passe.post({ id, state: "tracked", title: "", gone: true });
  },

  onErrorHandled(event: HandledErrors, passe: PluginActivityApi): void {
    if (passe.linksErrors) return;
    const errors = event.reports
      .filter((report): report is ErrorReport & { error: string } => typeof report.error === "string" && report.error.length > 0)
      .map((report) => ({ error: report.error, title: report.title }));
    if (!errors.length) return;
    const entry = enter({
      task: event.task,
      name: basename(event.worktree),
      ...(event.pane ? { pane: event.pane } : {}),
      errors,
    }, ledgerFile(passe.taskHome));
    passe.post(ledgerItem(entry));
  },

  onTaskDone(event: { task: string }, passe: PluginActivityApi): void {
    if (settle(event.task, ledgerFile(passe.taskHome))) {
      passe.post({ id: itemId(event.task), state: "tracked", title: "", gone: true });
    }
  },
};
