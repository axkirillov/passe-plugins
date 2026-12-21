import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Owner = { sessionId: string; taskId?: string; recordId?: string };
export type Link = { number: number; url: string };
type Event = { action: "attach" | "detach"; sessionId: string; url: string; at: string };

export function linkOf(url: string): Link {
  const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)\/?$/i.exec(url);
  if (!match || !Number.isSafeInteger(Number(match[3])) || match.slice(1, 3).some(part => /^\.+$/.test(part))) {
    throw new Error("Provide a full PR URL like https://github.com/owner/repo/pull/7.");
  }
  return { number: Number(match[3]), url: url.replace(/\/$/, "") };
}

function read(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

function ledger(home: string, owner: Owner): string {
  let task = owner.taskId;
  if (!task && owner.recordId && /^[\w-]+$/.test(owner.recordId)) {
    const record = read(join(home, "sessions", owner.recordId, "record.json"));
    if (record) task = JSON.parse(record).task;
  }
  const id = task || owner.sessionId;
  if (!id) throw new Error("Cannot identify the calling session.");
  return join(home, "pr-ledger", (task ? "task-" : "session-") + encodeURIComponent(id) + ".jsonl");
}

export function pullRequests(owner: Owner, home: string): Link[] {
  const links = new Map<string, Link>();
  for (const line of read(ledger(home, owner)).split("\n")) {
    if (!line) continue;
    const event: Event = JSON.parse(line);
    const link = linkOf(event.url);
    const key = link.url.toLowerCase();
    if (event.action === "detach") links.delete(key);
    else if (event.action === "attach") links.set(key, link);
  }
  return [...links.values()].reverse();
}

export function recordLinks(home: string, owner: Owner, action: Event["action"], urls: string[]): void {
  const file = ledger(home, owner);
  const at = new Date().toISOString();
  const events = urls.map(url => JSON.stringify({ action, sessionId: owner.sessionId, url: linkOf(url).url, at } satisfies Event));
  mkdirSync(join(home, "pr-ledger"), { recursive: true, mode: 0o700 });
  appendFileSync(file, events.join("\n") + "\n", { mode: 0o600 });
}
