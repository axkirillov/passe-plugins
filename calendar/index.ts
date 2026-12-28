import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginCli } from "passe/plugin-api";
import { parseArgs, usage } from "./events.ts";
import type { Job } from "./worker.ts";

export type Settings = { hush: string[]; timeZone?: string; secrets: { clientId: string; clientSecret: string; refreshToken: string } };
export type Run = (argv: string[], show: boolean) => Promise<{ code: number; out: string }>;

const settingsFrom = (): Settings => JSON.parse(readFileSync(new URL("./plugin.json", import.meta.url), "utf8")) as Settings;
const worker = fileURLToPath(new URL("./worker.ts", import.meta.url));

function environment(): NodeJS.ProcessEnv {
  const extra = ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local", "bin"), "/usr/bin", "/bin"];
  const have = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  return { ...process.env, PATH: [...new Set([...have, ...extra])].join(delimiter), ELECTRON_RUN_AS_NODE: "1", NODE_NO_WARNINGS: "1" };
}

const start: Run = (argv, show) => new Promise((done, failed) => {
  const child = spawn(argv[0]!, argv.slice(1), { cwd: homedir(), env: environment(), stdio: ["ignore", show ? "inherit" : "pipe", "inherit"] });
  let out = "";
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => { out += chunk; });
  child.once("error", failed);
  child.once("close", code => done({ code: code ?? 1, out }));
});

export function calendarCli(settings: () => Settings, run: Run = start): PluginCli {
  return {
    name: "calendar",
    summary: "Show the events in a colleague's Google Calendar",
    async run(args) {
      const { hush, secrets, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone } = settings();
      const asked = parseArgs(args, timeZone);
      if (asked.kind === "help") {
        console.log(usage);
        return 0;
      }
      const listed = await run([...hush, "list"], false);
      if (listed.code !== 0) throw new Error("hush could not list the stored secrets.");
      const stored = new Set(listed.out.split(/\s+/));
      const absent = [secrets.clientId, secrets.clientSecret].filter(name => !stored.has(name));
      if (absent.length) throw new Error(`hush has no ${absent.join(" or ")}. Create a Google OAuth client and store it with hush ask.`);
      const signedIn = stored.has(secrets.refreshToken);
      if (asked.kind === "login" && signedIn) throw new Error(`a login is already stored. To replace it, run hush rm ${secrets.refreshToken} first.`);
      if (asked.kind === "events" && !signedIn) throw new Error("nobody is signed in to Google Calendar. Run passe calendar login.");
      const job: Job = asked.kind === "login" ? { kind: "login", save: [...hush, "set", secrets.refreshToken] } : asked;
      const given = [
        `CALENDAR_CLIENT_ID=${secrets.clientId}`,
        `CALENDAR_CLIENT_SECRET=${secrets.clientSecret}`,
        ...(job.kind === "events" ? [`CALENDAR_REFRESH_TOKEN=${secrets.refreshToken}`] : []),
      ];
      return (await run([...hush, "run", ...given.flatMap(pair => ["-e", pair]), "--", process.execPath, worker, JSON.stringify(job)], true)).code;
    },
  };
}

export const cli = calendarCli(settingsFrom);

export function configure(settings: unknown) {
  return { cli: calendarCli(() => ({ ...settingsFrom(), ...(settings as Partial<Settings> | undefined) })) };
}
