import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { settings } from "./session-provider.ts";

const execute = promisify(execFile);
const minute = 60_000;
const settled = 5 * minute;
const backoff = [minute, 2 * minute, 5 * minute];
const invalidExit = 3;
type Notice = { id: string; state: "attention"; title: string; detail?: string; gone?: true };
type Passe = { harnessEnabled?(id: string): boolean; post(notice: Notice): void };

export class InvalidSettings extends Error {}

function lastLine(text: unknown): string {
  return String(text ?? "").trim().split("\n").at(-1)?.trim() ?? "";
}

async function sync(name: string) {
  const { machineNamed, runArgv } = await import("../machines/machine-provider.ts");
  const machine = machineNamed(name);
  const script = join(import.meta.dirname, "sync-codex.py");
  const source = join(homedir(), ".codex", "config.toml");
  const unshared = [source, script].filter(path => !machine.shared.some(root => path.startsWith(root + "/")));
  if (unshared.length) throw new InvalidSettings(`${unshared.join(" and ")} is not in a folder shared with ${name}`);
  const [bin, args] = runArgv(machine, ["python3", "-I", script, source]);
  try { await execute(bin, args, { timeout: 20_000, maxBuffer: 4096 }); }
  catch (error) {
    const failed = error as { code?: unknown; killed?: boolean; signal?: string | null; stderr?: unknown; message?: string };
    const said = lastLine(failed.stderr);
    if (failed.code === invalidExit) throw new InvalidSettings(said || "the sync script rejected a config.toml");
    if (failed.killed || failed.signal) throw new Error(`${name} did not answer within 20 seconds`);
    throw new Error(said || `${name} could not be reached`);
  }
}

function inMinutes(ms: number): string {
  const minutes = Math.round(ms / minute);
  return minutes === 1 ? "one minute" : minutes === 2 ? "two minutes" : "five minutes";
}

export function syncTick(passe: Passe, targets: () => string[], run = sync, now = Date.now) {
  let busy = false;
  const reported = new Map<string, string>();
  const due = new Map<string, number>();
  const outages = new Map<string, number>();
  let stopped = false;
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    const failed = new Map<string, string>();
    const clear = new Set<string>();
    try {
      const enabled = passe.harnessEnabled?.("codex") !== false;
      const names = enabled ? targets() : [];
      clear.add("");
      for (const name of reported.keys()) if (name && !names.includes(name)) clear.add(name);
      await Promise.all(names.filter(name => (due.get(name) ?? 0) <= now()).map(async name => {
        try {
          await run(name);
          outages.delete(name);
          due.set(name, now() + settled);
          clear.add(name);
        } catch (error) {
          const why = error instanceof Error ? error.message : String(error);
          if (error instanceof InvalidSettings) {
            outages.delete(name);
            due.set(name, now() + settled);
            failed.set(name, `${why}. Check both config.toml files. Passe will try again in five minutes.`);
            return;
          }
          const count = outages.get(name) ?? 0;
          const wait = backoff[Math.min(count, backoff.length - 1)];
          outages.set(name, count + 1);
          due.set(name, now() + wait);
          failed.set(name, `${why}. This looks like a passing outage, not a settings problem. Passe will try again in ${inMinutes(wait)}.`);
        }
      }));
    } catch (error) {
      clear.clear();
      failed.set("", `${error instanceof Error ? error.message : String(error)}. Passe will try again in one minute.`);
    } finally { busy = false; }
    if (stopped) return;
    for (const name of clear) {
      if (!reported.has(name)) continue;
      passe.post({ id: "provider:codex:" + name, state: "attention", title: "", gone: true });
      reported.delete(name);
    }
    for (const [name, detail] of failed) {
      if (reported.get(name) === detail) continue;
      reported.set(name, detail);
      passe.post({
        id: "provider:codex:" + name, state: "attention",
        title: name ? `Codex settings could not sync to ${name}` : "Cannot read provider settings for Codex sync",
        detail,
      });
    }
  };
  const stop = () => {
    stopped = true;
    for (const name of reported.keys()) passe.post({ id: "provider:codex:" + name, state: "attention", title: "", gone: true });
    reported.clear();
  };
  return Object.assign(tick, { stop });
}

let timer: ReturnType<typeof setInterval> | undefined;
let running: ReturnType<typeof syncTick> | undefined;
export const activity = {
  onReady(passe: Passe) {
    if (timer) return;
    running = syncTick(passe, () => settings().syncTo);
    timer = setInterval(running, minute).unref();
    void running();
  },
  onStop() {
    clearInterval(timer);
    timer = undefined;
    running?.stop();
    running = undefined;
  },
};
