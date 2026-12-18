import { writeFileSync } from "node:fs";
import { join } from "node:path";

type Target = { machine?: string; taskHome: string; run(argv: string[]): Promise<string> };

export function checkFailure(error: unknown): string {
  const { killed, code, stderr } = (error ?? {}) as { killed?: boolean; code?: unknown; stderr?: unknown };
  if (killed) return "the check timed out";
  if (code === "ENOENT") return "node was not found";
  const text = typeof stderr === "string" ? stderr : "";
  const thrown = /^(?:Uncaught )?\w*Error: (.+)$/m.exec(text)?.[1]?.trim();
  if (thrown) return thrown;
  const last = text.trim().split("\n").at(-1)?.trim();
  if (last) return last;
  return error instanceof Error ? error.message : String(error);
}

export async function beforeWorktree({ machine, taskHome, run }: Target) {
  const target = machine ?? "this computer";
  let status: string;
  try {
    status = await run(["node", join(import.meta.dirname, "check-hook.ts")]);
  } catch (error) {
    throw new Error(`Could not check the Codex PreToolUse hook on ${target}: ${checkFailure(error).replace(/[.\s]+$/, "")}. No worktree was created.`);
  }
  if (status === "trusted") return;
  if (status !== "review") throw new Error(`Could not check the Codex PreToolUse hook on ${target}: the check printed ${JSON.stringify(status.slice(-200))}. No worktree was created.`);
  try { writeFileSync(join(taskHome, "codex-hook-review." + (machine ?? "Mac")), "review"); } catch {}
  const script = join(import.meta.dirname, "review.ts").replaceAll("'", "'\\''");
  throw new Error(`Codex needs PreToolUse approval on ${target}. Choose Review hook in Activity or run node '${script}' on ${target}. Review Passe’s hook in /hooks, quit Codex and retry. No worktree was created.`);
}
