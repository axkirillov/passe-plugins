import type { WaitingApi, WaitingSession, WaitingSession as Session, SendLater, Result, LineContribution, WakeCondition } from "passe/plugin-api";
import { outcomeOf } from "./history.ts";

type Lines = Pick<WaitingApi, "leaveLines">;
export const assumedCacheLifeMs = 60 * 60_000;
const longCacheRelayParkRatio = 0.8;
export function relayParkMessage(passe: Lines): string {
  return [
    "This session is being parked.",
    "The window stays open, and the user's answer starts the next session.",
    ...passe.leaveLines(),
    "Run `passe park --message <file.md>` as your last action.",
  ].join(" ");
}

export function askToParkOnRelay(passe: WaitingApi, session: WaitingSession, round: string, send: SendLater): Promise<Result> {
  return passe.askThisToStop(session, {
    how: "wait", verb: "park", requestId: round, message: relayParkMessage(passe),
    wake: { relay: round, ...(session.request?.document ? { document: session.request.document } : {}) },
    asked: "is writing its handoff, then it stops; its relay window stays open.",
    step: { label: "Parking", doing: "writing its handoff, then it stops", menu: "Parking — waiting for its note." },
  }, send);
}

function answerFor(round: string, document: string): string {
  const outcome = outcomeOf(round);
  const parkedOn = ` It was parked while it waited for the user's answer in the relay window ${document}.`;
  if (outcome.kind !== "answered") return `${parkedOn} The user woke it before answering; the window may still be open.`;
  if (outcome.patch === undefined) return `${parkedOn} The user accepted the document unchanged.`;
  return `${parkedOn} The user answered; their edits, also in ${outcome.dir}/diff.patch:\n\n${outcome.patch}`;
}

export function relayParkDelay(session: Session): number {
  const life = session.cacheLifeMs ?? assumedCacheLifeMs;
  return life >= assumedCacheLifeMs ? Math.round(life * longCacheRelayParkRatio) : life / 2;
}

export async function parkOnUnansweredRelay(passe: WaitingApi, session: Session, asked: Set<string>, send: SendLater, now = Date.now()): Promise<boolean> {
  if (session.request?.hasDoneAsk) return false;
  const round = session.request?.round;
  const idleSince = session.statusUpdatedAt;
  if (!session.address || !round || session.status !== "idle" || idleSince === undefined || now - idleSince < relayParkDelay(session)) return false;
  if (session.handingOff || session.moving || session.restarting || session.parking || session.scheduling || session.archiving || session.closing) return false;
  if (asked.has(round)) return false;
  const done = await askToParkOnRelay(passe, session, round, send);
  if (!done.ok) throw new Error(done.why);
  asked.add(round);
  return true;
}

type ReplyWake = { relay: string; document?: string };

function wake(value: unknown): ReplyWake {
  return value as ReplyWake;
}

export const wakeCondition: WakeCondition = {
  matches(value) {
    const id = (value as ReplyWake | null)?.relay;
    return typeof id === "string" && /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(id);
  },
  status(record) {
    const result = outcomeOf(wake(record.wake).relay);
    return result.kind === "answered" ? "ready" : result.kind === "closed" ? "cancel" : "waiting";
  },
  row(record) {
    const { document, relay } = wake(record.wake);
    return record.readyAt === undefined ? `waits for your answer in the relay window ${document ?? relay}` : `ready to wake: you answered the relay window ${document ?? relay}`;
  },
  why: () => "you answered its relay window",
  stopped: () => "is parked; the relay window stays open, and answering it starts the next session",
  message(record) {
    const { document, relay } = wake(record.wake);
    return answerFor(relay, document ?? relay);
  },
  abandoned(record, live) {
    const { relay } = wake(record.wake);
    if (live.request?.round !== undefined) return live.request.round !== relay;
    return !live.request && live.status === "idle" && outcomeOf(relay).kind !== "open";
  },
  immediate: true,
  offer: parkOnUnansweredRelay,
};

export const lineContribution: LineContribution = {
  groups(view) {
    const rows = view.sessions.filter(s => s.bucket === "needsYou" && s.request?.round)
      .map(s => ({ kind: "session" as const, id: s.sessionId }));
    return [{ id: "relay", title: "relay", empty: "nothing on a relay", leaveWhenEmpty: true, rows }];
  },
  sender(screen) {
    if (screen.card || !screen.document) return;
    const folder = !screen.sessionId && screen.task?.split("/").filter(Boolean).pop();
    return { label: `showing ${screen.document}${folder ? " from " + folder : ""}`, inlineGroup: "relay" };
  },
};
