import { existsSync } from "node:fs";
import { join } from "node:path";
import { guests, mac, monitor, Notice, run, type Target } from "./activity.ts";

const directory = import.meta.dirname;
const terminal = [
  "on run argv",
  'tell application "Terminal"',
  "activate",
  "do script (item 1 of argv)",
  "end tell",
  "end run",
].join("\n");

export function reviewCommand(target: Target) {
  const script = join(directory, "../provider/review.ts");
  return [...target.prefix, "node", script].map(word => "'" + word.replaceAll("'", "'\\''") + "'").join(" ");
}

async function targets() {
  const all = process.platform === "darwin" ? [mac] : [];
  if (existsSync(join(directory, "../machines/machine-provider.ts"))) all.push(...await guests());
  return all;
}

export const activity = monitor("Codex hook", targets, async target => {
  const status = await run(target, ["node", join(directory, "check.ts")], 45_000);
  if (status === "trusted") return;
  if (status !== "review") throw new Notice("Could not read the Codex hook status.");
  return {
    key: "review", title: "Codex needs hook approval",
    detail: "Open /hooks in Terminal and review Passe’s PreToolUse hook before starting work sessions.",
    action: "Review hook", progress: "Opening Codex hook review",
    async take() {
      await run(mac, ["osascript", "-e", terminal, reviewCommand(target)]);
      return "Opened hook review in Terminal";
    },
  };
}, 5);
