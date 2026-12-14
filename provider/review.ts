import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { hookConfig, hookCommand } from "./policy.ts";

console.log(`Review the session PreToolUse hook for ${hookCommand} in /hooks. Exit Codex after review.`);
const result = spawnSync("codex", ["-c", hookConfig, "--sandbox", "read-only", "--ask-for-approval", "never"], { cwd: homedir(), stdio: "inherit" });
process.exitCode = result.status ?? 1;
