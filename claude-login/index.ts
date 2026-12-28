import { execFile } from "node:child_process";
import { homedir } from "node:os";
import type { ActivityUpdate, PluginActivity, PluginActivityApi } from "passe/plugin-api";

const hour = 3600000;
const id = "claude-login";
const date = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin", day: "numeric", month: "long", year: "numeric",
  hour: "2-digit", minute: "2-digit", timeZoneName: "short",
});

export function deadline(json: string): number | undefined {
  const status = JSON.parse(json);
  if (status.loggedIn === false) return 0;
  if (status.loggedIn !== true) throw new Error("Missing login status");
  if (status.authMethod !== "claude.ai") return;
  const expires = Date.parse(status.loginExpiresAt);
  if (!Number.isFinite(expires)) throw new Error("Missing login deadline");
  return expires;
}

function claude(login: boolean, signal: AbortSignal): Promise<string> {
  const args = login ? ["login", "--claudeai"] : ["status", "--json"];
  return new Promise((resolve, reject) => {
    execFile("claude", ["auth", ...args], {
      cwd: homedir(), timeout: login ? 600000 : 30000, signal, killSignal: "SIGKILL",
    }, (error, stdout) => {
      if (error && (login || error.code !== 1)) reject(new Error("Claude authentication command failed"));
      else resolve(stdout);
    });
  });
}

export function reminder(run = claude, now = Date.now) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let controller: AbortController | undefined;
  let current: ActivityUpdate | undefined;
  let busy = false;
  let expires: number | undefined;

  function show(api: PluginActivityApi, card?: Omit<ActivityUpdate, "id">) {
    if (current?.title === card?.title && current?.detail === card?.detail) return;
    if (current) api.post({ id, state: "offer", title: "", gone: true });
    current = card && { id, ...card };
    if (current) api.post(current);
  }

  async function check(api: PluginActivityApi, login = false) {
    if (busy || !controller) return;
    const { signal } = controller;
    busy = true;
    try {
      if (login) {
        show(api, { state: "running", title: "Finish signing in to Claude Code in your browser" });
        await run(true, signal);
        if (signal.aborted) return;
      }
      const next = deadline(await run(false, signal));
      if (signal.aborted) return;
      const left = next === undefined ? Infinity : next - now();
      if (login) {
        if (!next || left <= 0 || next <= (expires ?? 0)) throw new Error("Renewal unconfirmed");
        show(api, { state: "success", title: "Claude Code login renewed", detail: "Valid until " + date.format(next) });
      } else if (left <= 0) {
        show(api, { state: "offer", title: "Sign in to Claude Code", detail: "After signing in, retry any interrupted turns.", action: "Sign in" });
      } else if (next && left <= 48 * hour) {
        show(api, { state: "offer", title: "Renew Claude Code login", detail: "Expires " + date.format(next), action: "Renew" });
      } else {
        show(api);
      }
      expires = next;
    } catch {
      if (signal.aborted) return;
      if (login) show(api, { state: "offer", title: "Claude Code renewal was not confirmed", action: "Try again" });
      else if (!current?.action || current.action === "Recheck") {
        show(api, { state: "offer", title: "Could not check Claude Code login", action: "Recheck" });
      }
    } finally {
      if (!signal.aborted) busy = false;
    }
  }

  return {
    onReady(api) {
      if (controller || !api.harnessEnabled("claude")) return;
      controller = new AbortController();
      timer = setInterval(() => void check(api), hour / 4);
      return check(api);
    },
    onAction(key, api) {
      if (key === id && current?.action) return check(api, current.action !== "Recheck");
    },
    onStop(api) {
      clearInterval(timer);
      controller?.abort();
      controller = undefined;
      busy = false;
      show(api);
    },
  } satisfies PluginActivity;
}

export const activity = reminder();
