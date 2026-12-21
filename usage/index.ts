import { watchFile, unwatchFile } from "node:fs";
import { providerNames, selectedProviders, settingsFile, type ProviderName } from "./config.ts";
import { join } from "node:path";
import { merge as mergeCodex, read as readCodex } from "./codex-usage.ts";
import { hasGoogleModel, read as readGemini } from "./gemini-usage.ts";
import { sectionsOf } from "./sections.ts";
import { askNearMs, hasUsage, latest, merge, nextAsk, plainSpend, read, sessionEta, share, trackSession, type Sample, type Usage, type UsageReaders } from "./usage.ts";

type Context = { relayHome?: string; taskHome: string; piSessionsDir: string; models(): readonly { agent: string; spec: string }[] };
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
    const values = await latest(Date.now(), readers(ctx), join(ctx.relayHome ?? ctx.taskHome, "usage.json"), selectedProviders());
    return { text: plainSpend(values), hasValues: hasUsage(values) };
  },
  watch(ctx: Context, publish: Publish) {
    const file = join(ctx.relayHome ?? ctx.taskHome, "usage.json");
    let selection: string | undefined;
    let live: ReturnType<typeof watchUsage> | undefined;
    function configure() {
      let names: ProviderName[];
      try { names = selectedProviders(); }
      catch (error) {
        live?.dispose();
        live = undefined;
        selection = undefined;
        publish([{ name: "USAGE", rows: [], why: (error as Error).message }]);
        return;
      }
      if (selection === names.join(",")) return;
      selection = names.join(",");
      live?.dispose();
      publish([]);
      live = watchUsage(readers(ctx), file, publish, names);
    }
    configure();
    watchFile(settingsFile, { persistent: false, interval: 2000 }, configure);
    return {
      modelsChanged: () => live?.modelsChanged?.(),
      dispose() { unwatchFile(settingsFile, configure); live?.dispose(); },
    };
  },
};

type ModelPrice = { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number };

export const prices = {
  prices(settings: unknown): Record<string, ModelPrice> {
    if (settings === undefined) return {};
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("usage/plugin.json must be an object.");
    const given = (settings as { prices?: unknown }).prices;
    if (given === undefined) return {};
    if (!given || typeof given !== "object" || Array.isArray(given)) throw new Error("usage/plugin.json: prices must be an object of models.");
    return given as Record<string, ModelPrice>;
  },
};

export function watchUsage(readers: Required<UsageReaders>, file: string, publish: Publish, providers: readonly ProviderName[] = providerNames) {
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

  if (providers.includes("claude")) poll(async () => {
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

  if (providers.includes("codex")) poll(async () => {
    const next = await readers.codex();
    if (!active) return;
    codexMisses = next?.why ? codexMisses + 1 : 0;
    if (next) values.codex = mergeCodex(values.codex ?? null, next, Date.now());
    else delete values.codex;
    update(!next?.why);
  }, () => nextAsk(values.codex ?? {}, codexMisses));

  const modelsChanged = providers.includes("gemini") ? poll(async () => {
    const next = await readers.gemini();
    if (!active) return;
    if (next) values.gemini = { ...next, at: Date.now() };
    else delete values.gemini;
    update(true);
  }, () => askNearMs) : undefined;

  return { modelsChanged, dispose() {
    active = false;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  } };
}
