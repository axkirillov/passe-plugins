import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { prepare } from "./codex.ts";
import type { Launch, history } from "./history.ts";
import { RpcError, type Server } from "./server.ts";
import { terminalSocket } from "./terminal-socket.ts";

type Session = Pick<ReturnType<typeof history>, "previous" | "slug" | "effort">;
type Prepared = Awaited<ReturnType<typeof prepare>>;

export function useTerminal(o: Launch, record = process.env.PASSE_SESSION_DIR) {
  if (o.role !== "session" || !o.interactive) return false;
  const setting = o.selection.terminal;
  if (!Array.isArray(setting)) return setting === true;
  return !!record && setting.includes(JSON.parse(readFileSync(join(record, "record.json"), "utf8")).task);
}

const catalog = new Set([
  "account/read", "account/rateLimits/read", "account/usage/read", "account/workspaceMessages/read",
  "config/read", "configRequirements/read", "model/list", "modelProvider/list", "modelProvider/capabilities/read",
  "environment/info", "environment/status", "permissionProfile/list", "experimentalFeature/list", "collaborationMode/list",
  "skills/list", "hooks/list", "plugin/list", "plugin/installed", "app/list", "app/installed", "mcpServerStatus/list",
  "fuzzyFileSearch", "fuzzyFileSearch/sessionStart", "fuzzyFileSearch/sessionUpdate", "fuzzyFileSearch/sessionStop",
  "remoteControl/status/read", "server/diagnostics", "externalAgentConfig/detect",
]);
const threadMethods = new Set([
  "thread/read", "thread/turns/list", "thread/items/list", "thread/items/read", "thread/goal/get", "thread/readState/update",
  "thread/name/set", "thread/compact/start", "thread/backgroundTerminals/list", "thread/backgroundTerminals/clean",
  "thread/backgroundTerminals/terminate", "thread/queue/list", "thread/queue/add", "thread/queue/update",
  "thread/queue/delete", "thread/queue/reorder", "thread/queue/start", "turn/interrupt",
]);

export function terminalRequests(server: Server, prepared: Prepared, session: Session, ready: (id: string) => void) {
  let initialized = false;
  let opening = false;
  let thread: string | undefined;
  const refused = () => new RpcError(-32601, "Unavailable in this Passe session.");
  return async (method: string, params: any = {}) => {
    params ??= {};
    if (method === "initialize" && !initialized) {
      initialized = true;
      return prepared.initialized;
    }
    if (!initialized) throw refused();
    if (method === "thread/start" || method === "thread/resume") {
      if (thread || opening || (session.previous
        ? method !== "thread/resume" || params.threadId !== session.previous
        : method !== "thread/start")) throw refused();
      opening = true;
      try {
        const started = await prepared.open({ historyMode: params.historyMode, excludeTurns: params.excludeTurns ?? false,
          initialTurnsPage: params.initialTurnsPage });
        const id: string = started.thread.id;
        thread = id;
        ready(id);
        return started;
      } finally { opening = false; }
    }
    if (catalog.has(method)) return server.call(method, params);
    if (!thread && method === "thread/read" && session.previous && params.threadId === session.previous) return server.call(method, params);
    if (!thread || params.threadId !== thread) throw refused();
    if (method === "turn/start" || method === "turn/steer") {
      const { input, clientUserMessageId, expectedTurnId } = params;
      return server.call(method, { threadId: thread, input, clientUserMessageId,
        ...(method === "turn/start" ? { effort: session.effort } : { expectedTurnId }) });
    }
    if (threadMethods.has(method)) return server.call(method, params);
    throw refused();
  };
}

export function terminalArgs(address: string, session: Session, message?: string) {
  return ["--remote", address, "--cd", process.cwd(), "--model", session.slug, "-c", "check_for_update_on_startup=false",
    ...(session.previous ? ["resume", session.previous] : []), ...(message ? ["--", message] : [])];
}

export async function launchTerminal(server: Server, prepared: Prepared, session: Session,
  message: string | undefined, ready: (id: string) => void, finish: (error?: Error) => void) {
  let stopped = false;
  let initialized = false;
  const request = terminalRequests(server, prepared, session, id => {
    clearTimeout(deadline);
    ready(id);
  });
  const socket = await terminalSocket(({ id, method, params }) => {
    if (id === undefined || !method) return;
    void request(method, params).then(result => {
      socket.send({ id, result });
      if (method === "initialize") initialized = true;
    }).catch(error => {
      if (error instanceof RpcError) socket.send({ id, error: { code: error.code, message: error.message } });
      else finish(error);
    });
  }, () => {
    if (!stopped) setTimeout(() => { if (!stopped) finish(new Error("Codex terminal disconnected.")); }, 1000).unref();
  });
  const deadline = setTimeout(() => finish(new Error("Codex terminal did not open the Passe thread.")), 90_000);
  let child;
  try {
    child = spawn("codex", terminalArgs(socket.address, session, message), { stdio: "inherit" });
  } catch (error) {
    clearTimeout(deadline);
    socket.close();
    throw error;
  }
  child.once("error", () => finish(new Error("Could not start the Codex terminal.")));
  child.once("exit", code => {
    if (!stopped) finish(code === 0 ? undefined : new Error("Codex terminal exited unexpectedly."));
  });
  return {
    event(method: string, params: unknown) {
      if (initialized) socket.send({ method, params });
    },
    close() {
      stopped = true;
      clearTimeout(deadline);
      socket.close();
      if (child.exitCode === null && !child.signalCode) child.kill();
    },
  };
}
