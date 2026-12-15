import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { settings } from "./session-provider.ts";

const execute = promisify(execFile);
const interval = 5 * 60_000;
type Notice = { id: string; state: "attention"; title: string; detail?: string; gone?: true };
type Passe = { harnessEnabled?(id: string): boolean; post(notice: Notice): void };

async function sync(name: string) {
  const { machineNamed, runArgv } = await import("../machines/machine-provider.ts");
  const machine = machineNamed(name);
  const script = join(import.meta.dirname, "sync-codex.py");
  const source = join(homedir(), ".codex", "config.toml");
  if (![source, script].every(path => machine.shared.some(root => path.startsWith(root + "/")))) {
    throw new Error("Missing shared path");
  }
  const [bin, args] = runArgv(machine, ["python3", "-I", script, source]);
  await execute(bin, args, { timeout: 20_000, maxBuffer: 4096 });
}

export function syncTick(passe: Passe, targets: () => string[], run = sync) {
  let busy = false;
  const reported = new Set<string>();
  return async () => {
    if (busy) return;
    busy = true;
    const failed = new Set<string>();
    try {
      const enabled = passe.harnessEnabled?.("codex") !== false;
      await Promise.all((enabled ? targets() : []).map(async name => {
        try { await run(name); }
        catch { failed.add(name); }
      }));
    } catch { failed.add(""); }
    finally { busy = false; }
    for (const name of reported) {
      if (!failed.has(name)) {
        passe.post({ id: "provider:codex:" + name, state: "attention", title: "", gone: true });
        reported.delete(name);
      }
    }
    for (const name of failed) {
      if (reported.has(name)) continue;
      reported.add(name);
      passe.post({
        id: "provider:codex:" + name, state: "attention",
        title: name ? `Codex settings could not sync to ${name}` : "Cannot read provider settings for Codex sync",
        detail: "Check machine access, shared paths and both config.toml files. Passe will retry in five minutes.",
      });
    }
  };
}

let timer: ReturnType<typeof setInterval> | undefined;
export const activity = {
  onReady(passe: Passe) {
    if (timer) return;
    const tick = syncTick(passe, () => settings().syncTo);
    timer = setInterval(tick, interval).unref();
    void tick();
  },
};
