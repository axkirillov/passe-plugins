import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";


import { relayHome } from "./contract/paths.js";

const relayId = /^[\w.-]+$/;

export function unreadAnswers(continuation: string, open: string[], spokeAt: number | undefined): string[] {
  const dir = join(continuation, "relays");
  for (const id of open.filter((id) => id !== "." && id !== ".." && relayId.test(id))) {
    mkdirSync(dir, { recursive: true });
    try { writeFileSync(join(dir, id), "", { flag: "wx" }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  let awaited: string[];
  try { awaited = readdirSync(dir); }
  catch { return []; }
  const unread: string[] = [];
  for (const id of awaited) {
    if (open.includes(id)) continue;
    const at = acceptedAt(id);
    if (at !== undefined && (spokeAt === undefined || spokeAt <= at)) unread.push(id);
    else rmSync(join(dir, id), { force: true });
  }
  return unread.sort();
}

export function acceptedAt(id: string): number | undefined {
  try {
    const { accepted } = JSON.parse(readFileSync(join(relayHome(), id, "meta.json"), "utf8"));
    const at = typeof accepted === "string" ? Date.parse(accepted) : NaN;
    return Number.isNaN(at) ? undefined : at;
  } catch {
    return undefined;
  }
}

export function answersPrompt(ids: string[]): string | undefined {
  if (ids.length === 0) return undefined;
  const answers = ids.map((id) => {
    const dir = join(relayHome(), id);
    let diff = "";
    try { diff = readFileSync(join(dir, "diff.patch"), "utf8").trim(); } catch {}
    return diff
      ? `Relay ${id} (${join(dir, "accepted.md")}), the user's edits:\n\`\`\`diff\n${diff}\n\`\`\``
      : `Relay ${id} (${join(dir, "accepted.md")}): the user accepted it without edits.`;
  });
  return `The user answered these relays after the previous session last spoke; it never read them. Act on them:\n\n${answers.join("\n\n")}`;
}
