import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

type Api = { taskHome: string };
type Caller = { recordId?: string; cwd: string; machine?: string };
type Machine = "local" | "passe-linux";
type Request = { session: string; args: string[] } | { finished: string };

const worker = fileURLToPath(new URL("./resources.py", import.meta.url));
const machines: Machine[] = ["local", "passe-linux"];
const valid = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}$/;
const active = new Set<string>();

function invoke(machine: Machine, request: Request): Promise<string> {
  const guest = machine === "passe-linux";
  const args = [...(guest ? ["-m", machine, "/usr/bin/python3"] : []), "-I", "-B", worker];
  return new Promise((resolve, reject) => {
    const child = execFile(guest ? "/opt/homebrew/bin/orb" : "/usr/bin/python3", args,
      { timeout: "finished" in request ? 900000 : 120000, maxBuffer: 65536 },
      (error, stdout) => error ? reject(new Error("Resource worker unavailable")) : resolve(stdout.trim()));
    child.stdin!.on("error", () => {});
    child.stdin!.end(JSON.stringify(request));
  });
}

export const cli = {
  name: "cleanup",
  summary: "Register disposable resources for this task",
  async run(args: string[], api: Api & { caller(): Caller }) {
    const { recordId, machine = "local" } = api.caller();
    if (!recordId || !valid.test(recordId) || !machines.includes(machine as Machine)) throw new Error("Missing session or unsupported machine");
    const result = JSON.parse(await invoke(machine as Machine, { session: recordId, args }));
    if (result.error) throw new Error(result.error);
    console.log(result.value);
    return 0;
  }
};

export function queue(home: string, task: string, now = Date.now()) {
  if (!valid.test(task)) return;
  const dir = join(home, "cleanup", task);
  for (const machine of machines) {
    if (!existsSync(join(dir, machine + ".json"))) continue;
    const pending = join(home, "cleanup", "pending");
    mkdirSync(pending, { recursive: true, mode: 0o700 });
    const file = join(pending, task + "." + machine);
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, JSON.stringify({ task, machine, now }), { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
  }
}

export async function drain(home: string, run = invoke) {
  const pending = join(home, "cleanup", "pending");
  if (!existsSync(pending)) return;
  for (const file of readdirSync(pending)) {
    const task = file.slice(0, file.lastIndexOf("."));
    const machine = file.slice(file.lastIndexOf(".") + 1) as Machine;
    const path = join(pending, file);
    if (!valid.test(task) || !machines.includes(machine) || active.has(path)) continue;
    active.add(path);
    try { await run(machine, { finished: task }); }
    catch { continue; }
    finally { active.delete(path); }
  }
}

let timer: ReturnType<typeof setInterval> | undefined;
function resume(home: string) {
  void drain(home).catch(() => {});
  timer ??= setInterval(() => { void drain(home).catch(() => {}); }, 300000);
  timer.unref();
}

export const activity = {
  onReady(api: Api) { resume(api.taskHome); },
  onStop() {
    clearInterval(timer);
    timer = undefined;
  },
  onTaskDone({ task }: { task: string }, api: Api) {
    queue(api.taskHome, task);
    resume(api.taskHome);
  }
};
