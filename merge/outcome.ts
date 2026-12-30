import { randomUUID } from "node:crypto";
import { constants, lstatSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { linkOf } from "./ledger.ts";
import type { MergePr } from "./index.ts";

export type MergeLog = { home: string; taskId: string };

export function confirmed(expected: MergePr, actual?: MergePr): boolean {
  return actual?.state === "MERGED" && actual.headRefOid === expected.headRefOid &&
    actual.url.toLowerCase() === expected.url.toLowerCase();
}

function entry(expected: MergePr, actual?: MergePr): string {
  const url = linkOf(expected.url).url;
  const lines = [url, "", "Expected head `" + expected.headRefOid + "`."];
  if (confirmed(expected, actual)) {
    const oid = actual?.mergeCommit?.oid;
    lines.push(oid && /^[a-f0-9]{40,64}$/.test(oid) ? "GitHub confirmed merge commit `" + oid + "`." : "GitHub confirmed the merge of this head.");
  } else {
    lines.push("", "**Merge outcome unknown.** The command may have run. Verify the merged head and check for a queued merge before requesting another merge card.");
    if (actual && actual.headRefOid !== expected.headRefOid) lines.push("GitHub returned a different head.");
    lines.push("", "```sh", "passe pr view " + url + " --json state,headRefOid,mergeCommit", "```");
  }
  return lines.join("\n");
}

export function startMergeLog({ home, taskId }: MergeLog, expected: MergePr[]) {
  if (!/^[\w-][\w.-]*$/.test(taskId)) throw new Error("Invalid task ID.");
  const task = join(home, "tasks", taskId);
  const dir = join(task, "log");
  if (!lstatSync(task).isDirectory() || !lstatSync(dir).isDirectory()) throw new Error("Invalid task log.");
  const name = "merge-" + randomUUID() + ".md";
  const path = join(dir, name);
  const summary = join(dir, "SUMMARY.md");
  const document = (results: (MergePr | undefined)[]) =>
    "# Merge outcome\n\n" + expected.map((pr, i) => entry(pr, results[i])).join("\n\n---\n\n") + "\n";
  const options = { flag: "wx", mode: 0o600, flush: true };
  writeFileSync(path, document([]), options);
  const index = lstatSync(summary, { throwIfNoEntry: false });
  if (index) {
    if (!index.isFile()) throw new Error("Invalid task log index.");
    writeFileSync(summary, "\n- [Merge outcome](" + name + ")\n", {
      flag: constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW, flush: true,
    });
  }
  return (results: (MergePr | undefined)[]) => {
    const next = path + ".new";
    writeFileSync(next, document(results), options);
    renameSync(next, path);
  };
}
