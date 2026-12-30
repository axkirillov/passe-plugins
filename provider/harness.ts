import { beforeWorktree } from "./before-worktree.ts";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { settings } from "./session-provider.ts";
import { history, type Launch } from "./history.ts";

type Request = Pick<Launch, "role" | "model" | "effort" | "message" | "interactive" | "sessionId" | "taskHome" | "sessionsDir"> & {
  stateDir: string;
  commands?: readonly string[];
  resume?: string;
  dirs: { agent: string; relay?: string; extra?: readonly { skillsDir: string }[] };
};

function legacyPath(key: string, folder: string) {
  const agent = process.env.PI_CODING_AGENT_DIR ?? "~/.pi/agent";
  const path = process.env[key] || join(agent, folder);
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

export const harnessPlugin = {
  version: 1,
  beforeWorktree,
  model: {
    id: "codex", label: "Codex", effortFlag: "--effort", explicitDefault: true, requireModel: true, maker: "openai",
    pattern: "^(?:openai|openai-codex)/[A-Za-z0-9][A-Za-z0-9._-]*$",
    efforts: ["minimal", "low", "medium", "high", "xhigh"],
  },
  legacyOwners: ["provider"],
  legacyAgent: "pi",
  legacySessionsDir: () => legacyPath("PI_CODING_AGENT_SESSION_DIR", "sessions"),
  legacyStateDir: () => legacyPath("PASSE_PI_STATE_DIR", "passe-state"),
  legacyEffortFlag: "--thinking",
  machineCommand: "node",
  resumeBy: "transcript",
  matches(args: string) {
    return /^(?:\S*\/)?node\s+\S*\/passe-session-driver\.ts(?:\s|$)/.test(args.trimStart());
  },
  launch({ role, model, effort, sessionId, message, interactive, dirs, taskHome, stateDir, sessionsDir, resume, commands }: Request) {
    const driver = join(import.meta.dirname, "passe-session-driver.ts");
    if (!existsSync(driver)) throw new Error("Missing Codex session driver.");
    if (model && !new RegExp(this.model.pattern).test(model)) throw new Error("Expected a full OpenAI model spec.");
    if (!model && !(resume && existsSync(resume))) throw new Error("Choose a Codex model first.");
    const { terminal, reviewedWorkspace, instructions, skills, checks } = settings();
    const pluginSkills = role === "session" ? (dirs.extra ?? []).map(plugin => plugin.skillsDir) : [];
    const request: Launch = {
      plugin: "codex", role, interactive, model, effort, sessionId, message, taskHome, sessionsDir,
      transcript: resume, agentDir: dirs.agent, relay: dirs.relay,
      selection: { driver: "codex", terminal, reviewedWorkspace, instructions, skills: [...pluginSkills, ...skills], checks },
    };
    if (resume && existsSync(resume)) history(request);
    return { argv: ["node", driver, JSON.stringify(request)], env: { PASSE_STATE_DIR: stateDir, ...(role === "expo" && { PASSE_EXPO_COMMANDS: JSON.stringify(commands ?? []) }) } };
  },
};
