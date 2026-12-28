import { spawn } from "node:child_process";
import { report } from "./events.ts";
import { accessToken, readableEvents } from "./google.ts";
import { login } from "./login.ts";

export type Job = { kind: "login"; save: string[] } | { kind: "events"; email: string; from: string; until: string; timeZone: string };

function save(command: string[], value: string): Promise<void> {
  return new Promise((done, failed) => {
    const child = spawn(command[0]!, command.slice(1), { stdio: ["pipe", "ignore", "inherit"] });
    child.once("error", failed);
    child.once("close", code => code === 0 ? done() : failed(new Error("hush did not store the login.")));
    child.stdin.on("error", () => {});
    child.stdin.end(value);
  });
}

async function run(job: Job): Promise<void> {
  const { CALENDAR_CLIENT_ID: clientId = "", CALENDAR_CLIENT_SECRET: clientSecret = "", CALENDAR_REFRESH_TOKEN: refreshToken = "" } = process.env;
  const client = { clientId, clientSecret };
  if (job.kind === "login") {
    console.log("Sign in to Google in the browser window that just opened.");
    await save(job.save, await login(client));
    console.log("The calendar login is saved.");
    return;
  }
  const { events, blocked } = await readableEvents(await accessToken(client, refreshToken), job);
  console.log(report(events, job, blocked));
}

run(JSON.parse(process.argv[2]!) as Job).catch(error => {
  console.error(`passe calendar: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
