import assert from "node:assert/strict";
import { deadline, reminder } from "./index.ts";
import type { ActivityUpdate } from "passe/plugin-api";

const hour = 3600000;
const start = Date.parse("2027-01-09T09:36:55Z");
let now = start - 1;
let end = start + 48 * hour;
let logins = 0;
const status = () => JSON.stringify({ loggedIn: true, authMethod: "claude.ai", loginExpiresAt: new Date(end).toISOString() });
assert.equal(deadline('{"loggedIn":false}'), 0);
assert.equal(deadline('{"loggedIn":true,"authMethod":"api_key"}'), undefined);
assert.throws(() => deadline('{"loggedIn":true,"authMethod":"claude.ai"}'));
const cards: ActivityUpdate[] = [];
const api = { taskHome: "", settingsProblems: () => [], harnessEnabled: (id: string) => id === "claude", post: (card: ActivityUpdate) => cards.push(card) };
const plugin = reminder(async login => {
  if (login) logins++;
  return status();
}, () => now);
try {
  await plugin.onReady(api);
  assert.equal(cards.length, 0);
  plugin.onStop(api);
  now++;
  await plugin.onReady(api);
  assert.equal(cards.at(-1)?.action, "Renew");
  assert.match(cards.at(-1)!.detail!, /10:36/);
  await plugin.onAction("other", api);
  assert.equal(logins, 0);
  await plugin.onAction("claude-login", api);
  assert.equal(cards.at(-1)?.action, "Try again");
  end += 12 * 24 * hour;
  await Promise.all([plugin.onAction("claude-login", api), plugin.onAction("claude-login", api)]);
  assert.equal(logins, 2);
  assert.equal(cards.at(-1)?.state, "success");
  plugin.onStop(api);
  now = end;
  await plugin.onReady(api);
  assert.equal(cards.at(-1)?.action, "Sign in");
  end += 14 * 24 * hour;
  await plugin.onAction("claude-login", api);
  assert.equal(cards.at(-1)?.state, "success");
} finally {
  plugin.onStop(api);
}

let checks = 0;
const recovery = reminder(async login => {
  assert.equal(login, false);
  if (!checks++) throw new Error("Status unavailable");
  return '{"loggedIn":false}';
});
try {
  await recovery.onReady(api);
  assert.equal(cards.at(-1)?.action, "Recheck");
  await recovery.onAction("claude-login", api);
  assert.equal(cards.at(-1)?.action, "Sign in");
  assert.equal(checks, 2);
} finally {
  recovery.onStop(api);
}
