import { createHash } from "node:crypto";

type Card = {
  id: string; state: "running" | "attention" | "offer" | "success";
  title: string; detail?: string; action?: string; gone?: true;
};
export type Passe = { taskHome: string; post(card: Card): void; settingsProblems?(dir: string): string[] };
export type Job = { labels: string[]; unverified?: string[]; apply(): Promise<void> };
export type Plan = { jobs: Job[]; problems: string[]; retryAt?: number };
type Source = (home: string, passe: Passe) => Promise<Plan>;

const updating = Symbol.for("plugin-update:updating");
const shared = globalThis as { [updating]?: Promise<void> };

export function batch() {
  const sources = new Map<string, Source>();
  let current: { id: string; plan: Plan } | undefined;
  let busy = false;
  let stopped = false;
  let checking: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let recheck: ReturnType<typeof setTimeout> | undefined;
  function extend(name: string, source: Source) {
    sources.set(name, source);
  }

  function check(passe: Passe) {
    return checking ??= refresh(passe).finally(() => { checking = undefined; });
  }

  async function refresh(passe: Passe) {
    if (busy) return;
    busy = true;
    try {
      await shared[updating];
      if (stopped) return;
      const plans = await Promise.all([...sources].map(async ([name, source]) => {
        try { return await source(passe.taskHome, passe); }
        catch { return { jobs: [], problems: [name] }; }
      }));
      if (stopped) return;
      clearTimeout(recheck);
      const retryAt = Math.min(...plans.map(plan => plan.retryAt ?? Infinity));
      recheck = retryAt < Infinity ? setTimeout(() => void check(passe), Math.max(0, retryAt - Date.now() + 1000)).unref() : undefined;
      const jobs = plans.flatMap(plan => plan.jobs);
      const problems = plans.flatMap(plan => plan.problems);
      const labels = jobs.flatMap(job => job.labels);
      const unverified = jobs.flatMap(job => job.unverified ?? []);
      const key = createHash("sha256").update(JSON.stringify([labels, problems, unverified])).digest("hex").slice(0, 16);
      const id = "plugin-update:" + key;
      if (current?.id === id && current.plan.jobs.length === jobs.length) {
        current.plan = { jobs, problems };
        return;
      }
      if (current) passe.post({ id: current.id, state: "offer", title: "", gone: true });
      current = undefined;
      if (!jobs.length && !problems.length) return;
      current = { id, plan: { jobs, problems } };
      const unavailable = problems.length ? ["Could not check " + problems.join(", ")] : [];
      const count = labels.length;
      passe.post({
        id, state: count ? "offer" : "attention",
        title: count ? count + (count === 1 ? " update available" : " updates available") : "Update check failed",
        detail: [...labels, ...unavailable].join("\n"), action: count ? "Update all" : "Retry",
      });
    } finally { busy = false; }
  }

  async function take(id: string, passe: Passe) {
    if (checking) await checking;
    if (!current || current.id !== id || busy || stopped) return;
    const { jobs, problems } = current.plan;
    current = undefined;
    if (!jobs.length) {
      passe.post({ id, state: "attention", title: "", gone: true });
      return check(passe);
    }
    busy = true;
    const { promise, resolve } = Promise.withResolvers<void>();
    shared[updating] = promise;
    const results: string[] = [];
    let failed = false;
    try {
      for (const job of jobs) {
        const label = job.labels.join(", ");
        passe.post({ id, state: "running", title: "Updating " + label, detail: results.join("\n") });
        try {
          await job.apply();
          results.push("Updated " + label);
        } catch (error) {
          failed = true;
          results.push("Check " + label + (error instanceof UpdateError ? ". " + error.message : ". Update failed."));
        }
      }
      if (problems.length) results.push("Could not check " + problems.join(", "));
      if (failed || problems.length) {
        if (!stopped) current = { id, plan: { jobs: [], problems } };
        passe.post({ id, state: "attention", title: "Some updates need attention", detail: results.join("\n"), ...(!stopped && { action: "Recheck" }) });
      } else {
        passe.post({ id, state: "success", title: "Updates complete", detail: results.join("\n") });
      }
    } finally {
      busy = false;
      shared[updating] = undefined;
      resolve();
    }
  }

  return {
    extend, check, take,
    activity: {
      onReady(passe: Passe) {
        if (timer) return;
        stopped = false;
        timer = setInterval(() => void check(passe), 15 * 60_000).unref();
        void check(passe);
      },
      onStop(passe: Passe) {
        stopped = true;
        clearInterval(timer);
        clearTimeout(recheck);
        timer = recheck = undefined;
        if (current) passe.post({ id: current.id, state: "offer", title: "", gone: true });
        current = undefined;
      },
      onAction(id: string, passe: Passe) { void take(id, passe); },
    },
  };
}

export class UpdateError extends Error {}
export const updates = batch();
