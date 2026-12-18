import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { errorAction, fallbackModel, fixName, fixRequest, fixStart, promptOf, settingsOf, type TaskStart } from "./index.ts";

const home = mkdtempSync(join(tmpdir(), "fixer-"));
const plugin = mkdtempSync(join(tmpdir(), "fixer-plugin-"));
const report = { title: "Cleanup failed", detail: "git worktree remove: 3 files are modified", where: "Activity", target: "passe / error-popups" };
const theme = { title: "Passe is using Macchiato", detail: "theme.json: Unexpected token", where: "Activity", target: "Theme" };
const at = new Date(2026, 9, 20, 9, 5, 7);

try {
  assert.equal(fixName([report], at), "fix-cleanup-failed-1020-090507");
  assert.match(fixName([{ ...report, title: "!!!" }]), /^fix-error-\d{4}-\d{6}$/);
  const vague = { title: "Needs attention", detail: "/Users/me/development/worktrees/cab/feed-bucket-cohort-review is not there any more, so there is nothing to open it in.", where: "Activity" };
  assert.equal(fixName([vague], new Date(2026, 9, 20, 10, 32, 17)), "fix-feed-bucket-cohort-review-is-not-there-a-1020-103217");
  assert.match(fixRequest([vague], "P"), /^Fix passe error: feed-bucket-cohort-review is not there any more/);
  assert.match(fixName([{ ...vague, detail: "" }]), /^fix-needs-attention-/);
  assert.equal(fixName([report, theme], at), "fix-2-failures-1020-090507");

  const one = fixRequest([report], "The prompt.");
  assert.match(one, /^Fix passe error: Cleanup failed\n/);
  assert.match(one, /Where: Activity\nTarget: passe \/ error-popups/);
  assert.match(one, /3 files are modified/);
  assert.match(one, /```\n\nThe prompt\.\n$/);
  const both = fixRequest([report, theme], "P");
  assert.match(both, /^Fix passe error: 2 failures: Cleanup failed; Passe is using Macchiato\n/);
  assert.match(both, /pressed Fix once for all of them/);
  assert.match(both, /## 1\. Cleanup failed\n\nWhere: Activity\nTarget: passe \/ error-popups/);
  assert.match(both, /## 2\. Passe is using Macchiato\n\nWhere: Activity\nTarget: Theme\n\n```\ntheme\.json: Unexpected token/);
  console.log("ok failures become one request that lists each of them, followed by the prompt");

  const shipped = dirname(fileURLToPath(import.meta.url));
  const prompt = promptOf(settingsOf(shipped), shipped);
  assert.match(prompt, /run `passe task done --message <note\.md>` in the background/);
  assert.match(prompt, /dist\/build\.json/);
  assert.match(prompt, /passe inbox add/);
  console.log("ok the shipped prompt checks for duplicates and stale builds and asks for a prevention inbox item");

  writeFileSync(join(plugin, "plugin.json"), JSON.stringify({ repo: "~/r" }));
  writeFileSync(join(plugin, "prompt.md"), "Be careful.\n");
  assert.deepEqual(settingsOf(plugin), { repo: "~/r", prompt: "prompt.md" });
  assert.equal(fallbackModel(home), undefined, "no models.json means no fallback");
  writeFileSync(join(home, "models.json"), JSON.stringify({ defaults: { claude: "opus", fixer: "wizard" } }));
  assert.equal(fallbackModel(home), "wizard");
  const start = fixStart([report], home, plugin, at);
  assert.deepEqual(start, { request: fixRequest([report], "Be careful."), worktree: "fix-cleanup-failed-1020-090507", repo: "~/r", model: "wizard" });
  writeFileSync(join(plugin, "plugin.json"), JSON.stringify({ model: "sol", repo: "~/r" }));
  assert.equal(fixStart([report], home, plugin, at).model, "sol", "the plugin's own model wins over defaults.fixer");
  writeFileSync(join(plugin, "plugin.json"), JSON.stringify({ model: "sol" }));
  assert.throws(() => settingsOf(plugin), /needs repo/);
  writeFileSync(join(plugin, "plugin.json"), JSON.stringify({ hook: "fix" }));
  assert.throws(() => settingsOf(plugin), /does not take hook/);
  writeFileSync(join(plugin, "plugin.json"), JSON.stringify({ model: 3, repo: "~/r" }));
  assert.throws(() => settingsOf(plugin), /model must be a non-empty string/);
  console.log("ok plugin.json names the model and repo, with defaults.fixer in models.json as the fallback");

  assert.equal(errorAction.label, "fix");
  assert.equal(errorAction.key, "f");
  const asked: TaskStart[] = [];
  const started = await errorAction.run([report], { taskHome: home, startTask: async (one) => { asked.push(one); return { ok: false, why: "test" }; } });
  assert.deepEqual(started, { ok: false, why: "test" });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].repo, "~/development/repos/axkirillov/scratch");
  assert.equal(asked[0].model, "meganerd");
  assert.match(asked[0].worktree, /^fix-cleanup-failed-\d{4}-\d{6}$/);
  console.log("ok the error action hands passe one task to start");
} finally {
  rmSync(home, { recursive: true, force: true });
  rmSync(plugin, { recursive: true, force: true });
}
