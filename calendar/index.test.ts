import assert from "node:assert/strict";
import { dayAfter, describe, halves, parseArgs, report } from "./events.ts";
import { accessToken, listEvents, loginExpired, readableEvents, rpcAnswer, type Fetch } from "./google.ts";
import { calendarCli, type Run, type Settings } from "./index.ts";
import { login } from "./login.ts";

const zone = "Europe/Berlin";
const now = new Date("2026-12-23T23:30:00Z");
const query = { email: "a@example.com", from: "2026-12-24", until: "2026-12-24", timeZone: zone };

assert.deepEqual(parseArgs(["a@example.com"], zone, now), { kind: "events", ...query });
assert.deepEqual(parseArgs(["a@example.com", "--on=2026-12-28", "--until", "2027-01-04"], zone), { kind: "events", ...query, from: "2026-12-28", until: "2027-01-04" });
assert.deepEqual(parseArgs(["login"], zone), { kind: "login" });
assert.deepEqual(parseArgs(["--help"], zone), { kind: "help" });
for (const bad of [["someone"], ["a@example.com", "--on", "2026-02-30"], ["a@example.com", "--on"], ["a@example.com", "b@example.com"], ["a@example.com", "--on", "2026-12-24", "--until", "2026-12-23"]]) {
  assert.throws(() => parseArgs(bad, zone));
}
assert.equal(dayAfter("2026-12-31"), "2027-01-01");

assert.equal(describe({ summary: "Urlaub", eventType: "OUT_OF_OFFICE", start: { dateTime: "2026-12-24T08:00:00Z" }, end: { dateTime: "2026-12-28T17:00:00Z" } }, zone),
  "2026-12-24 09:00 to 2026-12-28 18:00 | out of office | Urlaub");
assert.equal(describe({ start: { date: "2026-12-24" }, end: { date: "2026-12-25" }, availability: "AVAILABILITY_FREE" }, zone), "2026-12-24 all day | event, free | (no title visible)");
assert.match(report([{ status: "cancelled" }], query), /No events\./);
assert.deepEqual(rpcAnswer("text/event-stream", 'event: message\ndata: {"id":1,"result":{}}\n\n'), { id: 1, result: {} });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asked: any[] = [];
const pages: Fetch = async (_url, init) => {
  const { arguments: args } = JSON.parse(String(init!.body)).params;
  asked.push(args);
  return json({ result: { structuredContent: args.pageToken ? { events: [{ summary: "two" }] } : { events: [{ summary: "one" }], nextPageToken: "next" } } });
};
assert.deepEqual((await listEvents("token", query, pages)).map(event => event.summary), ["one", "two"]);
assert.deepEqual([asked[0].calendarId, asked[0].startTime, asked[0].endTime, asked[1].pageToken], ["a@example.com", "2026-12-24T00:00:00", "2026-12-25T00:00:00", "next"]);
await assert.rejects(listEvents("token", query, async () => json({ result: { isError: true, content: [{ type: "text", text: "Not Found" }] } })), /Not Found/);

const week = { ...query, from: "2026-12-30", until: "2027-01-05" };
assert.deepEqual(halves(week).map(half => [half.from, half.until]), [["2026-12-30", "2027-01-02"], ["2027-01-03", "2027-01-05"]]);
assert.deepEqual(halves({ ...query, until: "2026-12-25" }).map(half => [half.from, half.until]), [["2026-12-24", "2026-12-24"], ["2026-12-25", "2026-12-25"]]);
const refusing: Fetch = async (_url, init) => {
  const { startTime, endTime } = JSON.parse(String(init!.body)).params.arguments;
  if (startTime < "2027-01-06" && endTime > "2027-01-05T00:00:00") return json({ result: { isError: true, content: [{ type: "text", text: "Cannot complete request because one or more events are restricted by DLP or grounding policies." }] } });
  return json({ result: { structuredContent: { events: [{ summary: "Urlaub", start: { date: "2026-12-30" }, end: { date: "2027-01-05" } }] } } });
};
const partial = await readableEvents("token", week, refusing);
assert.deepEqual(partial.blocked, ["2027-01-05"]);
assert.deepEqual(partial.events.map(event => event.summary), ["Urlaub"]);
assert.match(report(partial.events, week, partial.blocked), /Urlaub\n2027-01-05 \| not readable/);
assert.doesNotMatch(report([], week, ["2027-01-05"]), /No events/);
await assert.rejects(readableEvents("token", week, async () => json({ result: { isError: true, content: [{ type: "text", text: "Not Found" }] } })), /Not Found/);
await assert.rejects(accessToken({ clientId: "i", clientSecret: "s" }, "r", async () => json({ error: "invalid_grant" }, 400)), new RegExp(loginExpired));

let exchanged: URLSearchParams | undefined;
const refresh = await login({ clientId: "i", clientSecret: "s" }, async (_url, init) => {
  exchanged = init!.body as URLSearchParams;
  return json({ refresh_token: "lasting" });
}, url => {
  const page = new URL(url).searchParams;
  void fetch(`${page.get("redirect_uri")}/?state=wrong&code=stolen`).then(answer => {
    assert.equal(answer.status, 404);
    return fetch(`${page.get("redirect_uri")}/?state=${page.get("state")}&code=good`);
  });
});
assert.equal(refresh, "lasting");
assert.equal(exchanged?.get("code"), "good");

const settings: Settings = { hush: ["hush"], timeZone: zone, secrets: { clientId: "ID", clientSecret: "SECRET", refreshToken: "REFRESH" } };
const passe = {} as Parameters<ReturnType<typeof calendarCli>["run"]>[1];
const ran: string[][] = [];
const having = (...names: string[]): Run => async argv => {
  ran.push(argv);
  return { code: 0, out: argv[1] === "list" ? names.join("\n") : "" };
};
const command = (...names: string[]) => calendarCli(() => settings, having(...names));
await assert.rejects(async () => command("ID").run(["a@example.com"], passe), /no SECRET/);
await assert.rejects(async () => command("ID", "SECRET").run(["a@example.com"], passe), /calendar login/);
await assert.rejects(async () => command("ID", "SECRET", "REFRESH").run(["login"], passe), /already stored/);
assert.equal(await command("ID", "SECRET", "REFRESH").run(["a@example.com", "--on", "2026-12-24"], passe), 0);
assert.deepEqual(ran.at(-1)!.slice(0, 9), ["hush", "run", "-e", "CALENDAR_CLIENT_ID=ID", "-e", "CALENDAR_CLIENT_SECRET=SECRET", "-e", "CALENDAR_REFRESH_TOKEN=REFRESH", "--"]);
console.log("ok calendar");
