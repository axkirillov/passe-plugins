import type { PluginCliApi } from "passe/plugin-api";

import { proposal, submitProposal } from "./proposal.ts";
import { recall } from "./recall.ts";

const help = [
  "passe fixer recall [terms]   Find earlier Fixer evidence. Omit terms to match this task's error reasons.",
  "passe fixer propose <file.json>   Add one review proposal to the inbox. Leaves the skill unchanged.",
  "Supply priorTask, skill (absolute SKILL.md path), before, after, currentEvidence, priorEvidence and exception.",
  "Use exact passages for before and for the two evidence quotes from log/where-it-stands.md.",
].join("\n");

export const cli = {
  name: "fixer",
  summary: "look up prior fixes and propose evidence-backed skill changes",
  async run(args: string[], passe: PluginCliApi) {
    const [action, ...rest] = args;
    if (!action || action === "--help" || action === "-h") {
      console.log(help);
      return 0;
    }
    const { taskId } = passe.caller();
    if (action === "recall") {
      console.log(JSON.stringify(await recall(passe.taskHome, taskId, rest.join(" ")), null, 2));
      return 0;
    }
    if (action === "propose" && rest.length === 1 && taskId) {
      const item = proposal(passe.taskHome, taskId, rest[0]!);
      console.log(submitProposal(item));
      return 0;
    }
    throw new Error(help);
  },
};
