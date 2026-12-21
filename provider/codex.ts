import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { Launch } from "./history.ts";
import { checkPaths, hookConfig, requireHook } from "./policy.ts";
import { settings } from "./session-provider.ts";
import type { Server } from "./server.ts";
import { tools } from "./tools.ts";

export function serverArgs(role: Launch["role"]) {
  const args = ["app-server", "--stdio", "--disable", "apps", "--disable", "plugins", "--disable", "multi_agent", "--disable", "multi_agent_v2"];
  if (role === "session") return [...args, "--enable", "hooks", "-c", hookConfig];
  return [...args, "--disable", "shell_tool", "--disable", "unified_exec", "-c", 'web_search="disabled"'];
}

export function writableRoots(o: Launch) {
  if (o.role !== "session") return [];
  const roots = [realpathSync(process.cwd())];
  const record = process.env.PASSE_SESSION_DIR;
  if (record) {
    const { task } = JSON.parse(readFileSync(join(record, "record.json"), "utf8"));
    if (task) {
      if (!/^[\w][\w.-]*$/.test(task)) throw new Error("Invalid Passe task id.");
      const base = realpathSync(join(o.taskHome, "tasks"));
      const dir = join(base, task);
      if (realpathSync(dir) !== dir) throw new Error("Unexpected Passe task path.");
      for (const name of ["log", "artifacts"]) {
        const path = join(dir, name);
        mkdirSync(path, { recursive: true, mode: 0o700 });
        if (realpathSync(path) !== path) throw new Error("Unexpected Passe task directory.");
        roots.push(path);
      }
    }
  }
  for (const root of o.selection.reviewedWorkspace?.writableRoots ?? []) {
    if (existsSync(root)) roots.push(realpathSync(root));
  }
  return [...new Set(roots)];
}

function instructions(o: Launch) {
  if (o.role === "expo") return "You are the Passe task router. Use passe_route with an argument list, never a shell. Route the task exactly as directed. Do not work on it.";
  return [
    ...o.selection.instructions.map(path => readFileSync(path, "utf8")),
    o.relay ? "This is a Passe session running native Codex. The terminal is not read. All communication with the user must go through passe_relay, including results, questions and blocked actions. Write a Markdown document in the task artifacts or working directory, then call passe_relay alone with its path. It waits and returns the user's edits as a diff. Do not act while waiting. Restate questions verbatim before answering. Use runnable shell fences for commands the user should run." : "This is a Passe session running native Codex. Communicate with the user in this session.",
    "Use passe_action, not shell, for passe handoff, phase done, park, archive and task done (--message file.md). Use passe_background for long read-only commands needing automatic completion notices.",
    !o.relay ? "Stay within the sandbox. Use native approval requests where necessary and treat denials as final." :
    o.selection.reviewedWorkspace
      ? "Use native Codex approval requests when additional access is necessary; auto-review decides them and treats Relay replies as tool output. Stay within the sandbox and treat denials as final: either use an allowed alternative, or hand the command to the user in Relay with a runnable shell fence so they can run it themselves."
      : "Stay within the sandbox and treat denials as final: when an operation is blocked, either use an allowed alternative, or hand the command to the user in Relay with a runnable shell fence so they can run it themselves.",
  ].join("\n\n");
}

type Session = { slug: string; effort?: string; previous?: string };
type HistoryOptions = { excludeTurns?: boolean; initialTurnsPage?: object; historyMode?: string };

export async function prepare(server: Server, o: Launch, session: Session, roots: string[], { mcpServers } = settings()) {
  const cwd = process.cwd();
  const work = o.role === "session";
  const workspace = work ? o.selection.reviewedWorkspace : undefined;
  const initialized = await server.initialize();
  if (work) {
    checkPaths(o.selection.checks);
    requireHook((await server.call("hooks/list", { cwds: [cwd] })).data, cwd);
    const extraRoots = [join(o.agentDir, "skills"), ...(o.relay ? [join(o.relay, "skills")] : []),
      ...(process.env.PASSE_PLUGIN_SKILLS ?? "").split(delimiter).filter(Boolean), ...o.selection.skills];
    await server.call("skills/extraRoots/set", { extraRoots: [...new Set(extraRoots.filter(path => existsSync(path)))] });
  }
  const { config } = await server.call("config/read", { cwd, includeLayers: false });
  const disabled = Object.keys(config.mcp_servers ?? {}).filter(name => !work || !mcpServers.includes(name));
  if (disabled.some(key => !/^[\w-]+$/.test(key))) throw new Error("Cannot isolate a configured MCP server.");
  const params = {
    cwd, model: session.slug, modelProvider: "openai", approvalPolicy: workspace ? "on-request" : "never",
    ...(workspace && { approvalsReviewer: "auto_review" }), sandbox: work ? "workspace-write" : "read-only",
    developerInstructions: instructions(o),
    config: {
      ...Object.fromEntries(disabled.map(name => [`mcp_servers.${name}.enabled`, false])),
      "sandbox_workspace_write.network_access": workspace?.networkAccess ?? false,
      ...(work && session.effort && { model_reasoning_effort: session.effort }),
      "sandbox_workspace_write.writable_roots": roots.slice(1),
    },
  };
  async function open(history: HistoryOptions = {}) {
    const started = session.previous
      ? await server.call("thread/resume", { ...params, threadId: session.previous, excludeTurns: history.excludeTurns ?? true,
          initialTurnsPage: history.initialTurnsPage })
      : await server.call("thread/start", { ...params, historyMode: history.historyMode, allowProviderModelFallback: false,
          dynamicTools: tools(o.role, o.relay) });
    const sandbox = started.sandbox;
    if (!started.thread?.id || (session.previous && started.thread.id !== session.previous) ||
      started.cwd !== cwd || started.model !== session.slug || started.modelProvider !== "openai" || started.approvalPolicy !== params.approvalPolicy ||
      (workspace && started.approvalsReviewer !== "auto_review") ||
      sandbox?.type !== (work ? "workspaceWrite" : "readOnly") || sandbox.networkAccess !== (workspace?.networkAccess ?? false) ||
      (workspace && roots.slice(1).some(root => !sandbox.writableRoots?.includes(root)))) {
      throw new Error("Codex did not select the requested thread, model, approval policy or sandbox. No turn was started.");
    }
    return started;
  }
  return { initialized, open };
}

export async function connect(server: Server, o: Launch, session: Session, roots: string[]) {
  const { open } = await prepare(server, o, session, roots);
  return (await open()).thread.id as string;
}
