import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type AskCardActivity,
  type AskCardContext,
  type AskCardRunResult,
  type Draft,
  type PluginAskOptions,
  type Run,
  keepAttachment,
  makeCli,
  openSlackPostCard,
  parentOf,
  parseArgs,
  plainText,
  readSettings,
  slackPostFace,
  whereTo,
} from "./index.ts";

const slack = ["/bin/slack"];
const answers = (table: Record<string, unknown>): { run: Run; calls: { argv: string[]; input?: string }[] } => {
  const calls: { argv: string[]; input?: string }[] = [];
  const run: Run = async (argv, input) => {
    calls.push({ argv, ...(input !== undefined && { input }) });
    const key = argv.slice(1).join(" ");
    if (!(key in table)) return { code: 1, out: "", err: "slack: channel_not_found" };
    const said = table[key];
    return typeof said === "string" ? { code: 0, out: said, err: "" } : { code: 0, out: JSON.stringify(said), err: "" };
  };
  return { run, calls };
};

assert.throws(() => parseArgs(["--rules"]), /usage: passe slack-post/);
assert.deepEqual(parseArgs(["C123"]), { channel: "C123" });
assert.deepEqual(parseArgs(["C123", "1700000000.000100", "--file", "a.csv"]), { channel: "C123", thread: "1700000000.000100", file: "a.csv" });
assert.throws(() => parseArgs([]), /usage: passe slack-post/);
assert.throws(() => parseArgs(["#general"]), /not a Slack channel/);
assert.throws(() => parseArgs(["C123", "yesterday"]), /not a Slack message timestamp/);
assert.throws(() => parseArgs(["C123", "--file"]), /usage/);
assert.throws(() => parseArgs(["C123", "--force"]), /usage/);

assert.equal(plainText("See <https://example.com|the   feed> &amp; <https://example.com/raw>"), "See the feed & https://example.com/raw");
assert.equal(plainText("x".repeat(200)), `${"x".repeat(140)}…`);

{
  const { run } = answers({
    "channel C1": { channel: { name: "feed-alerts" } },
    "channel D1": { channel: { is_im: true, user: "U9" } },
    "user U9": { user: { real_name: "Marvin" } },
  });
  assert.equal(await whereTo(slack, run, "C1"), "#feed-alerts");
  assert.equal(await whereTo(slack, run, "D1"), "@Marvin");
  assert.equal(await whereTo(slack, run, "U9"), "@Marvin");
  assert.equal(await whereTo(slack, run, "C404"), "C404");
}

{
  const { run } = answers({
    "replies C1 1700000000.000100 --limit 1": { messages: [{ ts: "1700000000.000100", user: "U9", text: "Is the <https://x|feed> up?" }] },
    "user U9": { user: { profile: { display_name: "marv" } } },
  });
  assert.deepEqual(await parentOf(slack, run, "C1", "1700000000.000100"), { sender: "marv", text: "Is the feed up?" });
  assert.equal(await parentOf(slack, run, "C1", "1700000000.000200"), undefined);
}

const draft: Draft = { channel: "C1", thread: "1700000000.000100", where: "#feed-alerts", parent: { sender: "Marvin", text: "Is it up?" }, text: "Der Feed läuft wieder." };
{
  const face = slackPostFace(draft);
  assert.equal(face.heading, "Reply in thread · #feed-alerts");
  assert.equal(face.subtitle, "Marvin: Is it up?");
  assert.deepEqual(face.buttons.map(({ id, label }) => [id, label]), [["send", "Send"], ["skip", "Skip"], ["cancel", "Reject"]]);
  const withFile = slackPostFace({ channel: "C1", where: "#x", text: "hi", file: { path: "/f/a.csv", name: "a.csv", bytes: 2048 } });
  assert.equal(withFile.heading, "New message · #x");
  assert.equal(withFile.subtitle, "attaches a.csv (2 KB)");
}

function card(shown: string | undefined, data: unknown = draft) {
  const events: string[] = [];
  const ran: AskCardRunResult[] = [];
  const activities: AskCardActivity[] = [];
  const ctx: AskCardContext = {
    data,
    update: () => events.push("update"),
    replyAndClose: async (text) => { events.push(text); return { ok: true }; },
    decline: async () => { events.push("decline"); return { ok: true }; },
    complete: async (run, activity) => { events.push("complete"); activities.push(activity); ran.push(await run()); return { ok: true }; },
    text: async () => shown,
  };
  return { ctx, events, ran, activities };
}

{
  const { run, calls } = answers({ "post C1 1700000000.000100": "https://example.slack.com/p1\n" });
  const { ctx, events, ran, activities } = card("Der Feed läuft wieder.\n");
  const instance = openSlackPostCard(ctx, () => ({ slack }), run);
  assert.deepEqual(await instance.press("send"), { ok: true });
  assert.deepEqual(events, ["complete"]);
  assert.deepEqual(ran, [{ ok: true, note: "https://example.slack.com/p1" }]);
  assert.equal(activities[0]?.quiet, true);
  assert.deepEqual(calls, [{ argv: ["/bin/slack", "post", "C1", "1700000000.000100"], input: "Der Feed läuft wieder.\n" }]);
}

{
  const { run, calls } = answers({});
  const { ctx, events } = card("Der Feed läuft wieder!");
  const instance = openSlackPostCard(ctx, () => ({ slack }), run);
  assert.deepEqual(await instance.press("send"), { ok: true });
  assert.deepEqual(events, ["Draft edited. Nothing was sent. Review the edited text below before resubmitting.\n\nDer Feed läuft wieder!"]);
  assert.equal(calls.length, 0);
}

{
  const { run, calls } = answers({});
  const { ctx, events } = card(undefined);
  const instance = openSlackPostCard(ctx, () => ({ slack }), run);
  const pressed = await instance.press("send");
  assert.equal(pressed.ok, false);
  assert.deepEqual(events, ["update"]);
  assert.match(instance.face().trouble ?? "", /nothing was sent/);
  assert.equal(calls.length, 0);
}

for (const [button, shown, reply] of [
  ["skip", "edited draft", "Skipped. No Slack post needed. Continue the task."],
  ["cancel", "Der Feed läuft wieder.", "Draft rejected. Nothing was sent. Wait for feedback before trying again."],
  ["cancel", undefined, "Draft rejected. Nothing was sent. Wait for feedback before trying again."],
  ["cancel", "Bitte kürzer.", "Draft edited. Nothing was sent. Review the edited text below before resubmitting.\n\nBitte kürzer."],
] as const) {
  const { run, calls } = answers({});
  const { ctx, events } = card(shown);
  const instance = openSlackPostCard(ctx, () => ({ slack }), run);
  assert.deepEqual(await instance.press(button), { ok: true });
  assert.deepEqual(events, [reply]);
  assert.equal(calls.length, 0);
}

{
  const { ctx, ran } = card("hi", { channel: "C1", where: "#x", text: "hi", file: { path: "/f/a.csv", name: "a.csv", bytes: 3 } });
  const { run, calls } = answers({});
  const instance = openSlackPostCard(ctx, () => ({ slack }), run);
  await instance.press("send");
  assert.deepEqual(calls[0]!.argv, ["/bin/slack", "post", "C1", "--file", "/f/a.csv"]);
  assert.equal(ran[0]!.ok, false);
  assert.match(ran[0]!.ok ? "" : ran[0]!.why, /channel_not_found/);
}

{
  const { ctx, events } = card("hi", { nothing: true });
  const instance = openSlackPostCard(ctx, () => ({ slack }), answers({}).run);
  assert.equal((await instance.press("send")).ok, false);
  assert.deepEqual(await instance.press("cancel"), { ok: true });
  assert.deepEqual(events, ["Draft rejected. Nothing was sent. Wait for feedback before trying again."]);
}

const dir = mkdtempSync(join(tmpdir(), "slack-post-test-"));
try {
  const config = join(dir, "plugin.json");
  writeFileSync(config, JSON.stringify({ slack: ["~/bin/slack", "--quiet"] }));
  const read = readSettings(new URL(`file://${config}`));
  assert.ok(read.slack[0]!.endsWith("/bin/slack") && !read.slack[0]!.startsWith("~"));
  assert.equal(read.slack[1], "--quiet");
  writeFileSync(config, "{");
  assert.throws(() => readSettings(new URL(`file://${config}`)), /Cannot read slack-post\/plugin.json/);

  writeFileSync(join(dir, "list.csv"), "a,b\n");
  writeFileSync(join(dir, "empty.csv"), "");
  const kept = keepAttachment(join(dir, "home"), join(dir, "list.csv"));
  assert.equal(kept.name, "list.csv");
  assert.equal(kept.bytes, 4);
  assert.ok(kept.path.startsWith(join(dir, "home", "slack-post-files")));
  assert.equal(readFileSync(kept.path, "utf8"), "a,b\n");
  assert.throws(() => keepAttachment(join(dir, "home"), join(dir, "empty.csv")), /empty file/);
  assert.throws(() => keepAttachment(join(dir, "home"), join(dir, "missing.csv")), /cannot read/);

  const asked: PluginAskOptions[] = [];
  const passe = { taskHome: join(dir, "home"), caller: () => ({ cwd: dir }), ask: async (options: PluginAskOptions) => { asked.push(options); return 0; } };
  const { run } = answers({
    "channel C1": { channel: { name: "feed-alerts" } },
    "replies C1 1700000000.000100 --limit 1": { messages: [{ ts: "1700000000.000100", username: "bot", text: "Alert" }] },
  });
  const cli = makeCli(() => ({ slack }), run, () => "  Der Feed läuft wieder.\n\n");
  assert.equal(await cli.run(["C1", "1700000000.000100"], passe), 0);
  assert.deepEqual(asked, [{
    kind: "slack-post",
    message: "Der Feed läuft wieder.",
    data: { channel: "C1", thread: "1700000000.000100", where: "#feed-alerts", text: "Der Feed läuft wieder.", parent: { sender: "bot", text: "Alert" } },
    declinedText: "not sent",
  }]);

  await assert.rejects(makeCli(() => ({ slack }), run, () => " \n").run(["C1"], passe), /draft is empty/);
  await assert.rejects(makeCli(() => ({ slack: [] }), run, () => "hi").run(["C1"], passe), /Set slack/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("slack-post ok");
