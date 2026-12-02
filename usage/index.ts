import { join } from "node:path";
import { merge as mergeCodex, read as readCodex } from "./codex-usage.ts";
import { hasGoogleModel, read as readGemini } from "./gemini-usage.ts";
import { sectionsOf } from "./sections.ts";
import { askNearMs, hasUsage, latest, merge, nextAsk, plainSpend, read, sessionEta, share, trackSession, type Sample, type Usage, type UsageReaders } from "./usage.ts";

type Context = { relayHome: string; taskHome: string; piSessionsDir: string; models(): readonly { agent: string; spec: string }[] };
type Publish = (sections: ReturnType<typeof sectionsOf>) => void;

function readers(ctx: Context): Required<UsageReaders> {
  return {
    claude: read,
    codex: readCodex,
    gemini: () => readGemini(Date.now(), ctx.piSessionsDir, join(ctx.taskHome, "gemini-usage-cache.json"), hasGoogleModel(ctx.models())),
  };
}

export const usage = {
  async read(ctx: Context) {
    const values = await latest(Date.now(), readers(ctx), join(ctx.relayHome, "usage.json"));
    return { text: plainSpend(values), hasValues: hasUsage(values) };
  },
  watch(ctx: Context, publish: Publish) {
    return watchUsage(readers(ctx), join(ctx.relayHome, "usage.json"), publish);
  },
};

export function watchUsage(readers: Required<UsageReaders>, file: string, publish: Publish) {
  const values: Usage = {};
  const timers = new Set<NodeJS.Timeout>();
  let active = true;
  let samples: Sample[] = [];
  let claudeMisses = 0;
  let codexMisses = 0;

  function update(save: boolean) {
    if (save) share(file, values);
    publish(sectionsOf(values));
  }

  function poll(refresh: () => Promise<void>, delay: () => number) {
    let pending = false;
    async function run() {
      if (!active || pending) return;
      pending = true;
      try { await refresh(); }
      catch { process.stderr.write("usage plugin: a refresh failed\n"); }
      finally { pending = false; }
    }
    async function loop() {
      await run();
      if (!active) return;
      const timer = setTimeout(() => { timers.delete(timer); void loop(); }, delay());
      timers.add(timer.unref());
    }
    void loop();
    return run;
  }

  poll(async () => {
    const next = await readers.claude();
    if (!active) return;
    const now = Date.now();
    claudeMisses = next.why ? claudeMisses + 1 : 0;
    if (!next.why && next.session) {
      samples = trackSession(samples, next.session.pct, now);
      next.sessionEta = sessionEta(samples);
    }
    values.claude = merge(values.claude ?? null, next, now);
    update(!next.why);
  }, () => nextAsk(values.claude ?? {}, claudeMisses));

  poll(async () => {
    const next = await readers.codex();
    if (!active) return;
    codexMisses = next?.why ? codexMisses + 1 : 0;
    if (next) values.codex = mergeCodex(values.codex ?? null, next, Date.now());
    else delete values.codex;
    update(!next?.why);
  }, () => nextAsk(values.codex ?? {}, codexMisses));

  const modelsChanged = poll(async () => {
    const next = await readers.gemini();
    if (!active) return;
    if (next) values.gemini = { ...next, at: Date.now() };
    else delete values.gemini;
    update(true);
  }, () => askNearMs);

  return { modelsChanged, dispose() {
    active = false;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  } };
}
