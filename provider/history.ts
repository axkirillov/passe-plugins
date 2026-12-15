import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export type Launch = {
  plugin: string; role: "session" | "expo" | "editor"; interactive: boolean; model?: string; effort?: string;
  sessionId?: string; transcript?: string; message?: string; relay?: string;
  agentDir: string; sessionsDir: string; taskHome: string;
  selection: { driver: string; terminal?: boolean | string[]; reviewedWorkspace?: { networkAccess: boolean; writableRoots: string[] }; skills: string[]; instructions: string[]; checks: string[] };
};

export function history(o: Launch) {
  const file = o.transcript ?? join(o.sessionsDir, "passe", `${Date.now()}_${randomUUID()}.jsonl`);
  const persistent = o.role !== "editor";
  const lines = persistent && existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n") : [];
  const header = lines.length ? JSON.parse(lines[0]!) : undefined;
  if (lines.length && ((header?.passeProvider !== o.plugin && !(o.plugin === "codex" && header?.passeProvider === "provider")) || header?.driver !== "codex" || header?.role !== o.role || typeof header?.threadId !== "string" || !header.threadId || !header.id)) throw new Error("Not a resumable Passe Codex session.");
  const id = header?.id ?? o.sessionId ?? randomUUID();
  const model = o.model ?? header?.model;
  if (!/^(?:openai|openai-codex)\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(model)) throw new Error("Expected a full OpenAI model spec.");
  const [provider, slug] = model.split("/");
  let effort = o.effort ?? "medium";
  if (!o.effort) {
    const prior = lines.findLast(line => line.includes('"type":"thinking_level_change"'));
    if (prior) effort = JSON.parse(prior).thinkingLevel;
  }
  let parentId = lines.length > 1 ? JSON.parse(lines.at(-1)!).id : null;
  const entry = (value: object) => {
    if (!persistent) return;
    const key = randomUUID();
    appendFileSync(file, JSON.stringify({ id: key, parentId, timestamp: new Date().toISOString(), ...value }) + "\n");
    parentId = key;
  };
  function message(role: string, content: unknown, fields: object = {}) {
    entry({ type: "message", message: { role, content, timestamp: Date.now(), ...(role === "assistant" ? { provider, model: slug } : {}), ...fields } });
  }
  function start(threadId: string) {
    if (header && header.threadId !== threadId) throw new Error("Codex resumed a different thread.");
    if (!persistent) return;
    if (!header) {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, JSON.stringify({ type: "session", version: 3, id, timestamp: new Date().toISOString(), cwd: process.cwd(),
        passeProvider: o.plugin, driver: "codex", role: o.role, threadId, model }) + "\n", { flag: "wx", mode: 0o600 });
    }
    entry({ type: "model_change", provider, modelId: slug });
    entry({ type: "thinking_level_change", thinkingLevel: effort });
  }
  return { file, id, slug, effort, previous: header?.threadId, start, message };
}

export async function reporter(o: Launch, session: ReturnType<typeof history>) {
  if (o.role === "editor") return () => {};
  const { writeReport } = await import(pathToFileURL(join(o.agentDir, "hooks/session-report.mjs")).href);
  const state = process.env.PASSE_STATE_DIR ?? process.env.PASSE_PI_STATE_DIR;
  if (!state) throw new Error("Passe session state directory is missing.");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const path = join(state, `${process.pid}.json`);
  return (status: string, childProcess = false, ended = false) => {
    const base = { pid: process.pid, driver: "codex", cwd: process.cwd(), childProcess };
    if (ended) {
      if (existsSync(path)) unlinkSync(path);
    } else {
      writeFileSync(`${path}.tmp`, JSON.stringify({ ...base, status, updatedAt: Date.now(), sessionId: session.id, sessionFile: session.file }), { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
    }
    writeReport(process.env.PASSE_SESSION_DIR, { ...base, transcript: session.file, activity: status, harnessId: session.id, ended });
  };
}
