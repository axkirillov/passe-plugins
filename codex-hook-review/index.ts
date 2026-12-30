import { existsSync, unwatchFile, watchFile } from "node:fs";
import { join } from "node:path";
import { guests, mac, monitor, Notice, run, type Offer, type Passe, type Target } from "./activity.ts";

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

function review(target: Target) {
  return {
    key: "review", title: "Codex needs hook approval",
    detail: "Open /hooks in Terminal and review Passe’s PreToolUse hook before starting work sessions.",
    action: "Review hook", progress: "Opening Codex hook review",
    async take() {
      await run(mac, ["osascript", "-e", terminal, reviewCommand(target)]);
      return "Opened hook review in Terminal";
    },
  };
}

function watchRequests(passe: Passe, target: Target, publish: (offer: Offer) => void) {
  const file = join(passe.taskHome, "codex-hook-review." + target.name);
  watchFile(file, { persistent: false, interval: 500 }, stat => {
    if (stat.size) publish(review(target));
  });
  return () => unwatchFile(file);
}

export async function check(target: Target, execute = run) {
  let status: string;
  try {
    status = await execute(target, ["node", join(directory, "../provider/check-hook.ts")], 45_000);
  } catch (error) {
    const { checkFailure } = await import("../provider/before-worktree.ts");
    throw new Notice(`Could not check the Codex hook: ${checkFailure(error).replace(/[.\s]+$/, "")}.`);
  }
  if (status === "trusted") return;
  if (status !== "review") throw new Notice("Could not read the Codex hook status.");
  return review(target);
}

export function hookMonitor(list = targets, inspect: (target: Target) => Promise<Offer | undefined> = target => check(target)) {
  return monitor("Codex hook", list, inspect, 5, watchRequests);
}

export const activity = hookMonitor();
