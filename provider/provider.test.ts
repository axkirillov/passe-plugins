import assert from "node:assert/strict";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { activity } from "./activity.ts";
import { connect, serverArgs } from "./codex.ts";
import { history, type Launch } from "./history.ts";
import { hookCommand, inspect, requireHook } from "./policy.ts";
import { Server } from "./server.ts";
import { settings, sessionProvider } from "./session-provider.ts";
import { Actions, documentPath, routeAllowed, tools } from "./tools.ts";

assert.equal(activity({ type: "dynamicToolCall", tool: "passe_relay" }), "Waiting for your Relay reply");
assert.equal(activity({ type: "commandExecution", commandActions: [{ type: "read" }] }), "Reading a file");
assert.equal(activity({ type: "dynamicToolCall", tool: "untrusted input" }), "Calling a tool");
assert.equal(activity({ type: "reasoning" }), undefined);

const dir = mkdtempSync(join(tmpdir(), "provider-"));
const file = pathToFileURL(join(dir, "settings.json"));
const config = (value: object) => { writeFileSync(file, JSON.stringify(value)); return settings(file); };
const model = "openai-codex/gpt-6.3-astra";
const pick = (model: string, c = settings()) => sessionProvider({ model, resume: false }, c)?.driver;
assert.equal(pick(model), "codex");
assert.equal(pick("openai/gpt-6.2-sol"), "codex");
assert.equal(pick("google/gemini"), undefined);
assert.equal(pick("openai-other/x"), undefined);
assert.equal(pick(model, config({ openai: "pi" })), undefined);
assert.equal(pick(model, config({ openai: "pi", models: { [model]: "codex" } })), "codex");
assert.equal(pick(model, config({ models: { [model]: "pi" } })), undefined);
assert.equal(sessionProvider({ resume: true }, config({ openai: "pi" }))?.driver, "codex");
assert.throws(() => config({ openai: "bad" }));
assert.throws(() => config({ models: { "google/gemini": "codex" } }));
assert.throws(() => config({ openAi: "pi" }));
const launch: Launch = { plugin: "provider", role: "session", model, effort: "high", interactive: true,
  sessionsDir: dir, agentDir: dir, taskHome: dir, selection: sessionProvider({ model, resume: false })! };
const session = history(launch);
session.start("thread-one");
session.message("user", "First question");
const next = history({ ...launch, model: undefined, effort: undefined, transcript: session.file });
assert.equal(next.id, session.id);
assert.equal(next.slug, "gpt-6.3-astra");
assert.equal(next.effort, "high");
assert.equal(next.previous, "thread-one");
assert.throws(() => next.start("thread-two"));
assert.throws(() => history({ ...launch, role: "expo", transcript: session.file }));
const hold = join(dir, "hold");
writeFileSync(hold, "waiting");
assert.match((await inspect({ hook_event_name: "PreToolUse", tool_name: "Bash" }, dir, hold, []))!, /Relay is open/);
const path = join(dir, "reply.md");
writeFileSync(path, "reply");
assert.equal(documentPath(path, [dir]), path);
symlinkSync(path, join(dir, "alias.md"));
assert.throws(() => documentPath(join(dir, "alias.md"), [join(dir, "passe")]));
assert.ok(routeAllowed(["passe", "start", "--repo", "/repo", "--create-work-tree", "task"], ["passe start"]));
assert.ok(!routeAllowed(["passe", "expo", "done", "--reason", "x"], ["passe start"]));
assert.ok(!routeAllowed(["passe", "start", "--repo", "/repo", "--create-work-tree", "../task"], ["passe start"]));
assert.ok(!routeAllowed(["twg", "delete"], ["twg"]));
assert.deepEqual(tools("editor"), []);
assert.deepEqual(tools("expo").map(t => t.name), ["passe_route"]);
const hook = { eventName: "preToolUse", source: "sessionFlags", enabled: true, trustStatus: "trusted", command: hookCommand };
const entry = { cwd: process.cwd(), errors: [], hooks: [hook] };
assert.throws(() => requireHook([], entry.cwd));
assert.throws(() => requireHook([{ ...entry, hooks: [{ ...hook, trustStatus: "untrusted" }] }], entry.cwd));
const calls: any[] = [];
const fake = {
  initialize: async () => {},
  call: async (method: string, params: any) => {
    calls.push({ method, params });
    if (method === "hooks/list") return { data: [entry] };
    if (method === "config/read") return { config: { mcp_servers: { configured: {} } } };
    if (method === "command/exec") return { stdout: "ok", stderr: "", exitCode: 0 };
    if (method.startsWith("thread/")) return { ...params, thread: { id: "thread-one" },
      sandbox: { type: params.sandbox === "workspace-write" ? "workspaceWrite" : "readOnly", networkAccess: false } };
  },
} as unknown as Server;
await connect(fake, launch, next, [dir]);
assert.equal(calls.at(-1).method, "thread/resume");
assert.equal(calls.at(-1).params.threadId, "thread-one");
assert.equal(calls.at(-1).params.config["mcp_servers.configured.enabled"], false);
const actions = new Actions({ ...launch, role: "expo" }, fake, [dir], hold, () => {});
assert.deepEqual(await actions.request("item/commandExecution/requestApproval", {}), { decision: "decline" });
assert.equal((await actions.request("item/tool/call", { tool: "passe_background" }) as any).success, false);
for (const role of ["editor", "expo"] as const) {
  const o = { ...launch, role };
  await connect(fake, o, session, []);
  assert.equal(calls.at(-1).params.sandbox, "read-only");
  assert.equal(calls.at(-1).params.ephemeral, role === "editor");
  assert.ok(serverArgs(role).includes("shell_tool"));
}
if (process.env.PASSE_CODEX_CONTRACT) {
  const home = mkdtempSync(join(tmpdir(), "codex-home-"));
  const env = { HOME: home, CODEX_HOME: home, PATH: process.env.PATH };
  const server = new Server(serverArgs("session"), env);
  try {
    await server.initialize();
    const listed = await server.call("hooks/list", { cwds: [process.cwd()] });
    assert.ok(listed.data[0].hooks.some((h: any) => h.command === hookCommand && h.source === "sessionFlags" && h.trustStatus === "untrusted"), JSON.stringify(listed));
    await server.call("skills/extraRoots/set", { extraRoots: [dir] });
  } finally { server.close(); }
  const isolated = new Server(serverArgs("expo"), env);
  try {
    const id = await connect(isolated, { ...launch, role: "expo" }, session, []);
    assert.ok(id);
  } finally { isolated.close(); }
}
