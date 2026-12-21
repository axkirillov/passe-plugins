import { closeSync, lstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { name } from "./contract/task.js";
import { documentName } from "./contract/queue.js";
import { relayHome, tasksDir } from "./contract/paths.js";
export function workSlice(
  pause: () => Promise<void>,
  beat?: () => void,
  budgetMs = 8,
  now = () => performance.now(),
): () => Promise<void> | undefined {
  let deadline = -Infinity;
  return () => now() < deadline ? undefined : yieldNow();

  async function yieldNow(): Promise<void> {
    beat?.();
    await pause();
    deadline = now() + budgetMs;
  }
}
export function stamped(name: string): boolean {
  return /^\d{8}-\d{6}-/.test(name);
}

export function opened(id: string): Date {
  const [y, m, d, hh, mm, ss] = [
    id.slice(0, 4),
    id.slice(4, 6),
    id.slice(6, 8),
    id.slice(9, 11),
    id.slice(11, 13),
    id.slice(13, 15),
  ].map(Number) as [number, number, number, number, number, number];
  return new Date(y, m - 1, d, hh, mm, ss);
}



export type Relay = {
  id: string;
  dir: string;
  title?: string;
  document: string;
  task?: string;
  taskPath?: string;
  openedAt: number;
  answeredAt?: number;
  unseen?: boolean;
};

export function relays(beat?: () => void, strict = false): Relay[] {
  const reading = startReading(ledger(strict));
  let read = 0;
  for (const id of ids(strict)) {
    if (read++ % 50 === 0) beat?.();
    reading.add(id);
  }
  return reading.done();
}

export async function relaysSliced(pause: () => Promise<void>, beat?: () => void): Promise<Relay[]> {
  const checkpoint = workSlice(pause, beat);
  await checkpoint();
  const filed = new Map<string, string>();
  for (const { task, entries } of taskLedgers()) {
    for (const entry of entries) if (stamped(entry)) filed.set(entry, task);
    await checkpoint();
  }
  const reading = startReading(filed);
  for (const id of ids()) {
    await checkpoint();
    reading.add(id);
  }
  return reading.done();
}

export function relaysFiledUnder(wanted: (taskPath: string) => boolean): Relay[] {
  const filed = new Map<string, string>();
  let dirs: string[];
  try { dirs = readdirSync(tasksDir()); } catch { return []; }
  for (const dir of dirs) {
    const task = taskIn(dir);
    if (!task || !wanted(task)) continue;
    let entries: string[] = [];
    try { entries = readdirSync(join(tasksDir(), dir)); } catch {}
    for (const entry of entries) if (stamped(entry)) filed.set(entry, task);
  }
  const reading = startReading(filed);
  for (const id of [...filed.keys()].sort().reverse()) {
    if (marks(join(relayHome(), id))) reading.add(id);
  }
  return reading.read();
}

function startReading(filed = ledger()) {
  const out: Relay[] = [];
  const fresh = new Map<string, Front>();
  const freshMetas = new Map<string, Meta>();
  return {
    add(id: string) {
      const dir = join(relayHome(), id);
      const sent = join(dir, "sent.md");
      const wrote = marks(sent);
      const answer = marks(join(dir, "accepted.md"));
      const task = filed.get(id);
      out.push({
        id,
        dir,
        title: wrote ? frontOf(sent, wrote, fresh).title : undefined,
        document: documentName(id),
        task: task ? name(task) : undefined,
        taskPath: task,
        openedAt: opened(id).getTime(),
        answeredAt: answer?.mtimeMs,
        unseen: !answer && neverShown(dir, freshMetas) ? true : undefined,
      });
    },
    read(): Relay[] {
      return out;
    },
    done(): Relay[] {
      fronts = fresh;
      metas = freshMetas;
      return out;
    },
  };
}

function missing(error: unknown): boolean {
  return ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
}

function ids(strict = false): string[] {
  try {
    return readdirSync(relayHome()).filter(stamped).sort().reverse();
  } catch (error) {
    if (strict && !missing(error)) throw error;
    return [];
  }
}

function ledger(strict = false): Map<string, string> {
  const out = new Map<string, string>();
  for (const { task, entries } of taskLedgers(strict)) {
    for (const entry of entries) if (stamped(entry)) out.set(entry, task);
  }
  return out;
}

function* taskLedgers(strict = false): Generator<{ task: string; entries: string[] }> {
  let dirs: string[];
  try {
    dirs = readdirSync(tasksDir());
  } catch (error) {
    if (strict && !missing(error)) throw error;
    return;
  }
  for (const dir of dirs) {
    const task = taskIn(dir, strict);
    let entries: string[] = [];
    if (task) {
      try { entries = readdirSync(join(tasksDir(), dir)); } catch (error) { if (strict && !missing(error)) throw error; }
    }
    yield { task: task ?? "", entries };
  }
}

const taskPaths = new Map<string, string>();

function taskIn(dir: string, strict = false): string | undefined {
  const at = join(tasksDir(), dir);
  const had = taskPaths.get(at);
  if (had) return had;
  let task: string;
  try {
    task = readFileSync(join(at, "task"), "utf8").trim();
  } catch (error) {
    if (strict && !missing(error)) throw error;
    return undefined;
  }
  if (!task) return undefined;
  taskPaths.set(at, task);
  return task;
}

function marks(file: string): { size: number; mtimeMs: number } | null {
  try {
    return statSync(file);
  } catch {
    return null;
  }
}

type Front = { title?: string };

const head = 4 << 10;

let fronts = new Map<string, Front>();

function frontOf(file: string, stat: { size: number; mtimeMs: number }, fresh: Map<string, Front>): Front {
  const key = `${file}:${stat.size}:${stat.mtimeMs}`;
  const had = fronts.get(key);
  if (had) {
    fresh.set(key, had);
    return had;
  }
  const got = readFront(file, stat.size);
  fresh.set(key, got);
  return got;
}

function readFront(file: string, size: number): Front {
  const length = Math.min(size, head);
  let fd: number;
  try {
    fd = openSync(file, "r");
  } catch {
    return {};
  }
  let chunk: string;
  try {
    const buffer = Buffer.allocUnsafe(length);
    const read = readSync(fd, buffer, 0, length, 0);
    chunk = buffer.subarray(0, read).toString("utf8");
  } catch {
    return {};
  } finally {
    try {
      closeSync(fd);
    } catch {}
  }
  return heading(chunk, size > head);
}

function heading(chunk: string, partialLastLine: boolean): Front {
  const lines = chunk.split("\n");
  if (partialLastLine) lines.pop();
  for (const line of lines) {
    const hashed = /^#{1,6}\s+(\S.*?)\s*$/.exec(line);
    if (hashed) return { title: clip(hashed[1]) };
  }
  return {};
}

function clip(text: string): string {
  const one = text.trim().replace(/\s+/g, " ").trim();
  return one.length > 160 ? one.slice(0, 160) + "…" : one;
}

type Meta = { shown?: boolean; cwd?: string; source?: string };

let metas = new Map<string, Meta>();

function neverShown(dir: string, fresh: Map<string, Meta>): boolean {
  const file = join(dir, "meta.json");
  const stat = marks(file);
  if (!stat) return false;
  const key = `${file}:${stat.size}:${stat.mtimeMs}`;
  const had = metas.get(key);
  if (had) {
    fresh.set(key, had);
    return had.shown === false;
  }
  const got = readMeta(file);
  fresh.set(key, got);
  return got.shown === false;
}

function readMeta(file: string): Meta {
  try {
    const meta = JSON.parse(readFileSync(file, "utf8")) as { shown?: unknown; cwd?: unknown; source?: unknown };
    return {
      shown: typeof meta.shown === "boolean" ? meta.shown : undefined,
      cwd: typeof meta.cwd === "string" && meta.cwd ? meta.cwd : undefined,
      source: typeof meta.source === "string" && meta.source ? meta.source : undefined,
    };
  } catch {
    return {};
  }
}

export type Answer = {
  said?: string;
  unchanged?: boolean;
  cwd?: string;
  gone?: boolean;
};

type Reply = { key: string; said?: string; unchanged?: boolean; cwd?: string };

const replies = new Map<string, Reply>();

export function answerOf(id: string): Answer {
  const dir = join(relayHome(), id);
  const [accepted, sent, meta] = ["accepted.md", "sent.md", "meta.json"].map(name => join(dir, name));
  const key = [accepted, sent, meta].map(file => { const stat = marks(file); return stat ? `${stat.size}:${stat.mtimeMs}` : ""; }).join("|");
  let reply = replies.get(id);
  if (reply?.key !== key) {
    const acceptedText = whole(accepted);
    const sentText = whole(sent);
    reply = {
      key,
      said: acceptedText !== undefined && sentText !== undefined ? wrote(acceptedText, sentText) : undefined,
      unchanged: acceptedText !== undefined && acceptedText === sentText ? true : undefined,
      cwd: readMeta(meta).cwd,
    };
    replies.set(id, reply);
  }
  return { said: reply.said, unchanged: reply.unchanged, cwd: reply.cwd, gone: reply.cwd && !there(reply.cwd) ? true : undefined };
}

function whole(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

const fence = /^\s*(?:`{3,}|~{3,})/;
const word = /[\p{L}\p{N}]/u;

function wrote(accepted: string, sent: string): string | undefined {
  const was = new Set(sent.split("\n"));
  for (const line of accepted.split("\n")) {
    if (was.has(line)) continue;
    if (fence.test(line) || !word.test(line)) continue;
    return clip(line);
  }
  return undefined;
}

function there(cwd: string): boolean {
  try {
    return lstatSync(cwd).isDirectory();
  } catch {
    return false;
  }
}

export type Outcome = { kind: "open" } | { kind: "closed" } | { kind: "answered"; dir: string; patch?: string };

export function outcomeOf(id: string): Outcome {
  const dir = join(relayHome(), id);
  let meta: { accepted?: unknown; abandoned?: unknown };
  try { meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")); }
  catch { return { kind: "open" }; }
  if (typeof meta.accepted === "string") {
    const accepted = whole(join(dir, "accepted.md"));
    const unchanged = accepted !== undefined && accepted === whole(join(dir, "sent.md"));
    return { kind: "answered", dir, ...(unchanged ? {} : { patch: whole(join(dir, "diff.patch")) }) };
  }
  if (typeof meta.abandoned === "string") return { kind: "closed" };
  return { kind: "open" };
}
