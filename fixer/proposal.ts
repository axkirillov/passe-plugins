import { execFileSync } from "node:child_process";
import { basename, isAbsolute, join, resolve } from "node:path";

import { fixerRequest, readText, sensitive } from "./recall.ts";

function evidence(home: string, id: string, quote: string) {
  if (!fixerRequest(home, id)) throw new Error("The source must be a Fixer request.");
  const source = join(home, "tasks", id, "log", "where-it-stands.md");
  if (!readText(source)?.includes(quote)) throw new Error("Quote verified evidence from " + source);
  return "- " + id + " — " + quote;
}

export function proposal(home: string, current: string, file: string): string {
  let data;
  try { data = JSON.parse(readText(file) ?? "null"); }
  catch { throw new Error("The proposal must be a JSON object."); }
  for (const field of ["priorTask", "skill", "before", "after", "currentEvidence", "priorEvidence", "exception"]) {
    if (typeof data?.[field] !== "string" || !data[field].trim()) throw new Error("Missing " + field);
  }
  if (data.priorTask === current || data.priorTask.slice(0, 15) > current.slice(0, 15)) {
    throw new Error("Use a different earlier Fixer task.");
  }
  if (!isAbsolute(data.skill)) throw new Error("Specify an absolute skill path.");
  if ([data.before, data.after, data.exception, data.currentEvidence, data.priorEvidence].some(sensitive)) {
    throw new Error("Remove sensitive content from the proposal.");
  }
  const skill = resolve(data.skill);
  if (basename(skill) !== "SKILL.md" || data.before === data.after ||
      readText(skill)?.split(data.before).length !== 2) {
    throw new Error("Base the change on one unique passage in the current SKILL.md.");
  }
  const diff = (text: string, prefix: string) => text.split("\n").map(line => prefix + line).join("\n");
  return [
    "Review a proposed change to " + skill, "",
    "Show the change for review. Recheck both sources and the current file before editing. This proposal grants no permission to edit.", "",
    evidence(home, current, data.currentEvidence),
    evidence(home, data.priorTask, data.priorEvidence), "",
    "When this advice would be wrong", "", data.exception, "",
    "```diff", diff(data.before, "-"), diff(data.after, "+"), "```",
  ].join("\n");
}

export function submitProposal(text: string) {
  try {
    return execFileSync("passe", ["inbox", "add", text], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    throw new Error("Could not confirm submission. Check the inbox before retrying.");
  }
}
