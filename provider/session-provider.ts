import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function settings(file = new URL("./plugin.json", import.meta.url)) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  const keys = ["openai", "drivers", "models", "default", "instructions", "skills", "checks", "terminal", "reviewedWorkspace", "syncTo", "codexHome", "mcpServers"];
  if (!data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).some(k => !keys.includes(k))) throw new Error("Invalid provider/plugin.json keys.");
  const { openai = "codex", drivers = {} } = data;
  if (!drivers || typeof drivers !== "object" || Array.isArray(drivers) || Object.keys(drivers).some(key => !openAI(key)) ||
    [openai, ...Object.values(drivers)].some(value => value !== "codex" && value !== "pi")) {
    throw new Error("Use codex or pi for openai and for each full OpenAI spec in drivers.");
  }
  const { terminal = false, reviewedWorkspace, syncTo = [], mcpServers = [] } = data;
  if (!Array.isArray(mcpServers) || mcpServers.some(name => typeof name !== "string" || !/^[\w-]+$/.test(name) || name.includes("__") || name.endsWith("_"))) {
    throw new Error("provider: mcpServers must list unambiguous Codex server names.");
  }
  if (!Array.isArray(syncTo) || syncTo.some(name => typeof name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name))) {
    throw new Error("provider: syncTo must list machine names.");
  }
  if (typeof terminal !== "boolean" && (!Array.isArray(terminal) || terminal.some(id => typeof id !== "string" || !/^[\w][\w.-]*$/.test(id)))) {
    throw new Error("provider: terminal must be a boolean or a list of task IDs.");
  }
  if (reviewedWorkspace !== undefined && (!reviewedWorkspace || typeof reviewedWorkspace.networkAccess !== "boolean" ||
    !Array.isArray(reviewedWorkspace.writableRoots) || Object.keys(reviewedWorkspace).some(key => !["networkAccess", "writableRoots"].includes(key)))) {
    throw new Error("provider: reviewedWorkspace needs networkAccess and writableRoots.");
  }
  function paths(key: string, values = data[key] ?? []) {
    if (!Array.isArray(values) || values.some(path => typeof path !== "string" || !/^(?:~?\/)\S/.test(path))) throw new Error(`provider: ${key} needs absolute paths.`);
    return values.map(path => path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);
  }
  const { codexHome = {} } = data;
  if (!codexHome || typeof codexHome !== "object" || Array.isArray(codexHome)) throw new Error("provider: codexHome must map platforms to paths.");
  const homes = Object.fromEntries(Object.entries(codexHome).map(([platform, path]) => [platform, paths("codexHome", [path])[0]]));
  const workspace = reviewedWorkspace && { networkAccess: reviewedWorkspace.networkAccess, writableRoots: paths("writableRoots", reviewedWorkspace.writableRoots) };
  return { openai, drivers, terminal, mcpServers: [...new Set<string>(mcpServers)], syncTo: [...new Set<string>(syncTo)], reviewedWorkspace: workspace, skills: paths("skills"), instructions: paths("instructions"), checks: paths("checks"), codexHome: homes as Record<string, string> };
}

export function codexEnv(config = settings(), platform: string = process.platform) {
  const home = config.codexHome[platform];
  return home ? { CODEX_HOME: home } : {};
}

function openAI(spec: string) {
  return /^(?:openai|openai-codex)\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(spec);
}

export function sessionProvider(request: { model?: string; resume: boolean }, config = settings()) {
  if (!request.resume && (!request.model || !openAI(request.model) || (config.drivers[request.model] ?? config.openai) === "pi")) return;
  return { driver: "codex", terminal: config.terminal, reviewedWorkspace: config.reviewedWorkspace, instructions: config.instructions, skills: config.skills, checks: config.checks };
}
