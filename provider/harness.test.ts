import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harnessPlugin } from "./harness.ts";
import { history } from "./history.ts";

const root = mkdtempSync(join(tmpdir(), "codex-harness-"));
const common = {
  interactive: false, dirs: { agent: root, relay: "" }, taskHome: root,
  sessionsDir: join(root, "sessions"), stateDir: join(root, "state"), model: "openai-codex/gpt-6.3-astra",
};
for (const role of ["session", "expo", "editor"] as const) {
  const commands = ["passe start", "passe sessions"];
  const spec = harnessPlugin.launch({ ...common, role, commands });
  assert.equal(spec.env.PASSE_EXPO_COMMANDS, role === "expo" ? JSON.stringify(commands) : undefined);
  assert.equal(spec.env.PASSE_STATE_DIR, common.stateDir);
  assert.ok(harnessPlugin.matches(spec.argv.join(" ")));
  const request = JSON.parse(spec.argv[2]);
  assert.equal(request.plugin, "codex");
  assert.equal(request.role, role);
  assert.equal(request.sessionsDir, common.sessionsDir);
  if (role === "session") {
    const old = history({ ...request, plugin: "provider" });
    old.start("original-thread");
    const resumed = harnessPlugin.launch({ ...common, role, resume: old.file, model: undefined });
    assert.equal(history(JSON.parse(resumed.argv[2])).previous, "original-thread");
    assert.throws(() => history({ ...request, plugin: "other", transcript: old.file }), /Not a resumable/);
  }
}
assert.throws(() => harnessPlugin.launch({ ...common, role: "session", model: "google/demo" }), /OpenAI/);
