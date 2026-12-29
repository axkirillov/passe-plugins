import { readFileSync, unwatchFile, watchFile } from "node:fs";
import { join } from "node:path";

import { afterFile, dependenciesOf, dependencyName } from "./after.ts";

export type WaitingAsk = { file: string; sessionId: string; at: number; hidden: boolean; data?: unknown };
export type WaitingAsks = { queueing?: boolean; asks: WaitingAsk[] };
export type PanelServeApi = {
  taskHome: string;
  send(message: unknown): void;
  asks?: {
    watch(kind: string, handler: (waiting: WaitingAsks) => void): () => void;
    open(kind: string, file: string): { ok: true } | { ok: false; why: string };
    stopQueue?(kind: string): { ok: true } | { ok: false; why: string };
  };
};
export type QueuedPr = { number: number; url: string };
export type QueuedAfter = { name: string; url: string };
export type QueuedMerge = { file: string; at: number; repo: string; title: string; prs: QueuedPr[]; ticket?: { key: string; url?: string }; after?: QueuedAfter[] };
export type MergeQueue = { queueing?: boolean; merges: QueuedMerge[] };

const ticketKey = /\b[A-Z][A-Z0-9]+-\d+\b/;
const pullUrl = /https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/pull\/(\d+)/g;

function readJson(file: string): any {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; }
}

export function jiraSite(taskHome: string): string | undefined {
  const site = readJson(join(taskHome, "plugins", "jira-inbox", "plugin.json"))?.site || readJson(join(taskHome, "passe.json"))?.jira?.site;
  return typeof site === "string" && site.trim() ? site.trim() : undefined;
}

export function plainTitle(title: string): string {
  const key = ticketKey.exec(title)?.[0];
  const words = (key ? title.replace(new RegExp(`[[(]?${key}[\\])]?:?`), " ") : title)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[a-z]+(\([^)]*\))?!?:\s*/, "")
    .trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : title;
}

export function queuedMerge(ask: WaitingAsk, site?: string, taskHome?: string): QueuedMerge {
  const data = (ask.data ?? {}) as { command?: unknown; prs?: unknown };
  const command = typeof data.command === "string" ? data.command : "";
  const known = Array.isArray(data.prs) ? data.prs.filter(pr => typeof pr?.url === "string") : [];
  const links = [...(known.length ? known.map(pr => pr.url).join(" ") : command).matchAll(pullUrl)];
  const said = known.map(pr => pr.title).filter((title): title is string => typeof title === "string" && !!title);
  const key = ticketKey.exec(said.join(" "))?.[0];
  let after: QueuedAfter[] = [];
  try {
    after = taskHome ? dependenciesOf(taskHome, links.map(([url]) => url)).map(dep => ({ name: dependencyName(dep), url: dep.url })) : [];
  } catch {}
  return {
    file: ask.file,
    at: ask.at,
    repo: links[0]?.[1] ?? "other",
    title: said.map(plainTitle).join(" + ") || command || "Merge request",
    prs: links.map(([url, , number]) => ({ number: Number(number), url })),
    ...(key && { ticket: { key, ...(site && { url: `https://${site}/browse/${key}` }) } }),
    ...(after.length && { after }),
  };
}

export function serveQueue({ taskHome, send, asks }: PanelServeApi) {
  let queue: MergeQueue = { merges: [] };
  let last: WaitingAsks | undefined;
  const show = (waiting: WaitingAsks) => {
    last = waiting;
    const site = jiraSite(taskHome);
    queue = { ...(waiting.queueing && { queueing: waiting.queueing }), merges: waiting.asks.map(ask => queuedMerge(ask, site, taskHome)) };
    send(queue);
  };
  const stop = asks?.watch("merge", show);
  const file = afterFile(taskHome);
  const reread = () => { if (last) show(last); };
  if (asks) watchFile(file, { interval: 2000, persistent: false }, reread);
  return {
    receive(message: unknown) {
      if (message === "stopQueue") return asks?.stopQueue?.("merge") ?? { ok: false, why: "This Passe build cannot turn off the merge queue." };
      const file = (message as { open?: unknown } | null)?.open;
      if (typeof file !== "string") return queue;
      return asks?.open("merge", file) ?? { ok: false, why: "This Passe build cannot open a waiting card." };
    },
    dispose() {
      stop?.();
      unwatchFile(file, reread);
    },
  };
}
