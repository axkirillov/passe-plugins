import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Ticket = { key: string; url: string };
type Completion = { session: { worktree: string; named?: string; ticket?: Ticket }; task?: string; doneAt: number };
type Entry = { id: string; name: string; link: { label: string; url: string }; task?: string; doneAt: number };

function directory(taskHome: string): string {
  return join(taskHome, "done");
}

function record({ session, task, doneAt }: Completion, taskHome: string): void {
  if (!session.ticket) return;
  const at = new Date(doneAt);
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  const dir = directory(taskHome);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${stamp}-${randomUUID().slice(0, 8)}.json`);
  const temp = `${file}.${randomUUID()}.tmp`;
  const entry = { name: session.named ?? session.worktree, ticket: session.ticket, task, doneAt };
  try {
    writeFileSync(temp, JSON.stringify(entry, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  } finally { rmSync(temp, { force: true }); }
}

function list(taskHome: string): Entry[] {
  const dir = directory(taskHome);
  if (!existsSync(dir)) return [];
  const items: Entry[] = [];
  for (const file of readdirSync(dir)) {
    if (!/^\d{8}-\d{6}-[0-9a-f]{8}\.json$/.test(file)) continue;
    try {
      const entry = JSON.parse(readFileSync(join(dir, file), "utf8"));
      if (typeof entry?.name !== "string" || !Number.isFinite(entry.doneAt)) continue;
      if (typeof entry.ticket?.key !== "string" || typeof entry.ticket.url !== "string") continue;
      items.push({ id: file.slice(0, -5), name: entry.name, link: { label: entry.ticket.key, url: entry.ticket.url }, ...(typeof entry.task === "string" && { task: entry.task }), doneAt: entry.doneAt });
    } catch { continue; }
  }
  return items.sort((a, b) => b.doneAt - a.doneAt || b.id.localeCompare(a.id));
}

export const doneHistory = { directory, list, record };
