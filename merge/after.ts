import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { linkOf, type Link } from "./ledger.ts";

export type Dependency = Link & { repo: string };
type Event = { action: "add" | "remove"; url: string; after: string; at: string };

export const afterFile = (home: string) => join(home, "pr-ledger", "after.jsonl");

const keyOf = (url: string) => linkOf(url).url.toLowerCase();

export function dependencyOf(url: string): Dependency {
  const link = linkOf(url);
  return { ...link, repo: link.url.split("/")[4]! };
}

function read(home: string): string {
  try {
    return readFileSync(afterFile(home), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

export function dependencies(home: string): Map<string, Map<string, Dependency>> {
  const graph = new Map<string, Map<string, Dependency>>();
  for (const line of read(home).split("\n")) {
    if (!line) continue;
    const event: Event = JSON.parse(line);
    const key = keyOf(event.url);
    const after = dependencyOf(event.after);
    const edges = graph.get(key) ?? new Map<string, Dependency>();
    if (event.action === "remove") edges.delete(after.url.toLowerCase());
    else edges.set(after.url.toLowerCase(), after);
    graph.set(key, edges);
  }
  return graph;
}

export function dependenciesOf(home: string, urls: string[]): Dependency[] {
  const graph = dependencies(home);
  const own = new Set(urls.map(keyOf));
  const found = new Map<string, Dependency>();
  for (const key of own) {
    for (const [depKey, dep] of graph.get(key) ?? []) {
      if (!own.has(depKey)) found.set(depKey, dep);
    }
  }
  return [...found.values()];
}

function reaches(graph: Map<string, Map<string, Dependency>>, from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const key = stack.pop()!;
    if (key === to) return true;
    if (seen.has(key)) continue;
    seen.add(key);
    stack.push(...(graph.get(key)?.keys() ?? []));
  }
  return false;
}

export function recordAfter(home: string, action: Event["action"], url: string, afters: string[]): void {
  const pr = linkOf(url);
  const key = pr.url.toLowerCase();
  const graph = dependencies(home);
  const links = afters.map(linkOf);
  for (const after of links) {
    const afterKey = after.url.toLowerCase();
    if (afterKey === key) throw new Error(`${pr.url} cannot wait for itself.`);
    if (action === "add" && reaches(graph, afterKey, key)) {
      throw new Error(`${after.url} already waits for ${pr.url}, so ${pr.url} cannot wait for it.`);
    }
    const edges = graph.get(key) ?? new Map<string, Dependency>();
    if (action === "add") edges.set(afterKey, dependencyOf(after.url));
    graph.set(key, edges);
  }
  const at = new Date().toISOString();
  const events = links.map(after => JSON.stringify({ action, url: pr.url, after: after.url, at } satisfies Event));
  mkdirSync(join(home, "pr-ledger"), { recursive: true, mode: 0o700 });
  appendFileSync(afterFile(home), events.join("\n") + "\n", { mode: 0o600 });
}

export const dependencyName = (dep: Dependency) => `${dep.repo} #${dep.number}`;

const stateWords: Record<string, string> = { OPEN: "open", CLOSED: "closed without merging" };

export async function waitingFor(
  deps: Dependency[],
  stateOf: (url: string) => Promise<string>,
): Promise<string | undefined> {
  const states = await Promise.all(deps.map(async dep => {
    try {
      return await stateOf(dep.url);
    } catch (e) {
      return { unreadable: e instanceof Error ? e.message : String(e) };
    }
  }));
  const waiting = deps
    .map((dep, i) => ({ dep, state: states[i]! }))
    .filter(({ state }) => state !== "MERGED")
    .map(({ dep, state }) => `${dependencyName(dep)} (${typeof state === "string" ? stateWords[state] ?? state.toLowerCase() : `unreadable: ${state.unreadable}`})`);
  return waiting.length ? `Waits for ${waiting.join(", ")} to merge first.` : undefined;
}
