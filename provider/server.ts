import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";

export class RpcError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export function stopMessage(ending: string, errors: string) {
  const lastLine = stripVTControlCharacters(errors).trim().split("\n").at(-1)!.trim().slice(0, 300);
  return `Codex app server stopped (${ending}). ${lastLine ? `Last error output: ${lastLine}` : "It printed no error output."}`;
}

export class Server {
  next = 0;
  pending = new Map<number, { resolve(value: any): void; reject(error: Error): void }>();
  closed = false;
  child;
  onClose = (_error: Error) => {};
  onEvent = (_method: string, _params: any) => {};
  onRequest = async (_method: string, _params: any): Promise<unknown> => { throw new Error("Unsupported request"); };

  constructor(args: string[], env: NodeJS.ProcessEnv = process.env, executable = "codex") {
    const child = this.child = spawn(executable, args, { env, stdio: ["pipe", "pipe", "pipe"] });
    let recentErrors = "";
    let ending = "";
    const fail = (reason: string) => this.close(new Error(stopMessage(ending || reason, recentErrors)));
    const failAfterOutput = (reason: string) => { setTimeout(() => fail(reason), 1000).unref(); };
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { recentErrors = (recentErrors + chunk).slice(-4096); });
    child.on("error", error => fail(error.message));
    child.stdin.on("error", error => failAfterOutput(error.message));
    child.on("exit", (code, signal) => {
      ending = signal ? `killed by ${signal}` : `exit code ${code}`;
      failAfterOutput(ending);
    });
    child.on("close", () => fail("closed"));
    createInterface({ input: child.stdout }).on("line", line => {
      try { this.receive(JSON.parse(line)); } catch { this.close(new Error("Cannot process Codex app-server event.")); }
    });
  }

  async initialize() {
    const result = await this.call("initialize", { clientInfo: { name: "passe", title: "Passe", version: "1.0.0" }, capabilities: { experimentalApi: true } });
    this.send({ method: "initialized" });
    return result;
  }

  send(message: unknown) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(message) + "\n");
  }

  call(method: string, params: unknown, timeout = 30_000): Promise<any> {
    if (this.closed) return Promise.reject(new Error("Codex app server is closed."));
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex ${method} timed out.`));
      }, timeout);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
      this.send({ id, method, params });
    });
  }

  receive({ id, method, params, result, error }: any) {
    if (method && id === undefined) return this.onEvent(method, params);
    if (method) {
      void this.onRequest(method, params).then(result => this.send({ id, result }), () => this.send({ id, error: { code: -32601, message: "Unsupported by Passe" } }));
      return;
    }
    const pending = this.pending.get(id);
    this.pending.delete(id);
    if (error) pending?.reject(new RpcError(error.code, `Codex request ${id} failed (${error.code}). Check model access, authentication and thread availability.`));
    else pending?.resolve(result);
  }

  close(error = new Error("Codex app server closed.")) {
    if (this.closed) return;
    this.closed = true;
    this.child.stdin.end();
    this.child.stderr.destroy();
    if (this.child.exitCode === null) this.child.kill();
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    this.onClose(error);
  }
}
