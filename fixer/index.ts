import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

export type ErrorReport = { title: string; detail: string; where: string; target?: string; error?: string; item?: string };
export type TaskStart = { request: string; worktree: string; repo: string; model?: string };
export type Started = { ok: true; worktree: string; dir: string; task: string; pane: string } | { ok: false; why: string };
export type PasseApi = { taskHome: string; startTask(start: TaskStart): Promise<Started> };
export type Settings = { model?: string; repo: string; prompt: string };

const pluginDir = dirname(fileURLToPath(import.meta.url));

export function settingsOf(dir = pluginDir): Settings {
  const raw: unknown = JSON.parse(readFileSync(join(dir, "plugin.json"), "utf8"));
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("fixer: plugin.json must hold an object.");
  const { model, repo, prompt = "prompt.md", ...rest } = raw as Record<string, unknown>;
  if (Object.keys(rest).length) throw new Error(`fixer: plugin.json does not take ${Object.keys(rest).join(", ")}.`);
  for (const [key, value] of Object.entries({ model, repo, prompt })) {
    if (value !== undefined && (typeof value !== "string" || !value.trim())) throw new Error(`fixer: plugin.json's ${key} must be a non-empty string.`);
  }
  if (repo === undefined) throw new Error("fixer: plugin.json needs repo, the repository a fix session works in.");
  return { ...(model !== undefined && { model: model as string }), repo: repo as string, prompt: prompt as string };
}

export function promptOf(settings: Settings, dir = pluginDir): string {
  return readFileSync(isAbsolute(settings.prompt) ? settings.prompt : join(dir, settings.prompt), "utf8").trim();
}

export function fallbackModel(taskHome: string): string | undefined {
  const file = join(taskHome, "models.json");
  if (!existsSync(file)) return undefined;
  const fixer = JSON.parse(readFileSync(file, "utf8"))?.defaults?.fixer;
  return typeof fixer === "string" && fixer ? fixer : undefined;
}

export function headline(report: ErrorReport): string {
  if (!/^needs attention$/i.test(report.title.trim())) return report.title;
  const first = report.detail.trim().split("\n")[0]?.replace(/(?:~|\/)[^\s,]*\/([^\s/,]+)/g, "$1").trim();
  return first || report.title;
}

function groupHeadline(reports: ErrorReport[]): string {
  return reports.length === 1 ? headline(reports[0]) : `${reports.length} failures`;
}

function described(report: ErrorReport): string[] {
  return [
    `Where: ${report.where}`,
    ...(report.target ? [`Target: ${report.target}`] : []),
    "",
    "```",
    report.detail.trim() || "(no detail)",
    "```",
  ];
}

export function fixRequest(reports: ErrorReport[], prompt: string): string {
  const several = reports.length > 1;
  return [
    `Fix passe error: ${several ? `${groupHeadline(reports)}: ${reports.map(headline).join("; ")}` : headline(reports[0])}`,
    "",
    several
      ? `Passe showed these ${reports.length} errors together under Activity and the user pressed Fix once for all of them. They may share a cause; fix them all in this one session.`
      : "Passe showed this error and the user pressed Fix.",
    "",
    ...(several ? reports.flatMap((report, i) => [`## ${i + 1}. ${headline(report)}`, "", ...described(report), ""]) : [...described(reports[0]), ""]),
    prompt,
    "",
  ].join("\n");
}

export function fixName(reports: ErrorReport[], at = new Date()): string {
  const words = groupHeadline(reports).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "") || "error";
  const p = (n: number) => String(n).padStart(2, "0");
  return `fix-${words}-${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}`;
}

export function fixStart(reports: ErrorReport[], taskHome: string, dir = pluginDir, at = new Date()): TaskStart {
  const settings = settingsOf(dir);
  const model = settings.model ?? fallbackModel(taskHome);
  return {
    request: fixRequest(reports, promptOf(settings, dir)),
    worktree: fixName(reports, at),
    repo: settings.repo,
    ...(model && { model }),
  };
}

export const errorAction = {
  label: "fix",
  key: "f",
  run: (reports: ErrorReport[], passe: PasseApi): Promise<Started> => passe.startTask(fixStart(reports, passe.taskHome)),
};
