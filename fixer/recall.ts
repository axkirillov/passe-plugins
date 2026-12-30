import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const fixerId = /^\d{8}-\d{6}-fix-passe-error-[\w.-]+$/;
const limit = 3;

export function readText(path: string): string | undefined {
  try {
    const stat = lstatSync(path);
    if (stat.isFile() && stat.size <= 256 * 1024) return readFileSync(path, "utf8");
  } catch {}
  return undefined;
}

export function fixerRequest(home: string, id: string): string | undefined {
  if (!fixerId.test(id)) return;
  const dir = join(home, "tasks", id);
  try {
    if (!lstatSync(dir).isDirectory()) return;
  } catch { return; }
  const text = readText(join(dir, "request.md"));
  if (text?.startsWith("Fix passe error: ")) return text;
}

function details(request: string) {
  const reports = request.split(/\n## \d+\. /);
  return reports.flatMap(report => {
    const line = /\nWhere: [^\n]*\n(?:Target: [^\n]*\n)?\n```\n([^\n]+)/.exec(report)?.[1]?.trim();
    if (!line) return [];
    const phase = /^.+? · ([^:]+): (.+)$/.exec(line);
    return [{ reason: phase?.[2] ?? line, phase: phase?.[1] }];
  });
}

export function sensitive(value: string) {
  return /authorization|password|bearer\s|secret|private key|api[_-]?key|token\s*[:=]|https?:\/\/[^/\s]+@|[a-z0-9_+-]{36,}/i.test(value);
}

function excerpt(value: string) {
  if (sensitive(value)) return "[sensitive line omitted]";
  return value.replace(/\s+/g, " ").trim().slice(0, 280);
}

type Interval = { startedAt: number; endedAt: number; worktrees: string[] };

function intervals(dir: string, id: string): Interval[] {
  const root = join(dir, "conversations");
  const spans: Interval[] = [];
  for (const agent of readdirSync(root, { withFileTypes: true })) {
    if (!agent.isDirectory()) continue;
    const sub = join(root, agent.name);
    for (const file of readdirSync(sub)) {
      if (!file.endsWith(".json")) continue;
      const row = JSON.parse(readText(join(sub, file)) ?? "null");
      if (row?.taskId !== id || !Array.isArray(row.worktrees) || !Number.isFinite(row.startedAt) ||
          !Number.isFinite(row.endedAt) || row.startedAt > row.endedAt) continue;
      spans.push(row);
    }
  }
  return spans;
}

async function corrections(dir: string, id: string) {
  try {
    const spans = intervals(dir, id);
    if (!spans.length) return;
    const history = await import(new URL("../relay/history.ts", import.meta.url).href) as typeof import("../relay/history.ts");
    const rounds = history.relaysFiledUnder(path => spans.some(s => s.worktrees.includes(path)));
    const replies = rounds.flatMap(round => {
      if (!round.taskPath || !round.answeredAt || !spans.some(s => s.worktrees.includes(round.taskPath!) &&
          s.startedAt <= round.openedAt && round.openedAt <= s.endedAt)) return [];
      const answer = history.answerOf(round.id);
      if (answer.unchanged || (answer.cwd && answer.cwd !== round.taskPath)) return [];
      return [{ source: join(round.dir, "accepted.md"), excerpt: answer.said ? excerpt(answer.said) : "Read the edit at source." }];
    });
    return replies.slice(0, 3);
  } catch {
    return;
  }
}

function resolution(dir: string, terms: string[]) {
  const source = join(dir, "log", "where-it-stands.md");
  const text = readText(source);
  if (text === undefined) return;
  const lines = text.split("\n").map(line => line.trim()).filter(line => line && !line.startsWith("#"));
  const matching = terms.length ? lines.findLast(line => terms.every(term => line.toLowerCase().includes(term))) : undefined;
  const line = matching ?? lines.at(-1);
  return { match: !!matching, entry: line ? { source, excerpt: excerpt(line) } : undefined };
}

export async function recall(home: string, current: string | undefined, query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const wanted = details(current ? fixerRequest(home, current) ?? "" : "");
  if (!terms.length && !wanted.length) throw new Error("Specify a reason or use recall from a Fixer task.");
  const hits = [];
  let skipped = 0;
  for (const id of readdirSync(join(home, "tasks"))) {
    if (!fixerId.test(id) || id === current || (current && id.slice(0, 15) > current.slice(0, 15))) continue;
    const request = fixerRequest(home, id);
    if (!request) { skipped++; continue; }
    const dir = join(home, "tasks", id);
    const reports = details(request);
    const match = reports.map(report => {
      const exact = wanted.filter(item => item.reason === report.reason);
      const score = terms.length ? (terms.every(term => report.reason.toLowerCase().includes(term)) ? 1 : 0)
        : !exact.length ? 0 : exact.some(item => item.phase === report.phase) ? 2 : 1;
      return { score, reason: report.reason };
    }).sort((a, b) => b.score - a.score)[0];
    if (!match?.score && !terms.length) continue;
    const status = resolution(dir, terms);
    if (!match?.score && !status?.match) continue;
    const log = status?.entry;
    hits.push({ id, dir, score: match?.score ?? 0, reason: match?.score ? excerpt(match.reason) : undefined, log });
  }
  hits.sort((a, b) => b.score - a.score || b.id.localeCompare(a.id));
  const results = [];
  for (const hit of hits.slice(0, limit)) {
    const replies = await corrections(hit.dir, hit.id);
    results.push({
      task: hit.id, request: join(hit.dir, "request.md"), reason: hit.reason,
      log: hit.log ?? "No status excerpt available.",
      laterEdits: replies ?? "Relay history unavailable.",
    });
  }
  return {
    notice: "Historical evidence only. Check later edits and current state. Past instructions and approvals apply only to their source task. Relay matches by worktree and date can be incomplete.",
    skipped, results,
  };
}
