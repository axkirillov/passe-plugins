import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serverArgs } from "./codex.ts";
import { Server } from "./server.ts";
import { launchTerminal } from "./terminal.ts";
import { tools } from "./tools.ts";

const prompt = "Start the terminal contract";
const park = "This session is being parked. First bring your log up to date.";
const started = "PASSE_TURN_ACTIVE";
const received = "PASSE_PARK_STEERED";

export async function terminalContract() {
  const home = mkdtempSync(join(tmpdir(), "terminal-contract-"));
  const child = spawn("script", ["-qefc", "stty cols 100 rows 30 && exec node provider/terminal-contract.test.ts --pty", "/dev/null"], {
    env: { HOME: home, CODEX_HOME: home, PATH: process.env.PATH, TERM: "xterm-256color", LANG: "C.UTF-8", PASSE_CODEX_CONTRACT: "1" },
    timeout: 55_000,
  });
  let screen = "";
  let sent = false;
  child.stdin.on("error", () => {});
  child.stdout.on("data", data => {
    const text = data.toString();
    screen = (screen + text).slice(-65536);
    if (text.includes("\x1b[6n")) child.stdin.write("\x1b[1;1R");
    if (text.includes("\x1b[?u")) child.stdin.write("\x1b[?0u");
    if (text.includes("\x1b[c")) child.stdin.write("\x1b[?1;2c");
    if (screen.includes(started) && !sent) {
      sent = true;
      setTimeout(() => child.stdin.write("\x1b[200~" + park + "\x1b[201~\r"), 750);
    }
  });
  child.stderr.resume();
  const [code] = await once(child, "close");
  const phase = sent ? "Codex did not steer the simulated turn" : "Codex did not start the simulated turn";
  const prompts = ["trust", "sign in", "auth", "welcome", "permissions", "update", "continue", "press enter", "failed", "error", "approval"]
    .filter(word => screen.toLowerCase().includes(word));
  const diagnostic = [phase, "PASSE_RPC " + prompts.join("/"), ...(screen.match(/PASSE_RPC [a-zA-Z/]+/g) ?? [])].join("\n");
  assert.equal(code, 0, diagnostic);
  assert.ok(sent && screen.includes(received), diagnostic);
}

async function fixture() {
  const server = new Server(serverArgs("expo"));
  const session = { slug: "gpt-6.3-astra", effort: "high" };
  const turn = { id: randomUUID(), items: [], itemsView: "full", status: "inProgress", error: null, startedAt: Math.floor(Date.now() / 1000) };
  let threadId: string | undefined;
  let active = false;
  let terminal: Awaited<ReturnType<typeof launchTerminal>> | undefined;
  const timer = setTimeout(() => stop(new Error("No park steer received")), 40_000);
  function stop(error?: Error) {
    clearTimeout(timer);
    terminal?.close();
    server.close();
    if (error) {
      process.stderr.write("PASSE_RPC " + error.name + "\n");
      process.exitCode = 1;
      process.stderr.write(error.message + "\n");
    }
  }
  try {
    const initialized = await server.initialize();
    const prepared = { initialized, open: async () => {
      process.stderr.write("PASSE_RPC thread/start\n");
      const root = mkdtempSync(join(tmpdir(), "contract-root-"));
      const opened = await server.call("thread/start", {
        cwd: process.cwd(), model: session.slug, modelProvider: "openai", ephemeral: true, dynamicTools: tools("session"),
        sandbox: "workspace-write", approvalPolicy: "on-request", approvalsReviewer: "auto_review",
        config: { "sandbox_workspace_write.network_access": true, "sandbox_workspace_write.writable_roots": [root] },
      });
      assert.equal(opened.cwd, process.cwd());
      assert.equal(opened.sandbox.type, "workspaceWrite");
      assert.equal(opened.sandbox.networkAccess, true);
      assert.ok(opened.sandbox.writableRoots.includes(root));
      assert.equal(opened.approvalPolicy, "on-request");
      assert.equal(opened.approvalsReviewer, "auto_review");
      return opened;
    } };
    const intercepted = { call: async (method: string, params: any) => {
      process.stderr.write("PASSE_RPC " + method + "\n");
      if (method === "account/read") return { account: { type: "apiKey" }, requiresOpenaiAuth: false };
      if (method === "turn/start") {
        assert.ok(!active && threadId && params.threadId === threadId);
        assert.equal(params.input[0].text, prompt);
        active = true;
        setImmediate(() => {
          terminal!.event("turn/started", { threadId, turn });
          terminal!.event("item/completed", { threadId, turnId: turn.id, completedAtMs: Date.now(),
            item: { type: "userMessage", id: randomUUID(), clientId: params.clientUserMessageId, content: params.input } });
          process.stderr.write(started + "\n");
        });
        return { turn };
      }
      if (method === "turn/steer") {
        assert.ok(active && params.threadId === threadId && params.expectedTurnId === turn.id);
        assert.equal(params.input[0].text, park);
        process.stderr.write(received + "\n");
        setImmediate(() => stop());
        return { turnId: turn.id };
      }
      if (method.startsWith("turn/") || method.startsWith("thread/queue/") && method !== "thread/queue/list") throw new Error(method);
      return server.call(method, params);
    } } as Server;
    server.onEvent = (method, params) => terminal?.event(method, params);
    terminal = await launchTerminal(intercepted, prepared, session, prompt, id => { threadId = id; },
      error => stop(error ?? new Error("Terminal exited before steering")));
  } catch (error) { stop(error as Error); }
}

if (process.env.PASSE_CODEX_CONTRACT && process.argv[2] === "--pty") await fixture();
