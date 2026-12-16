import { writeFileSync } from "node:fs";
import { join } from "node:path";

type Target = { machine?: string; taskHome: string; run(argv: string[]): Promise<string> };

export async function beforeWorktree({ machine, taskHome, run }: Target) {
  const target = machine ?? "this computer";
  const status = await run(["node", join(import.meta.dirname, "check-hook.ts")]).catch(() => undefined);
  if (status === "trusted") return;
  if (status !== "review") throw new Error(`Could not check the Codex PreToolUse hook on ${target}. Check connectivity and the Codex installation before retrying.`);
  try { writeFileSync(join(taskHome, "codex-hook-review." + (machine ?? "Mac")), "review"); } catch {}
  const script = join(import.meta.dirname, "review.ts").replaceAll("'", "'\\''");
  throw new Error(`Codex needs PreToolUse approval on ${target}. Choose Review hook in Activity or run node '${script}' on ${target}. Review Passe’s hook in /hooks, quit Codex and retry. No worktree was created.`);
}
