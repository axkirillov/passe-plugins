import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { activity } from "./activity.ts";
import { prepare, serverArgs, writableRoots } from "./codex.ts";
import { history, reporter, type Launch } from "./history.ts";
import { launchTerminal, useTerminal } from "./terminal.ts";
import { RpcError, Server } from "./server.ts";
import { codexEnv } from "./session-provider.ts";
import { Actions } from "./tools.ts";

async function main(o: Launch) {
  Object.assign(process.env, codexEnv());
  const ui = useTerminal(o) && !!process.stdin.isTTY && !!process.stdout.isTTY;
  let terminal: Awaited<ReturnType<typeof launchTerminal>> | undefined;
  const session = history(o);
  const roots = writableRoots(o);
  const report = await reporter(o, session);
  const hold = join(process.env.PASSE_STATE_DIR || process.env.PASSE_PI_STATE_DIR || o.taskHome, `relay-${randomUUID()}.hold`);
  const server = new Server(serverArgs(o.role), { ...process.env, PASSE_PROVIDER_AGENT: o.agentDir, PASSE_PROVIDER_HOLD: hold });
  const editor = o.role === "editor";
  const queue: string[] = [];
  const actions = new Actions(o, server, roots, hold, enqueue);
  const running = new Map<string, number>();
  let sequence = 0;
  function progress(text: string) {
    if (!ui && o.interactive && !editor) process.stdout.write(text + "\n");
  }
  let threadId: string | undefined;
  let turnId: string | undefined;
  let busy = false;
  let opened = false;
  let ended = false;
  let last = "";
  let raw = false;

  function finish(error?: Error) {
    if (ended) return;
    ended = true;
    if (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
    actions.controller.abort();
    terminal?.close();
    server.close();
    if (raw) {
      process.stdin.setRawMode(false);
      process.stdout.write("\x1b[?2004l");
    }
    process.stdin.pause();
    if (opened) report("idle", false, true);
  }

  function state() {
    if (opened && !ended) report(running.size ? "shell" : busy ? "busy" : "idle", actions.jobs.size > 0);
  }

  function input(text: string) {
    return [{ type: "text", text, text_elements: [] }];
  }

  function enqueue(text: string) {
    if (!text.trim() || ended) return;
    if (busy && turnId && o.role === "session") {
      void server.call("turn/steer", { threadId, expectedTurnId: turnId, input: input(text) }).catch(error => {
        if (ended) return;
        if (!(error instanceof RpcError)) return finish(error);
        queue.push(text);
        pump();
      });
      return;
    }
    queue.push(text);
    pump();
  }

  function pump() {
    if (!opened || ended || busy) return;
    const text = queue.shift();
    if (!text) {
      state();
      if (!o.interactive && !actions.jobs.size) finish();
      else progress(actions.jobs.size ? "Waiting for background jobs…" : "Ready for a message.");
      return;
    }
    busy = true;
    progress("Working…");
    last = "";
    if (o.role !== "session") session.message("user", [{ type: "text", text }]);
    state();
    void server.call("turn/start", { threadId, input: input(text), effort: session.effort })
      .catch(finish);
  }

  function interrupt() {
    if (!turnId) return finish();
    void server.call("turn/interrupt", { threadId, turnId }).catch(finish);
  }

  server.onClose = finish;
  server.onRequest = async (method, params) => {
    if (!busy || !threadId || params.threadId !== threadId || params.turnId !== turnId) throw new Error("Wrong Codex turn.");
    return actions.request(method, params);
  };
  server.onEvent = (method, p) => {
    if (ended) return;
    terminal?.event(method, p);
    if (!opened || p?.threadId !== threadId) return;
    if (method === "turn/started") {
      turnId = p.turn.id;
      busy = true;
      state();
      if (o.role === "session") for (const text of queue.splice(0)) enqueue(text);
    }
    if (method === "thread/tokenUsage/updated") {
      const u = p.tokenUsage.last;
      session.message("assistant", [], { usage: { input: Math.max(0, u.inputTokens - u.cachedInputTokens), cacheRead: u.cachedInputTokens,
        cacheWrite: u.cacheWriteInputTokens ?? 0, output: u.outputTokens, reasoning: u.reasoningOutputTokens, totalTokens: u.totalTokens } });
    }
    if (method === "item/started") {
      const label = activity(p.item);
      if (!label) return;
      const { id, type, tool } = p.item;
      running.set(id, ++sequence);
      progress(`${sequence} · ${label}…`);
      session.message("assistant", [{ type: "toolCall", id, name: tool ?? type, arguments: {} }], { stopReason: "toolUse" });
      state();
    }
    if (method === "item/completed") {
      const { id, type, text, status } = p.item;
      if (type === "userMessage" && o.role === "session") {
        const content = p.item.content.map((item: any) => ({ type: "text", text: item.type === "text" ? item.text : `[${item.type}]` }));
        session.message("user", content);
      }
      const number = running.get(id);
      if (running.delete(id)) {
        const outcome = status === "failed" || p.item.success === false || (typeof p.item.exitCode === "number" && p.item.exitCode !== 0) ? "Failed" : status === "declined" ? "Declined" : "Finished";
        progress(`${number} · ${outcome}${busy && !running.size ? " · Working…" : ""}`);
        session.message("toolResult", [{ type: "text", text: status ?? "completed" }], { toolCallId: id });
        state();
      }
      if (type === "agentMessage" && text) {
        last = text;
        session.message("assistant", [{ type: "text", text }], { stopReason: "stop" });
        if (!ui && !editor) process.stdout.write(text + "\n");
      }
    }
    if (method === "turn/completed" && p.turn.id === turnId) {
      busy = false;
      turnId = undefined;
      running.clear();
      if (p.turn.status === "failed") {
        const reason = "Codex turn failed. Check sign-in, model access and quota in Codex.";
        session.message("assistant", [{ type: "text", text: reason }], { stopReason: "error" });
        if (!o.interactive || o.role === "expo") return finish(new Error(reason));
        if (!ui) process.stderr.write(reason + "\n");
      }
      if (editor) process.stdout.write(last + "\n");
      pump();
    }
  };
  process.once("SIGTERM", () => finish());
  process.once("SIGHUP", () => finish());
  process.on("SIGINT", interrupt);
  function ready(id: string) {
    if (ended) return;
    session.start(id);
    threadId = id;
    opened = true;
  }
  try {
    const prepared = await prepare(server, o, session, roots);
    if (ended) return;
    if (ui) {
      terminal = await launchTerminal(server, prepared, session, o.message, id => {
        ready(id);
        if (!o.message) state();
      }, finish);
      if (ended) terminal.close();
      return;
    }
    ready((await prepared.open()).thread.id);
    if (ended) return;
    if (o.interactive) {
      process.stdout.write(`Codex · ${session.slug} · ${session.effort}\n`);
      if (process.stdin.isTTY) {
        raw = true;
        process.stdin.setRawMode(true);
        process.stdout.write("\x1b[?2004h");
      }
      let buffer = "";
      let paste = false;
      let escape = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk: string) => {
        for (const char of chunk) {
          if (char === "\x1b" || escape) {
            escape += char;
            if (escape === "\x1b[200~" || escape === "\x1b[201~") { paste = escape === "\x1b[200~"; escape = ""; }
            else if (!"\x1b[200~".startsWith(escape) && !"\x1b[201~".startsWith(escape)) escape = "";
          } else if (char === "\x03") { buffer = ""; interrupt(); }
          else if (char === "\x04") finish();
          else if (char === "\x7f") buffer = buffer.slice(0, -1);
          else if (!paste && (char === "\r" || char === "\n")) {
            enqueue(buffer);
            buffer = "";
          } else buffer += char;
        }
      });
      process.stdin.on("end", () => finish());
    }
    if (o.message) enqueue(o.message);
    else pump();
  } catch (e) { finish(e as Error); }
}

main(JSON.parse(process.argv[2]!)).catch(error => { process.stderr.write(`Passe Codex: ${error.message}\n`); process.exitCode = 1; });
