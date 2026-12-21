import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function relayBin(): { path: string } | { why: string } {
  const named = process.env.RELAY_BIN;
  if (named) {
    return runnableFile(named)
      ? { path: named }
      : { why: `\`$RELAY_BIN\` is set to \`${named}\`, which is not an executable file.` };
  }
  const installed = join(homedir(), ".local", "bin", "relay");
  return { path: runnableFile(installed) ? installed : "relay" };
}

function runnableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function relayPath(): string {
  const named = [
    join(homedir(), ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  const inherited = (process.env.PATH || "").split(":").filter(Boolean);
  return [...named, ...inherited.filter((q) => !named.includes(q))].join(":");
}

const readWaitMs = 10_000;
type Served = { url: string; child: ChildProcess } | { why: string };

export function serveRead(named: string, env: NodeJS.ProcessEnv): Promise<Served> {
  const bin = relayBin();
  if ("why" in bin) return Promise.resolve(bin);
  env = { ...env, PATH: relayPath() };

  let child: ChildProcess;
  try {
    child = spawn(bin.path, ["--read", named], {
      cwd: homedir(),
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
  } catch (e) {
    return Promise.resolve({ why: `\`${bin.path} --read ${named}\` would not start: ${e instanceof Error ? e.message : String(e)}` });
  }

  return new Promise<Served>((done) => {
    let out = "";
    let err = "";
    let settled = false;
    const settle = (s: Served) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if ("why" in s) stopRelay(child);
      done(s);
    };
    const timer = setTimeout(
      () => settle({ why: `relay did not serve ${named} within ${readWaitMs / 1000} seconds.` }),
      readWaitMs,
    );
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      const at = out.indexOf("\n");
      if (at >= 0) settle({ url: out.slice(0, at).trim(), child });
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      err += chunk.toString();
    });
    child.once("error", (e) => settle({ why: `\`${bin.path} --read ${named}\` would not start: ${e.message}` }));
    child.once("exit", (code, signal) =>
      settle({ why: lastLine(err) || `relay left ${named} unserved (${signal ?? `exit ${code}`}).` }),
    );
  });
}

function stopRelay(child: ChildProcess) {
  try {
    child.kill("SIGTERM");
  } catch {}
}

function lastLine(text: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines[lines.length - 1] ?? "";
}
