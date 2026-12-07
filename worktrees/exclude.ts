import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const begin = "# BEGIN passe worktrees exclude";
const end = "# END passe worktrees exclude";

export function excludeListOf(value: unknown, at: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(rule => typeof rule === "string" && rule.trim() && !/[\0\r\n]/.test(rule) && !rule.startsWith("#"))) {
    throw new Error(`${at} must be a list of single-line Git ignore patterns.`);
  }
  return value;
}

export function syncExcludes(main: string, rules: readonly string[]): void {
  const info = join(main, ".git", "info");
  const file = join(info, "exclude");
  const current = existsSync(file) ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(file)) : "";
  const lines = current.split(/(?<=\n)/);
  const text = lines.map(line => line.replace(/\r?\n$/, ""));
  const first = text.indexOf(begin);
  const last = text.indexOf(end);
  if ((first < 0) !== (last < 0) || first > last || first !== text.lastIndexOf(begin) || last !== text.lastIndexOf(end)) {
    throw new Error(`${file}: ambiguous Passe exclude markers; no changes made.`);
  }

  const newline = current.includes("\r\n") ? "\r\n" : "\n";
  const block = rules.length ? [begin, ...rules, end, ""].join(newline) : "";
  const separator = block && current && !current.endsWith("\n") ? newline : "";
  const updated = first < 0 ? current + separator + block : [...lines.slice(0, first), block, ...lines.slice(last + 1)].join("");
  if (updated === current) return;
  mkdirSync(info, { recursive: true });
  writeFileSync(file, updated);
}
