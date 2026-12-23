import { existsSync } from "node:fs";
import { join } from "node:path";
import type { PasseInit } from "passe/plugin-api";

export default function (passe: PasseInit) {
  if (!passe.home) return;
  for (const name of [
    "claude", "pi", "session-host", "zellij", "line", "log-shelf",
    "activity-tab", "inbox-tab", "done-tab", "settings-editor", "expo", "compose",
    "aliases", "diff-review", "handoff", "idle-check", "jira-inbox", "log", "login", "workflows",
  ]) passe.use(`./plugins/${name}`);

  for (const name of [
    "cleanup", "codex-hook-review", "done", "error-ledger", "fixer",
    "park-working", "plugin-update", "quiet-activity", "tool-update",
  ]) passe.use(`./config/${name}`);

  passe.use("./plugins/capabilities", {
    capabilities: {
      artifact: {
        label: "Artifacts",
        harness: "claude",
        says: "Publish a page on claude.ai.",
        without: { settings: { enableArtifact: false } },
      },
    },
  });

  passe.use("./config/merge", { keys: { merge: "m", "not-yet": "y", diff: "d", open: "o" } });

  for (const name of ["machines", "provider", "slack-post", "usage", "worktrees"]) {
    const installed = existsSync(join(passe.home, "plugins", name, "index.ts"));
    passe.use(installed ? `./plugins/${name}` : `./config/${name}`);
  }
}
