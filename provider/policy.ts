import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { settings } from "./session-provider.ts";

const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
export const hookCommand = `${quote(process.execPath)} ${quote(join(import.meta.dirname, "pre-tool.ts"))}`;
export const hookConfig = `hooks.PreToolUse=[{matcher="*",hooks=[{type="command",command=${JSON.stringify(hookCommand)},timeout=20}]}]`;

export function requireHook(entries: any[], cwd: string) {
  const entry = entries.find(e => e.cwd === cwd);
  if (!entry || entry.errors.length || !entry.hooks.some((h: any) => h.eventName === "preToolUse" && h.enabled && h.command === hookCommand &&
    h.source === "sessionFlags" && ["trusted", "managed"].includes(h.trustStatus))) {
    throw new Error("Passe’s Codex guard is missing or untrusted. Review it with node ~/.passe/plugins/provider/review.ts before starting a session.");
  }
}

export function checkPaths(checks: string[]) {
  for (const check of checks) accessSync(check, check.endsWith(".mjs") ? constants.R_OK : constants.X_OK);
}

export async function inspect(event: any, agentDir: string, hold: string, { checks, mcpServers }: { checks: string[]; mcpServers: string[] } = settings()) {
  if (event?.hook_event_name !== "PreToolUse" || typeof event.tool_name !== "string") return "Invalid hook request.";
  if (existsSync(hold)) return "Relay is open. Wait for the reply.";
  if (event.tool_name.startsWith("mcp__")) {
    const server = /^mcp__(.+?)__.+$/.exec(event.tool_name)?.[1];
    if (server && mcpServers.includes(server)) return;
    return "This MCP server is not enabled for this session.";
  }
  if (event.tool_name !== "Bash") return;
  if (typeof event.tool_input?.command !== "string") return "Missing command.";
  const command = event.tool_input.command.replace(/['"\\]/g, "");
  if (/\bsecurity\s+(?:find-generic-password|dump-keychain)\b/i.test(command)) return "Keychain command denied.";
  const rules = await import(pathToFileURL(join(agentDir, "hooks/passe-commands.mjs")).href);
  const decision = rules.decide(event)?.hookSpecificOutput;
  if (decision?.permissionDecision === "deny") return decision.permissionDecisionReason;
  for (const path of checks) {
    const js = path.endsWith(".mjs");
    const result = spawnSync(js ? process.execPath : path, js ? [path] : [], {
      input: JSON.stringify(event), encoding: "utf8", timeout: 5000, maxBuffer: 65536,
    });
    if (result.status !== 0 || result.error) return "A configured command check did not succeed.";
    if (result.stdout.trim()) {
      const output = JSON.parse(result.stdout)?.hookSpecificOutput;
      if (output?.permissionDecision !== "allow") return "A configured command check refused this action.";
    }
  }
}
