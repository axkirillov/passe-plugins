import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";

type Card = {
  id: string; state: "running" | "attention" | "offer" | "success";
  title: string; detail?: string; target?: string; action?: string; gone?: true;
};
export type Passe = { taskHome: string; post(card: Card): void; harnessEnabled?(id: string): boolean };
export type Target = { name: string; prefix: string[]; shared: string[] };
export type Offer = {
  key: string; title: string; detail: string; action: string; progress: string;
  take(): Promise<string>;
};
type Check = (target: Target) => Promise<Offer | undefined>;

const execute = promisify(execFile);
export const mac = { name: "Mac", prefix: [], shared: [] };
export async function guests(): Promise<Target[]> {
  const { machines } = await import("../machines/machine-provider.ts");
  return machines().map(({ name, run, shared }) => ({ name, prefix: run, shared }));
}

export async function run(target: Target, words: string[], timeout = 20_000) {
  const [file, ...args] = [...target.prefix, ...words];
  const result = await execute(file, args, { timeout, cwd: homedir(), encoding: "utf8", maxBuffer: 2 ** 21 });
  return result.stdout.trim();
}

export class Notice extends Error {}

type Watch = (passe: Passe, target: Target, publish: (offer: Offer) => void) => () => void;

export function monitor(name: string, targets: () => Promise<Target[]>, check: Check, minutes: number, watch: Watch) {
  const watchers = new Map<string, () => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const offered = new Map<string, { id: string; offer?: Offer }>();
  const busy = new Set<string>();
  const remove = (passe: Passe, key: string) => {
    const current = offered.get(key);
    if (!current) return;
    offered.delete(key);
    passe.post({ id: current.id, state: "offer", title: "", gone: true });
  };

  function show(passe: Passe, key: string, target: string, offer?: Offer, error?: string) {
    if (stopped) return;
    if (!offer && !error) return remove(passe, key);
    const id = key + ":" + (error ? "error" : offer!.key);
    if (offered.get(key)?.id === id) return;
    remove(passe, key);
    offered.set(key, { id, offer });
    passe.post(error
      ? { id, target, state: "attention", title: name + " check failed", detail: error, action: "Retry" }
      : { id, target, state: "offer", title: offer!.title, detail: offer!.detail, action: offer!.action });
  }

  let stopped = false;
  let refreshing = false;
  async function refresh(passe: Passe) {
    if (refreshing) return;
    refreshing = true;
    try {
      const current = new Set<string>();
      const all = await targets();
      if (stopped) return;
      await Promise.all(all.map(async target => {
        const key = name + ":" + target.name;
        current.add(key);
        watchers.get(key)?.();
        watchers.set(key, watch(passe, target, offer => {
          if (busy.has(key)) return;
          remove(passe, key);
          show(passe, key, target.name, offer);
        }));
        if (busy.has(key)) return;
        const previous = offered.get(key);
        try {
          const offer = await check(target);
          if (previous === offered.get(key)) show(passe, key, target.name, offer);
        } catch (error) {
          if (previous === offered.get(key)) show(passe, key, target.name, undefined, error instanceof Notice ? error.message : "Check connectivity and the tool installation.");
        }
      }));
      for (const [key, stop] of watchers) {
        if (current.has(key)) continue;
        stop();
        watchers.delete(key);
      }
      for (const key of offered.keys()) if (!current.has(key) && !busy.has(key)) remove(passe, key);
    } catch {
      show(passe, name, "Passe", undefined, "Check the machines plugin and its settings.");
    } finally { refreshing = false; }
  }

  async function take(id: string, passe: Passe) {
    const match = [...offered].find(([, item]) => item.id === id);
    if (!match) return;
    const [key, { offer }] = match;
    if (busy.has(key)) return;
    if (!offer) {
      remove(passe, key);
      return refresh(passe);
    }
    const target = key.slice(name.length + 1);
    busy.add(key);
    offered.delete(key);
    passe.post({ id, state: "running", title: offer.progress, target });
    try {
      const title = await offer.take();
      passe.post({ id, state: "success", title, target });
    } catch (error) {
      const detail = error instanceof Notice ? error.message : "The action failed. Check the installation and network, then retry.";
      passe.post({ id, state: "running", title: "", gone: true });
      if (stopped) passe.post({ id: key + ":error", target, state: "attention", title: name + " check failed", detail });
      else show(passe, key, target, undefined, detail);
    } finally { busy.delete(key); }
  }

  return {
    refresh, take,
    onReady(passe: Passe) {
      if (timer) return;
      stopped = false;
      timer = setInterval(() => void refresh(passe), minutes * 60_000).unref();
      void refresh(passe);
    },
    onStop(passe: Passe) {
      stopped = true;
      clearInterval(timer);
      timer = undefined;
      for (const stop of watchers.values()) stop();
      watchers.clear();
      for (const key of offered.keys()) remove(passe, key);
    },
    onAction(id: string, passe: Passe) { void take(id, passe); },
  };
}
