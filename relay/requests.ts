import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { relayHome, rehearsing, tasksDir, windowFile } from "./contract/paths.js";
import { line, readLine, documentName } from "./contract/queue.js";
import { marked, flip } from "./contract/priority.js";
import { holdScreen, noteClosed, stillHere } from "./contract/presence.js";
import { taskDir } from "./contract/task.js";
import { relays, relaysSliced, relaysFiledUnder, answerOf, outcomeOf, stamped, opened } from "./history.ts";
import { answersPrompt, unreadAnswers, acceptedAt } from "./answers.ts";
import { serveRead, relayPath, relayBin } from "./reader.ts";

let relayPlugin: string | undefined;

export function relayPluginDir(): string {
  if (relayPlugin) return relayPlugin;
  if (rehearsing()) return "";
  const bin = relayBin();
  if ("why" in bin) return "";
  try {
    const printed = execFileSync(bin.path, ["--plugin-dir"], {
      cwd: tmpdir(),
      env: { ...process.env, PATH: relayPath(), RELAY_NO_OPEN: "1" },
      encoding: "utf8",
      timeout: 5_000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (printed && statSync(printed, { throwIfNoEntry: false })?.isDirectory()) relayPlugin = printed;
  } catch {}
  return relayPlugin ?? "";
}

type Meta = { opened?: number; accepted?: number; abandoned?: number };

type Span = { id: string; opened: number; end: number };

type Window = { start: number; end: number };

function meta(file: string): Meta | null {
  let read: Record<string, unknown>;
  try {
    read = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  return { opened: when(read.opened), accepted: when(read.accepted), abandoned: when(read.abandoned) };
}

function when(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : undefined;
}

function rounds(task: string) {
  try {
    return readdirSync(taskDir(task)).filter(stamped).sort().map(id => ({ id, at: opened(id) }));
  } catch {
    return [];
  }
}

function queue(windows: Window[]): Span[] {
  if (windows.length === 0) return [];
  let names: string[];
  try {
    names = readdirSync(relayHome());
  } catch {
    return [];
  }
  const out: Span[] = [];
  for (const id of names) {
    if (!stamped(id)) continue;
    const named = opened(id).getTime();
    if (!reaches(windows, named, Infinity)) continue;
    const file = join(relayHome(), id, "meta.json");
    let mtimeMs: number;
    try {
      mtimeMs = statSync(file).mtimeMs;
    } catch {
      continue;
    }
    if (!reaches(windows, named, mtimeMs)) continue;
    const read = meta(file);
    const end = read?.accepted ?? read?.abandoned;
    if (read?.opened === undefined || end === undefined) continue;
    out.push({ id, opened: read.opened, end });
  }
  return out;
}

function reaches(windows: Window[], from: number, to: number): boolean {
  return windows.some((window) => window.start <= to && window.end >= from);
}

export function relayedFrom(roundId: string): string | null {
  try {
    const meta = JSON.parse(readFileSync(join(relayHome(), roundId, "meta.json"), "utf8")) as { cwd?: string };
    return typeof meta.cwd === "string" && meta.cwd ? meta.cwd : null;
  } catch {
    return null;
  }
}


export const requests = {
  queue: { list: line, read: readLine, title: documentName, marked, flip },
  presence: { file: windowFile, hold: holdScreen, closed: noteClosed, touch: stillHere,
    owns: (argv: string[]) => argv.some(a => basename(a) === "shell.cjs") },
  history: { list: relays, sliced: relaysSliced, filedUnder: relaysFiledUnder, answer: answerOf,
    outcome: outcomeOf, from: relayedFrom, serve: serveRead, rounds, tasksDir },
  replies: { unread: unreadAnswers, prompt: answersPrompt, acceptedAt },
  timing: {
    queue,
    details(id: string) {
      const dir = join(relayHome(), id);
      return { ...meta(join(dir, "meta.json")), draft: join(dir, "draft.md") };
    },
  },
  session: {
    directories: () => ({ relay: relayPluginDir() }),
    env: (id: string) => ({ RELAY_SESSION: id }),
    usage: () => ({ relayHome: relayHome() }),
  },
};
