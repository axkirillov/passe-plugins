export type Moment = { date?: string; dateTime?: string };
export type CalendarEvent = { summary?: string; start?: Moment; end?: Moment; eventType?: string; status?: string; availability?: string };
export type Query = { email: string; from: string; until: string; timeZone: string };
export type Asked = { kind: "help" } | { kind: "login" } | ({ kind: "events" } & Query);

export const usage = "usage: passe calendar <email> [--on YYYY-MM-DD] [--until YYYY-MM-DD], or passe calendar login";

export function isDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(text);
}

export function dayAfter(day: string): string {
  const next = new Date(`${day}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export function halves(query: Query): [Query, Query] {
  const [first, last] = [Date.parse(`${query.from}T00:00:00Z`), Date.parse(`${query.until}T00:00:00Z`)];
  const middle = new Date(first + Math.floor((last - first) / 86_400_000 / 2) * 86_400_000).toISOString().slice(0, 10);
  return [{ ...query, until: middle }, { ...query, from: dayAfter(middle) }];
}

export function dayIn(timeZone: string, at: Date): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(at).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function timeIn(timeZone: string, at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

export function parseArgs(args: string[], timeZone: string, now = new Date()): Asked {
  if (args.includes("--help") || args.length === 0) return { kind: "help" };
  if (args.length === 1 && args[0] === "login") return { kind: "login" };
  let email: string | undefined;
  const days: Record<string, string> = {};
  for (let index = 0; index < args.length; index++) {
    const [name, inline] = args[index]!.split("=", 2) as [string, string | undefined];
    if (name === "--on" || name === "--until") {
      const day = inline ?? args[++index];
      if (!day || !isDay(day)) throw new Error(`${name} needs a day such as 2026-12-23. ${usage}`);
      days[name] = day;
    } else if (!email && /^[^@\s-][^@\s]*@[^@\s]+$/.test(name)) email = args[index]!;
    else throw new Error(usage);
  }
  if (!email) throw new Error(usage);
  const from = days["--on"] ?? dayIn(timeZone, now);
  const until = days["--until"] ?? from;
  if (until < from) throw new Error("--until must not be before the first day.");
  return { kind: "events", email, from, until, timeZone };
}

const kinds: Record<string, string> = {
  OUT_OF_OFFICE: "out of office",
  FOCUS_TIME: "focus time",
  WORKING_LOCATION: "working location",
};

function when({ start, end }: CalendarEvent, timeZone: string): string {
  if (start?.date) {
    const next = end?.date ?? dayAfter(start.date);
    return next <= dayAfter(start.date) ? `${start.date} all day` : `${start.date} until ${next}, all day`;
  }
  if (!start?.dateTime || !end?.dateTime) return "unknown time";
  const [from, to] = [new Date(start.dateTime), new Date(end.dateTime)];
  const [firstDay, lastDay] = [dayIn(timeZone, from), dayIn(timeZone, to)];
  return `${firstDay} ${timeIn(timeZone, from)} to ${lastDay === firstDay ? "" : `${lastDay} `}${timeIn(timeZone, to)}`;
}

export function describe(event: CalendarEvent, timeZone: string): string {
  const notes = [
    kinds[event.eventType ?? ""] ?? "event",
    ...(event.status === "tentative" ? ["tentative"] : []),
    ...(event.availability === "AVAILABILITY_FREE" ? ["free"] : []),
  ];
  return `${when(event, timeZone)} | ${notes.join(", ")} | ${event.summary?.replace(/\s+/g, " ").trim() || "(no title visible)"}`;
}

export function report(events: CalendarEvent[], query: Query, blocked: string[] = []): string {
  const span = query.from === query.until ? query.from : `${query.from} to ${query.until}`;
  const shown = events.filter(event => event.status !== "cancelled");
  const refused = blocked.map(day => `${day} | not readable: Google blocks this day because of a data policy`);
  const lines = [...shown.map(event => describe(event, query.timeZone)), ...refused];
  return [`${query.email}, ${span} (${query.timeZone})`, ...(lines.length ? lines : ["No events."])].join("\n");
}
