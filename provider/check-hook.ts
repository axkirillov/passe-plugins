import { homedir } from "node:os";
import { serverArgs } from "./codex.ts";
import { requireHook } from "./policy.ts";
import { Server } from "./server.ts";
import { codexEnv } from "./session-provider.ts";

process.chdir(homedir());
const cwd = process.cwd();
const server = new Server(serverArgs("session"), { ...process.env, ...codexEnv() });
try {
  await server.initialize();
  const { data } = await server.call("hooks/list", { cwds: [cwd] });
  if (!Array.isArray(data) || !data.some(entry => entry.cwd === cwd && !entry.errors?.length && Array.isArray(entry.hooks))) {
    throw new Error("Cannot inspect Codex hooks.");
  }
  try {
    requireHook(data, cwd);
    console.log("trusted");
  } catch {
    console.log("review");
  }
} finally {
  server.close();
}
