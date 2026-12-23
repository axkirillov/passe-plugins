import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";

export type PluginAskOptions = { kind: string; message: string; data?: unknown; declinedText?: string };
export type PluginCliApi = { taskHome: string; caller(): { cwd: string; machine?: string }; ask(options: PluginAskOptions): Promise<number> };
export type AskCardButton = { id: string; label: string; key?: string; tone?: "primary" | "default"; disabled?: boolean };
export type AskCardFace = { heading: string; subtitle?: string; buttons: AskCardButton[]; trouble?: string };
export type AskCardResult = { ok: true } | { ok: false; why: string };
export type AskCardRunResult = { ok: true; note: string } | { ok: false; why: string };
export type AskCardActivity = { title: string; detail: string; doneTitle: string; quiet?: true };
export type AskCardContext = {
  data: unknown;
  update(face?: AskCardFace): void;
  replyAndClose(text: string): Promise<AskCardResult>;
  decline(): Promise<AskCardResult>;
  complete(run: () => Promise<AskCardRunResult>, activity: AskCardActivity): Promise<AskCardResult>;
  text(): Promise<string | undefined>;
};

export type Settings = { slack: string[]; rules: string };
export type Attachment = { path: string; name: string; bytes: number };
export type Parent = { sender: string; text: string };
export type Draft = { channel: string; thread?: string; where: string; parent?: Parent; file?: Attachment; text: string };
export type Run = (argv: string[], input?: string) => Promise<{ code: number; out: string; err: string }>;

const usage = "usage: passe slack-post CHANNEL [THREAD_TS] [--file PATH] < message, or passe slack-post --rules";

const expandHome = (path: string) => (path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);

export function readSettings(file: URL = new URL("./plugin.json", import.meta.url)): Settings {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error("Cannot read slack-post/plugin.json as JSON.");
  }
  const data = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const slack = Array.isArray(data.slack) && data.slack.every((part) => typeof part === "string") ? (data.slack as string[]) : [];
  const rules = typeof data.rules === "string" ? data.rules : "";
  return { slack: slack.map((part, index) => (index === 0 ? expandHome(part) : part)), rules };
}

function toolPath(env: NodeJS.ProcessEnv = process.env): string {
  const extra = ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local", "bin"), "/usr/bin", "/bin"];
  const have = (env.PATH ?? "").split(delimiter).filter(Boolean);
  return [...have, ...extra.filter((dir) => !have.includes(dir))].join(delimiter);
}

export const defaultRun: Run = (argv, input) =>
  new Promise((done) => {
    const child = spawn(argv[0]!, argv.slice(1), { cwd: homedir(), env: { ...process.env, PATH: toolPath() }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { out += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { err += chunk; });
    child.once("error", (e) => done({ code: 127, out, err: e.message }));
    child.once("close", (code) => done({ code: code ?? 1, out, err }));
    child.stdin.end(input ?? "");
  });

export function parseArgs(args: string[]): { rules: true } | { rules: false; channel: string; thread?: string; file?: string } {
  if (args.length === 1 && args[0] === "--rules") return { rules: true };
  const positional: string[] = [];
  let file: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "--file") {
      file = args[++index];
      if (!file) throw new Error(usage);
    } else if (arg.startsWith("-")) {
      throw new Error(usage);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length < 1 || positional.length > 2) throw new Error(usage);
  const [channel, thread] = positional as [string, string | undefined];
  if (!/^[CDGUW][A-Z0-9]+$/.test(channel)) throw new Error(`${channel} is not a Slack channel or user ID. ${usage}`);
  if (thread !== undefined && !/^\d+\.\d+$/.test(thread)) throw new Error(`${thread} is not a Slack message timestamp. ${usage}`);
  return { rules: false, channel, ...(thread && { thread }), ...(file && { file }) };
}

async function lookup(slack: string[], run: Run, args: string[]): Promise<any> {
  if (!slack.length) return undefined;
  const said = await run([...slack, ...args]);
  if (said.code !== 0) return undefined;
  try {
    return JSON.parse(said.out);
  } catch {
    return undefined;
  }
}

async function userName(slack: string[], run: Run, id: string): Promise<string> {
  const user = (await lookup(slack, run, ["user", id]))?.user;
  const names = [user?.real_name, user?.profile?.display_name, user?.name];
  return names.find((name): name is string => typeof name === "string" && name.length > 0) ?? id;
}

export async function whereTo(slack: string[], run: Run, channel: string): Promise<string> {
  if (/^[UW]/.test(channel)) return `@${await userName(slack, run, channel)}`;
  const info = (await lookup(slack, run, ["channel", channel]))?.channel;
  if (info?.is_im && typeof info.user === "string") return `@${await userName(slack, run, info.user)}`;
  if (typeof info?.name === "string" && info.name) return `#${info.name}`;
  return channel;
}

export function plainText(text: string): string {
  const flat = text
    .replace(/<([^<>|]+)\|([^<>]+)>/g, "$2")
    .replace(/<([^<>]+)>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > 140 ? `${flat.slice(0, 140).trimEnd()}…` : flat;
}

export async function parentOf(slack: string[], run: Run, channel: string, thread: string): Promise<Parent | undefined> {
  const said = await lookup(slack, run, ["replies", channel, thread, "--limit", "1"]);
  const messages: any[] = Array.isArray(said?.messages) ? said.messages : [];
  const found = messages.find((message) => message?.ts === thread);
  if (!found) return undefined;
  const text = plainText(typeof found.text === "string" ? found.text : "");
  if (!text) return undefined;
  const sender = typeof found.user === "string" ? await userName(slack, run, found.user) : typeof found.username === "string" ? found.username : "";
  return { sender, text };
}

export function keepAttachment(taskHome: string, path: string): Attachment {
  const source = resolve(path);
  let bytes: number;
  try {
    const stat = statSync(source);
    if (!stat.isFile()) throw new Error();
    bytes = stat.size;
  } catch {
    throw new Error(`cannot read the file ${path}.`);
  }
  if (!bytes) throw new Error(`cannot attach the empty file ${path}.`);
  const dir = join(taskHome, "slack-post-files");
  mkdirSync(dir, { recursive: true });
  const kept = join(mkdtempSync(join(dir, "file-")), basename(source));
  copyFileSync(source, kept);
  return { path: kept, name: basename(source), bytes };
}

export function draftOf(data: unknown): Draft | undefined {
  if (!data || typeof data !== "object") return undefined;
  const d = data as Record<string, unknown>;
  if (typeof d.channel !== "string" || typeof d.where !== "string" || typeof d.text !== "string") return undefined;
  return d as unknown as Draft;
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function slackPostFace(draft: Draft, trouble?: string): AskCardFace {
  const notes = [
    draft.parent && (draft.parent.sender ? `${draft.parent.sender}: ${draft.parent.text}` : draft.parent.text),
    draft.file && `attaches ${draft.file.name} (${size(draft.file.bytes)})`,
  ].filter((note): note is string => !!note);
  return {
    heading: `${draft.thread ? "Reply in thread" : "New message"} · ${draft.where}`,
    ...(notes.length && { subtitle: notes.join(" · ") }),
    buttons: [
      { id: "send", label: "Send", tone: "primary" },
      { id: "skip", label: "Skip" },
      { id: "cancel", label: "Reject" },
    ],
    ...(trouble && { trouble }),
  };
}

export function postArgs(draft: Draft): string[] {
  return ["post", draft.channel, ...(draft.thread ? [draft.thread] : []), ...(draft.file ? ["--file", draft.file.path] : [])];
}

export async function postDraft(slack: string[], run: Run, draft: Draft): Promise<AskCardRunResult> {
  const said = await run([...slack, ...postArgs(draft)], `${draft.text.trim()}\n`);
  if (said.code !== 0) return { ok: false, why: said.err.trim() || said.out.trim() || `slack post exited ${said.code}; check Slack before you try again.` };
  return { ok: true, note: said.out.trim() || "posted" };
}

const sameText = (a: string, b: string) => a.trim() === b.trim();

export function openSlackPostCard(ctx: AskCardContext, settings: () => Settings = () => readSettings(), run: Run = defaultRun) {
  const draft = draftOf(ctx.data);
  let trouble: string | undefined = draft ? undefined : "This card has no draft to send.";
  let busy = false;
  const face = () =>
    draft ? slackPostFace(draft, trouble) : { heading: "Slack post", buttons: [{ id: "cancel", label: "Reject" }], ...(trouble && { trouble }) };
  const show = () => ctx.update(face());
  return {
    face,
    async press(buttonId: string): Promise<AskCardResult> {
      if (busy) return { ok: true };
      busy = true;
      try {
        if (buttonId === "skip" && draft) return await ctx.replyAndClose("Skipped. No Slack post needed. Continue the task.");
        if (buttonId === "cancel") {
          const shown = draft ? await ctx.text() : undefined;
          if (draft && shown !== undefined && !sameText(shown, draft.text)) return await ctx.decline();
          return await ctx.replyAndClose("Draft rejected. Nothing was sent. Wait for feedback before trying again.");
        }
        if (buttonId !== "send") return { ok: false, why: `unknown slack-post button "${buttonId}".` };
        if (!draft) return { ok: false, why: "This card has no draft to send." };
        const shown = await ctx.text();
        if (shown === undefined) {
          trouble = "Passe cannot read the draft on screen, so nothing was sent. Update Relay and Passe.";
          show();
          return { ok: false, why: trouble };
        }
        if (!sameText(shown, draft.text)) return ctx.decline();
        const { slack } = settings();
        if (!slack.length) {
          trouble = "Set slack in slack-post/plugin.json to the Slack CLI command; nothing was sent.";
          show();
          return { ok: false, why: trouble };
        }
        return await ctx.complete(() => postDraft(slack, run, draft), {
          title: "Posting to Slack",
          detail: draft.where,
          doneTitle: "Posted to Slack",
          quiet: true,
        });
      } finally {
        busy = false;
      }
    },
  };
}

export function makeCli(settings: () => Settings = () => readSettings(), run: Run = defaultRun, readDraft: () => string = () => readFileSync(0, "utf8")) {
  return {
    name: "slack-post",
    summary: "show a Slack draft on a card and post it only when the user sends it unchanged",
    async run(args: string[], passe: PluginCliApi): Promise<number> {
      const parsed = parseArgs(args);
      const { slack, rules } = settings();
      if (parsed.rules) {
        process.stdout.write(rules.trim() ? `${rules.trim()}\n` : "No drafting rules are configured in slack-post/plugin.json.\n");
        return 0;
      }
      if (!slack.length) throw new Error("Set slack in slack-post/plugin.json to the Slack CLI command.");
      const text = readDraft();
      if (!text.trim()) throw new Error(`the draft is empty. ${usage}`);
      const draft: Draft = {
        channel: parsed.channel,
        ...(parsed.thread && { thread: parsed.thread }),
        where: await whereTo(slack, run, parsed.channel),
        text: text.trim(),
      };
      if (parsed.thread) {
        const parent = await parentOf(slack, run, parsed.channel, parsed.thread);
        if (parent) draft.parent = parent;
      }
      if (parsed.file) draft.file = keepAttachment(passe.taskHome, resolve(process.cwd(), parsed.file));
      return passe.ask({ kind: "slack-post", message: draft.text, data: draft, declinedText: "not sent" });
    },
  };
}

export const cli = makeCli();

export const askCard = {
  kind: "slack-post",
  open: (ctx: AskCardContext) => openSlackPostCard(ctx),
};
