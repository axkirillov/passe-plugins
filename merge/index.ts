import { execFile, spawn } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { promisify } from "node:util";

import { dependenciesOf, recordAfter, waitingFor } from "./after.ts";
import { linkOf, pullRequests, recordLinks, type Owner } from "./ledger.ts";
import { confirmed, startMergeLog, type MergeLog } from "./outcome.ts";
import { serveQueue } from "./queue.ts";
export { pullRequests };

export const panel = { id: "merges", title: "merge queue", serve: serveQueue };

const exec = promisify(execFile);

export type PluginAskOptions = { kind: string; message: string; data?: unknown; declinedText?: string };
export type PluginCliApi = { taskHome: string; caller(): Owner & { cwd: string; machine?: string }; commandIn?(cwd: string, argv: string[]): { cwd: string; argv: string[] }; ask(options: PluginAskOptions): Promise<number> };
export type AskCardButton = { id: string; label: string; key?: string; tone?: "primary" | "default"; disabled?: boolean };
export type AskCardFace = { heading: string; subtitle?: string; subtitleKind?: "command"; buttons: AskCardButton[]; trouble?: string };
export type AskCardResult = { ok: true } | { ok: false; why: string };
export type AskCardRunResult = { ok: true; note: string } | { ok: false; why: string };
export type DiffReviewResult = { edited: true; diff: string } | { edited: false } | { error: string };
export type AskCardActivity = { title: string; detail: string; doneTitle: string; quiet?: true };
export type AskCardSession = { sessionId: string; cwd: string; worktree: string; named?: string };
export type AskCardContext = {
  sessionId: string;
  file: string;
  data: unknown;
  taskHome: string;
  session(): Promise<AskCardSession | undefined>;
  update(face?: AskCardFace): void;
  decline(): Promise<AskCardResult>;
  queueing?(): boolean;
  queue?(): Promise<AskCardResult>;
  complete(run: () => Promise<AskCardRunResult>, activity: AskCardActivity): Promise<AskCardResult>;
  openUrl(url: string): void;
  reviewDiff?(options: { content: string; name?: string; cwd?: string }): Promise<DiffReviewResult>;
  replyAndClose(text: string): Promise<AskCardResult>;
};
export type AskCardInstance = {
  face(): AskCardFace;
  press(buttonId: string): Promise<AskCardResult> | AskCardResult;
  dispose?(): void;
};

export type MergePr = { number: number; url: string; title: string; headRefOid: string; state: string; isDraft: boolean; mergeCommit?: { oid: string } | null };
export type Guarded = { ok: true; prs: MergePr[] } | { ok: false; why: string };
export type MergeReading = "reading" | "merging" | Guarded;
export type RunGh = (args: string[], cwd: string) => Promise<string>;
export type RunShell = (command: string, cwd: string) => Promise<{ code: number; output: string }>;
export type PrDiff = { label: string; url?: string; patch: string };

export const mergeUsage = "usage: passe pr merge <URL> [--squash|--merge|--rebase] [--after <URL>]... --message <file.md>";
const afterUsage = "usage: passe pr after [--remove] <URL> [<URL that must merge first>]...";

const prLink = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function ghBinary(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env.PASSE_GH || env.GH;
  if (named) return executable(named) ? named : undefined;
  const fromPath = (env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, "gh"));
  const candidates = [...fromPath, "/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"];
  return candidates.find(executable);
}

const defaultRunGh: RunGh = async (args, cwd) => {
  const gh = ghBinary();
  if (!gh) throw new Error("GitHub CLI (gh) is not installed.");
  const { stdout } = await exec(gh, args, { cwd, encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
  return stdout;
};

const defaultRunShell: RunShell = (command, cwd) => new Promise((done) => {
  const child = execFile("/bin/sh", ["-c", command], { cwd, encoding: "utf8", timeout: 10 * 60_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
    const output = `${stdout}${stderr}`.trim();
    done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, output: output || (error ? error.message : "") });
  });
  child.stdin?.end();
});

export function prLinks(text: string): string[] {
  return [...new Set(text.match(prLink) ?? [])];
}

export function commandOf(data: unknown): string | undefined {
  if (typeof data === "string") return data.trim() || undefined;
  if (data && typeof data === "object" && typeof (data as Record<string, unknown>).command === "string") {
    return ((data as Record<string, unknown>).command as string).trim() || undefined;
  }
  return undefined;
}

export function parseMergeArgs(args: string[]): { command: string; messageFile: string; after: string[] } {
  const rest: string[] = [];
  const after: string[] = [];
  let messageFile: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (token === "--after" || token.startsWith("--after=")) {
      const value = token === "--after" ? args[++i] : token.slice("--after=".length);
      if (!value) throw new Error(mergeUsage);
      after.push(linkOf(value).url);
    } else if (token === "--message" || token.startsWith("--message=")) {
      const value = token === "--message" ? args[++i] : token.slice("--message=".length);
      if (!value || messageFile !== undefined) throw new Error(mergeUsage);
      messageFile = value;
    } else {
      rest.push(token);
    }
  }
  if (messageFile === undefined || rest.length !== 1 || !rest[0]!.trim()) throw new Error(mergeUsage);
  return { command: rest[0]!.trim(), messageFile, after };
}

function isMergePr(pr: unknown): pr is MergePr {
  if (!pr || typeof pr !== "object") return false;
  const value = pr as Partial<MergePr>;
  return Number.isInteger(value.number) &&
    typeof value.url === "string" && value.url.startsWith("https://") &&
    typeof value.title === "string" &&
    typeof value.headRefOid === "string" && /^[a-f0-9]{40,64}$/.test(value.headRefOid) &&
    typeof value.state === "string" &&
    typeof value.isDraft === "boolean";
}

export async function readMergePr(cwd: string, run: RunGh = defaultRunGh, target?: string): Promise<MergePr> {
  const pr = JSON.parse(await run(["pr", "view", ...(target ? [target] : []), "--json", "number,url,title,headRefOid,state,isDraft,mergeCommit"], cwd));
  if (!isMergePr(pr)) throw new Error("GitHub returned an invalid pull request.");
  return pr;
}

const prNames = (prs: MergePr[]) => prs.map((pr) => `#${pr.number}`).join(", ");

export async function guardPrs(cwd: string, command: string, run: RunGh = defaultRunGh, machine?: string): Promise<Guarded> {
  const links = prLinks(command);
  if (machine && !links.length) {
    return { ok: false, why: `For sessions on ${machine}, include the full PR URL in the merge command, for example 'gh pr merge https://github.com/owner/repo/pull/7 --squash'.` };
  }
  try {
    const prs = await Promise.all((links.length ? links : [undefined]).map((target) => readMergePr(cwd, run, target)));
    return checkReady(prs);
  } catch (e) {
    return { ok: false, why: `The PR could not be read: ${e instanceof Error ? e.message : String(e)}` };
  }
}

function checkReady(prs: MergePr[]): Guarded {
  const closed = prs.filter((pr) => pr.state !== "OPEN" || pr.isDraft);
  if (closed.length) return { ok: false, why: `${prNames(closed)} ${closed.length === 1 ? "is" : "are"} not open and ready to merge.` };
  return { ok: true, prs };
}

export async function runMerge(
  cwd: string,
  command: string,
  guarded: MergePr[],
  run: RunGh = defaultRunGh,
  shell: RunShell = defaultRunShell,
  log?: MergeLog,
): Promise<AskCardRunResult> {
  const now = await Promise.all(guarded.map((pr) => readMergePr(cwd, run, pr.url)));
  const moved = now.filter((pr, i) => pr.headRefOid !== guarded[i]!.headRefOid);
  if (moved.length) return { ok: false, why: `${prNames(moved)} got new commits after the merge card opened, so the command did not run. Review them and ask again.` };
  if (now.some((pr, i) => pr.url.toLowerCase() !== guarded[i]!.url.toLowerCase())) {
    return { ok: false, why: "GitHub returned a different pull request. The command did not run." };
  }
  if (guarded.length && guarded.every((pr, i) => confirmed(pr, now[i]))) {
    return { ok: true, note: `${prNames(guarded)} already merged at the reviewed head. The command did not run.` };
  }
  const ready = checkReady(now);
  if (!ready.ok) return ready;
  let finish: ReturnType<typeof startMergeLog> | undefined;
  try {
    if (log) finish = startMergeLog(log, guarded);
  } catch {
    return { ok: false, why: "Could not save the merge request to the task log. The command did not run." };
  }
  const ran = await shell(command, cwd).catch(() => undefined);
  const after = await Promise.all(guarded.map(pr => readMergePr(cwd, run, pr.url).catch(() => undefined)));
  try {
    finish?.(after);
  } catch {
    return { ok: false, why: "The merge result could not be saved. Check GitHub before retrying." };
  }
  const unknown = guarded.filter((pr, i) => !confirmed(pr, after[i]));
  if (unknown.length) {
    const status = ran?.code ? `The merge command exited ${ran.code}. ` : "";
    return { ok: false, why: status + `Merge unconfirmed for ${prNames(unknown)}. Check the head and queue on GitHub before retrying.` };
  }
  if (ran?.code !== 0) {
    return { ok: false, why: `GitHub confirms ${prNames(guarded)} merged at the reviewed head. Do not retry the merge. Check the command for other unfinished steps.` };
  }
  return { ok: true, note: `${prNames(guarded)} merged.${ran.output ? `\n${ran.output}` : ""}` };
}

export async function readWaiting(cwd: string, home: string, urls: string[], run: RunGh = defaultRunGh): Promise<string | undefined> {
  const deps = dependenciesOf(home, urls);
  if (!deps.length) return undefined;
  return waitingFor(deps, async (url) => {
    const state = JSON.parse(await run(["pr", "view", url, "--json", "state"], cwd))?.state;
    if (typeof state !== "string") throw new Error("GitHub returned no state.");
    return state;
  });
}

export function mergePrUrls(reading: MergeReading, command?: string): string[] {
  if (typeof reading === "object" && reading.ok) return reading.prs.map((pr) => pr.url);
  return command ? prLinks(command) : [];
}

export function fenceFor(text: string): string {
  let longest = 2;
  for (const match of text.matchAll(/`+/g)) {
    if (match[0].length > longest) longest = match[0].length;
  }
  return "`".repeat(longest + 1);
}

export function formatDiffDocument(diffs: readonly PrDiff[]): string {
  return diffs.map((entry) => {
    const header = entry.url ? `# ${entry.label}\n\n${entry.url}` : `# ${entry.label}`;
    if (!entry.patch.trim()) return `${header}\n\n_No diff returned._\n`;
    const fence = fenceFor(entry.patch);
    const body = entry.patch.endsWith("\n") ? entry.patch : `${entry.patch}\n`;
    return `${header}\n\n${fence}diff\n${body}${fence}\n`;
  }).join("\n");
}

export async function readPrDiffs(
  cwd: string,
  command: string | undefined,
  reading: MergeReading,
  run: RunGh = defaultRunGh,
): Promise<PrDiff[]> {
  if (typeof reading === "object" && reading.ok && reading.prs.length) {
    return Promise.all(reading.prs.map(async (pr) => ({
      label: `PR #${pr.number}: ${pr.title}`,
      url: pr.url,
      patch: await run(["pr", "diff", pr.url], cwd),
    })));
  }
  const links = command ? prLinks(command) : [];
  if (links.length) {
    return Promise.all(links.map(async (url) => {
      const number = url.split("/").pop();
      return {
        label: number ? `PR #${number}` : "PR diff",
        url,
        patch: await run(["pr", "diff", url], cwd),
      };
    }));
  }
  return [{
    label: "PR diff",
    patch: await run(["pr", "diff"], cwd),
  }];
}

export function mergeFace(
  reading: MergeReading,
  command?: string,
  options: { diffing?: boolean; trouble?: string; canDiff?: boolean; canQueue?: boolean; waiting?: string } = {},
): AskCardFace {
  const urls = mergePrUrls(reading, command);
  const diffing = !!options.diffing;
  const heading = reading === "merging"
    ? "Merging…"
    : typeof reading === "object" && reading.ok
      ? reading.prs.length === 1
        ? `Merge PR #${reading.prs[0]!.number}? ${reading.prs[0]!.title}`
        : `Merge ${reading.prs.length} PRs? ${prNames(reading.prs)}`
      : "Merge PR?";
  const trouble = options.trouble ?? (typeof reading === "object" && !reading.ok ? reading.why : options.waiting);
  const cannotMerge = typeof reading === "string" || !reading.ok || diffing;
  const waiting = !!options.waiting && reading !== "merging";
  const merge: AskCardButton = {
    id: "merge",
    label: reading === "merging" ? "Merging…" : waiting ? "Check again" : "Merge",
    tone: waiting ? "default" : "primary",
    disabled: cannotMerge,
  };
  const buttons: AskCardButton[] = [
    merge,
    ...(options.canQueue ? [{ id: "queue", label: "Queue", disabled: reading === "merging" || diffing }] : []),
    { id: "not-yet", label: "Not yet", disabled: reading === "merging" },
    ...(options.canDiff === false ? [] : [{
      id: "diff",
      label: diffing ? "Diff…" : "Diff",
      disabled: reading === "merging" || diffing,
    }]),
    {
      id: "open",
      label: urls.length > 1 ? "Open PRs" : "Open PR",
      disabled: urls.length === 0,
    },
  ];
  return {
    heading,
    ...(command ? { subtitle: command, subtitleKind: "command" as const } : {}),
    buttons,
    ...(trouble && { trouble }),
  };
}

export function openMergeCard(
  ctx: AskCardContext,
  deps: { runGh?: RunGh; runShell?: RunShell } = {},
): AskCardInstance {
  const runGh = deps.runGh ?? defaultRunGh;
  const runShell = deps.runShell ?? defaultRunShell;
  const command = commandOf(ctx.data);
  const prs = (ctx.data as { prs?: unknown } | undefined)?.prs;
  let reading: MergeReading = !command
    ? { ok: false, why: "No merge command was provided." }
    : Array.isArray(prs) && prs.length && prs.every(isMergePr)
      ? checkReady(prs)
      : "reading";
  let diffing = false;
  let trouble: string | undefined;
  let waiting: string | undefined;
  let disposed = false;

  const refresh = () => {
    if (!disposed) ctx.update();
  };

  const canQueue = () => !!ctx.queue && (ctx.queueing?.() ?? true);

  const checkWaiting = async (cwd: string): Promise<string | undefined> => {
    const urls = mergePrUrls(reading, command);
    return urls.length ? readWaiting(cwd, ctx.taskHome, urls, runGh) : undefined;
  };

  if (command) {
    void (async () => {
      const session = await ctx.session();
      if (reading === "reading") {
        const next: Guarded = session ? await guardPrs(session.cwd, command, runGh) : { ok: false, why: "That session is gone." };
        if (disposed || reading === "merging") return;
        reading = next;
        refresh();
      }
      if (!session) return;
      const next = await checkWaiting(session.cwd).catch((e) => `The pull requests to merge first could not be checked: ${e instanceof Error ? e.message : String(e)}`);
      if (disposed || reading === "merging" || next === waiting) return;
      waiting = next;
      refresh();
    })();
  }

  return {
    face: () => mergeFace(reading, command, { diffing, trouble, canDiff: !!ctx.reviewDiff, canQueue: canQueue(), waiting }),
    dispose() {
      disposed = true;
    },
    async press(buttonId: string): Promise<AskCardResult> {
      if (reading === "merging") return { ok: false, why: "The merge command is still running." };
      if (buttonId === "not-yet") return ctx.decline();
      if (buttonId === "queue") {
        const queued = await ctx.queue?.() ?? { ok: false, why: "This Passe build cannot queue a card." };
        if (!queued.ok) refresh();
        return queued;
      }
      if (buttonId === "open") {
        const urls = mergePrUrls(reading, command);
        if (!urls.length) return { ok: false, why: "Passe has not read the PR yet." };
        for (const url of urls) ctx.openUrl(url);
        return { ok: true };
      }
      if (buttonId === "diff") {
        if (diffing) return { ok: true };
        const reviewDiff = ctx.reviewDiff;
        if (!reviewDiff) return { ok: false, why: "No installed plugin reviews diffs." };
        const session = await ctx.session();
        if (!session) return { ok: false, why: "That session is gone." };
        diffing = true;
        trouble = undefined;
        refresh();
        try {
          const diffs = await readPrDiffs(session.cwd, command, reading, runGh);
          const content = formatDiffDocument(diffs);
          const name = typeof reading === "object" && reading.ok && reading.prs.length === 1
            ? `pr-${reading.prs[0]!.number}-diff.md`
            : "pr-diff.md";
          const result = await reviewDiff({ content, name, cwd: session.cwd });
          if ("error" in result) {
            trouble = result.error;
            return { ok: false, why: result.error };
          }
          if (result.edited) {
            const replied = await ctx.replyAndClose(result.diff);
            if (!replied.ok) trouble = replied.why;
            return replied;
          }
          return { ok: true };
        } catch (e) {
          const why = `The PR diff could not be read: ${e instanceof Error ? e.message : String(e)}`;
          trouble = why;
          return { ok: false, why };
        } finally {
          diffing = false;
          refresh();
        }
      }
      if (buttonId === "merge") {
        if (!command || typeof reading === "string" || !reading.ok) {
          return { ok: false, why: (typeof reading === "object" && !reading.ok ? reading.why : undefined) || "There is no PR to merge." };
        }
        const session = await ctx.session();
        if (!session) {
          reading = { ok: false, why: "That session is gone." };
          refresh();
          return { ok: false, why: "That session is gone." };
        }
        const wasWaiting = waiting;
        try {
          waiting = await checkWaiting(session.cwd);
        } catch (e) {
          waiting = `The pull requests to merge first could not be checked: ${e instanceof Error ? e.message : String(e)}`;
        }
        if (waiting || wasWaiting) {
          trouble = undefined;
          refresh();
          return waiting ? { ok: false, why: waiting } : { ok: true };
        }
        if (typeof reading === "string" || !reading.ok) return { ok: false, why: "There is no PR to merge." };
        const prs = reading.prs;
        reading = "merging";
        trouble = undefined;
        refresh();
        const completed = await ctx.complete(
          async () => {
            try {
              const taskId = (ctx.data as { taskId?: string } | undefined)?.taskId;
              const log = taskId ? { home: ctx.taskHome, taskId } : undefined;
              return await runMerge(session.cwd, command, prs, runGh, runShell, log);
            } catch (e) {
              return { ok: false, why: `Merge did not complete; check GitHub before retrying: ${e instanceof Error ? e.message : String(e)}` };
            }
          },
          { title: "Merging", detail: command, doneTitle: "Merged", quiet: true },
        );
        if (!completed.ok) {
          trouble = completed.why;
          refresh();
        }
        return completed;
      }
      return { ok: false, why: `unknown merge card button "${buttonId}".` };
    },
  };
}

export const mergeCli = {
  name: "merge",
  summary: "ask the user to merge a pull request from a merge card",
  async run(args: string[], passe: PluginCliApi, runGh: RunGh = defaultRunGh): Promise<number> {
    if (args[0] === "--help") {
      console.log(mergeUsage);
      return 0;
    }
    const { command, messageFile, after } = parseMergeArgs(args);
    const message = readFileSync(resolve(messageFile), "utf8");
    if (!message.trim()) throw new Error(`${messageFile} is empty; say what the PR changes and why it is ready to merge.`);
    const owner = passe.caller();
    const { cwd, machine } = owner;
    const guarded = await guardPrs(cwd, command, runGh, machine);
    if (!guarded.ok) throw new Error(guarded.why);
    if (after.length) for (const pr of guarded.prs) recordAfter(passe.taskHome, "add", pr.url, after);
    recordLinks(passe.taskHome, owner, "attach", guarded.prs.map(pr => pr.url));
    return passe.ask({
      kind: "merge",
      message,
      data: { command, prs: guarded.prs, ...(owner.taskId && { taskId: owner.taskId }) },
      declinedText: "not yet",
    });
  },
};

export const askCard = {
  wakeOnAnswer: true,
  kind: "merge",
  open: (ctx: AskCardContext) => openMergeCard(ctx),
};

const usage = `passe pr <subcommand> [arguments]    Run a GitHub CLI PR operation
passe pr api <arguments>             Run a PR-related GitHub API request
passe pr attach <URL>...             Link existing PRs to this task
passe pr detach <URL>...             Remove links without closing PRs
passe pr links                       Print this task's PR URLs
passe pr after <URL> <URL>...        Keep the first PR's merge card waiting until the others merge
passe pr after <URL>                 Print the PRs that must merge before this one
passe pr after --remove <URL> <URL>... Stop waiting for those PRs
${mergeUsage}`;

type Invocation = { cwd: string; argv: string[] };
type Execute = (invocation: Invocation, capture: boolean) => Promise<{ code: number; stdout: string }>;

const execute: Execute = ({ cwd, argv: [bin, ...args] }, capture) => new Promise((resolve, reject) => {
  const child = spawn(bin!, args, { cwd, stdio: ["inherit", capture ? "pipe" : "inherit", "inherit"] });
  let stdout = "";
  child.stdout?.setEncoding("utf8").on("data", chunk => {
    process.stdout.write(chunk);
    stdout += chunk;
  });
  child.once("error", reject);
  child.once("close", code => resolve({ code: code ?? 1, stdout }));
});

function afterCli(args: string[], home: string): number {
  const remove = args[0] === "--remove";
  const [url, ...afters] = remove ? args.slice(1) : args;
  if (!url || (remove && !afters.length) || [url, ...afters].some(arg => arg.startsWith("-"))) throw new Error(afterUsage);
  if (!afters.length) {
    for (const dep of dependenciesOf(home, [linkOf(url).url])) console.log(dep.url);
    return 0;
  }
  recordAfter(home, remove ? "remove" : "add", url, afters);
  return 0;
}

export const prCli = {
  name: "pr",
  summary: "manage pull requests, task links and merge approvals",
  async run(args: string[], passe: PluginCliApi, run: Execute = execute): Promise<number> {
    const [operation, ...rest] = args;
    if (!operation || operation === "--help" || operation === "-h") {
      console.log(usage);
      return 0;
    }
    if (operation === "merge") {
      if (rest[0] === "--help" || rest[0] === "-h") return mergeCli.run(["--help"], passe);
      const [url, ...flags] = rest;
      if (!url) throw new Error(mergeUsage);
      const method = flags[0] && ["--squash", "--merge", "--rebase"].includes(flags[0]) ? " " + flags.shift() : "";
      return mergeCli.run(["gh pr merge " + linkOf(url).url + method, ...flags], passe);
    }
    if (operation === "after") return afterCli(rest, passe.taskHome);
    if (!/^[a-z][a-z-]*$/.test(operation)) throw new Error(usage);
    const owner = passe.caller();
    if (operation === "links") {
      if (rest.length) throw new Error(usage);
      for (const link of pullRequests(owner, passe.taskHome)) console.log(link.url);
      return 0;
    }
    if (operation === "attach" || operation === "detach") {
      if (!rest.length) throw new Error(usage);
      recordLinks(passe.taskHome, owner, operation, rest);
      return 0;
    }
    const ghArgs = operation === "api" ? args : ["pr", ...args];
    const command = passe.commandIn?.(owner.cwd, ["gh", ...ghArgs]) ?? { cwd: owner.cwd, argv: ["gh", ...ghArgs] };
    if (command.argv[0] === "gh") command.argv[0] = ghBinary() ?? "gh";
    const creating = operation === "create" && !rest.some(arg => ["--dry-run", "--web", "-w", "--help", "-h"].includes(arg));
    const { code, stdout } = await run(command, creating);
    if (!code && creating) {
      const url = stdout.trim().split("\n").at(-1)?.trim();
      try {
        recordLinks(passe.taskHome, owner, "attach", [url ?? ""]);
      } catch {
        throw new Error("GitHub reported success but the PR link was not saved. Check the created PR and run passe pr attach <URL>.");
      }
    }
    return code;
  },
};

export const cli = [prCli, mergeCli];
