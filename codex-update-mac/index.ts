import { run } from "./activity.ts";
import { updates } from "./releases.ts";

export const activity = updates("codex", false, async target => {
  await run(target, ["codex", "update"], 600_000);
});
