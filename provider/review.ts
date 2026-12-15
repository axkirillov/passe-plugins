import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { hookConfig, hookCommand } from "./policy.ts";
import { codexEnv } from "./session-provider.ts";

console.log(`Review the session PreToolUse hook for ${hookCommand} in /hooks. Exit Codex after review.`);
const result = spawnSync("codex", ["-c", hookConfig, "--sandbox", "read-only", "--ask-for-approval", "never"], { cwd: homedir(), stdio: "inherit", env: { ...process.env, ...codexEnv() } });
process.exitCode = result.status ?? 1;
