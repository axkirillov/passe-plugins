import type { CalendarEvent, Query } from "./events.ts";
import { dayAfter, halves } from "./events.ts";

export type Client = { clientId: string; clientSecret: string };
export type Fetch = typeof fetch;
export class PolicyRefusal extends Error {}

const endpoint = "https://calendarmcp.googleapis.com/mcp/v1";
const tokenEndpoint = "https://oauth2.googleapis.com/token";
const patience = 30_000;
const eventTypes = ["DEFAULT", "OUT_OF_OFFICE", "FOCUS_TIME", "WORKING_LOCATION"];

export const scope = "https://www.googleapis.com/auth/calendar.events.readonly";
export const loginExpired = "Google no longer accepts the saved calendar login.";

export async function tokens(form: Record<string, string>, io: Fetch = fetch): Promise<Record<string, unknown>> {
  const answer = await io(tokenEndpoint, { method: "POST", body: new URLSearchParams(form), signal: AbortSignal.timeout(patience) });
  const body = await answer.json().catch(() => ({})) as Record<string, unknown>;
  if (answer.ok) return body;
  if (body.error === "invalid_grant" && form.grant_type === "refresh_token") throw new Error(loginExpired);
  throw new Error(`Google refused the token request: ${String(body.error_description ?? body.error ?? answer.status)}`);
}

export async function accessToken(client: Client, refreshToken: string, io: Fetch = fetch): Promise<string> {
  const { access_token: token } = await tokens({
    grant_type: "refresh_token", client_id: client.clientId, client_secret: client.clientSecret, refresh_token: refreshToken,
  }, io);
  if (typeof token !== "string") throw new Error("Google returned no access token.");
  return token;
}

export function rpcAnswer(type: string, text: string): any {
  if (!type.includes("text/event-stream")) return JSON.parse(text);
  const messages = text.split(/\r?\n\r?\n/).map(block => block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n"));
  const answer = messages.filter(Boolean).map(message => JSON.parse(message)).find(message => "result" in message || "error" in message);
  if (!answer) throw new Error("Google Calendar sent no answer.");
  return answer;
}

async function callTool(token: string, name: string, args: object, io: Fetch): Promise<any> {
  const answer = await io(endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    signal: AbortSignal.timeout(patience),
  });
  const text = await answer.text();
  let body: any;
  try { body = rpcAnswer(answer.headers.get("content-type") ?? "", text); }
  catch { throw new Error(`Google Calendar answered ${answer.status} without a readable result.`); }
  const said = body.result?.content?.find((part: any) => part.type === "text")?.text;
  if (body.error || body.result?.isError || !answer.ok) {
    const reason = `Google Calendar: ${body.error?.message ?? said ?? answer.status}`;
    throw /restricted by DLP/i.test(reason) ? new PolicyRefusal(reason) : new Error(reason);
  }
  if (body.result?.structuredContent) return body.result.structuredContent;
  if (typeof said !== "string") throw new Error("Google Calendar sent an empty result.");
  return JSON.parse(said);
}

export async function listEvents(token: string, query: Query, io: Fetch = fetch): Promise<CalendarEvent[]> {
  const events: CalendarEvent[] = [];
  let pageToken: string | undefined;
  do {
    const page = await callTool(token, "list_events", {
      calendarId: query.email,
      startTime: `${query.from}T00:00:00`,
      endTime: `${dayAfter(query.until)}T00:00:00`,
      timeZone: query.timeZone,
      eventType: eventTypes,
      orderBy: "startTime",
      pageSize: 250,
      ...(pageToken && { pageToken }),
    }, io);
    events.push(...(page.events ?? []));
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  return events;
}

export async function readableEvents(token: string, query: Query, io: Fetch = fetch): Promise<{ events: CalendarEvent[]; blocked: string[] }> {
  try {
    return { events: await listEvents(token, query, io), blocked: [] };
  } catch (error) {
    if (!(error instanceof PolicyRefusal)) throw error;
    if (query.from === query.until) return { events: [], blocked: [query.from] };
    const [earlier, later] = halves(query);
    const first = await readableEvents(token, earlier, io);
    const second = await readableEvents(token, later, io);
    const seen = new Set(first.events.map(event => JSON.stringify(event)));
    return {
      events: [...first.events, ...second.events.filter(event => !seen.has(JSON.stringify(event)))],
      blocked: [...first.blocked, ...second.blocked],
    };
  }
}
