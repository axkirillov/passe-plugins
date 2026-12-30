import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { activity } from "./activity.ts";
import { beforeWorktree } from "./before-worktree.ts";
import { connect, prepare, serverArgs } from "./codex.ts";
import { harnessPlugin } from "./harness.ts";
import { history, reporter, type Launch } from "./history.ts";
import { hookCommand, inspect, requireHook } from "./policy.ts";
import { Server } from "./server.ts";
import { codexEnv, settings, sessionProvider } from "./session-provider.ts";
import { terminalArgs, terminalRequests, useTerminal } from "./terminal.ts";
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
assert.equal(pick(model, config({ openai: "pi", drivers: { [model]: "codex" } })), "codex");
assert.equal(pick(model, config({ drivers: { [model]: "pi" } })), undefined);
assert.equal(sessionProvider({ resume: true }, config({ openai: "pi" }))?.driver, "codex");
assert.throws(() => config({ openai: "bad" }));
assert.throws(() => config({ drivers: { "google/gemini": "codex" } }));
assert.throws(() => config({ openAi: "pi" }));
assert.deepEqual(codexEnv(config({ codexHome: { darwin: "/home/a/.codex-passe" } }), "darwin"), { CODEX_HOME: "/home/a/.codex-passe" });
assert.deepEqual(codexEnv(config({ codexHome: { darwin: "/home/a/.codex-passe" } }), "linux"), {});
assert.deepEqual(codexEnv(config({}), "darwin"), {});
assert.throws(() => config({ codexHome: { darwin: "relative" } }));
assert.throws(() => config({ codexHome: ["/a"] }));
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
assert.match((await inspect({ hook_event_name: "PreToolUse", tool_name: "Bash" }, dir, hold, config({})))!, /Relay is open/);
const path = join(dir, "reply.md");
writeFileSync(path, "reply");
assert.equal(documentPath(path, [dir]), path);
symlinkSync(path, join(dir, "alias.md"));
assert.throws(() => documentPath(join(dir, "alias.md"), [join(dir, "passe")]));
assert.ok(routeAllowed(["passe", "start", "--repo", "/repo", "--create-work-tree", "task"], ["passe start"]));
assert.ok(!routeAllowed(["passe", "expo", "done", "--reason", "x"], ["passe start"]));
assert.ok(!routeAllowed(["passe", "start", "--repo", "/repo", "--create-work-tree", "../task"], ["passe start"]));
assert.ok(!routeAllowed(["twg", "delete"], ["twg"]));
assert.equal(tools("session").some(t => t.name === "passe_relay"), false);
assert.equal(tools("session", "/relay").some(t => t.name === "passe_relay"), true);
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
    if (method === "config/read") return { config: { mcp_servers: { configured: {}, other: {} } } };
    if (method === "command/exec") return { stdout: "ok", stderr: "", exitCode: 0 };
    if (method.startsWith("thread/")) return { ...params, thread: { id: "thread-one" },
      sandbox: { type: params.sandbox === "workspace-write" ? "workspaceWrite" : "readOnly", networkAccess: false } };
  },
} as unknown as Server;
await connect(fake, launch, next, [dir]);
assert.equal(calls.at(-1).method, "thread/resume");
assert.equal(calls.at(-1).params.threadId, "thread-one");
assert.equal(calls.at(-1).params.config["mcp_servers.configured.enabled"], false);
const allowed = config({ mcpServers: ["configured", "configured"] });
assert.deepEqual(allowed.mcpServers, ["configured"]);
for (const mcpServers of ["all", [null], ["*"], ["bad.name"], ["a__b"], ["a_"], [""]]) {
  assert.throws(() => config({ mcpServers }), /mcpServers/);
}
const mcp = (tool_name: string) => ({ hook_event_name: "PreToolUse", tool_name });
const absent = join(dir, "absent");
const call = mcp("mcp__configured__read");
assert.match((await inspect(call, dir, absent, config({})))!, /not enabled/);
assert.match((await inspect(call, dir, hold, allowed))!, /Relay is open/);
assert.equal(await inspect(call, dir, absent, allowed), undefined);
for (const name of ["mcp__configured-extra__read", "mcp__other__configured__read", "mcp__configured__"]) {
  assert.match((await inspect(mcp(name), dir, absent, allowed))!, /not enabled/);
}
for (const role of ["session", "expo"] as const) {
  const { open } = await prepare(fake, { ...launch, role }, session, [dir], allowed);
  await open();
  const overrides = calls.at(-1).params.config;
  assert.equal(overrides["mcp_servers.configured.enabled"], role === "session" ? undefined : false);
  assert.equal(overrides["mcp_servers.other.enabled"], false);
}
const actions = new Actions({ ...launch, role: "expo" }, fake, [dir], hold, () => {});
assert.deepEqual(await actions.request("item/commandExecution/requestApproval", {}), { decision: "decline" });
assert.equal((await actions.request("item/tool/call", { tool: "passe_background" }) as any).success, false);
{
  await connect(fake, { ...launch, role: "expo" }, session, []);
  assert.equal(calls.at(-1).params.sandbox, "read-only");
  assert.equal(calls.at(-1).params.ephemeral, undefined);
  assert.ok(serverArgs("expo").includes("shell_tool"));
}
assert.throws(() => config({ reviewedWorkspace: { networkAccess: "yes", writableRoots: [] } }));
assert.throws(() => config({ reviewedWorkspace: { networkAccess: true, writableRoots: ["relative"] } }));
assert.throws(() => config({ terminal: [true] }));
const selected = config({ terminal: ["trial"], reviewedWorkspace: { networkAccess: true, writableRoots: [dir] } });
const work = { ...launch, selection: sessionProvider({ model, resume: false }, selected)! };
writeFileSync(join(dir, "record.json"), JSON.stringify({ task: "other" }));
assert.equal(useTerminal(work, dir), false);
writeFileSync(join(dir, "record.json"), JSON.stringify({ task: "trial" }));
assert.equal(useTerminal(work, dir), true);
assert.equal(useTerminal({ ...work, interactive: false }, dir), false);
{
  assert.equal(useTerminal({ ...work, role: "expo" }, dir), false);
  await connect(fake, { ...work, role: "expo" }, session, []);
  const p = calls.at(-1).params;
  assert.equal(p.approvalPolicy, "never");
  assert.equal(p.config["sandbox_workspace_write.network_access"], false);
  assert.equal(p.approvalsReviewer, undefined);
}
for (const command of ["security find-generic-password", "/usr/bin/security dump-keychain"]) {
  assert.match((await inspect({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } }, dir, join(dir, "absent"), config({})))!, /Keychain/);
}

await assert.rejects(connect(fake, work, session, [process.cwd(), dir]), /sandbox/);
const reviewed = { ...fake, call: async (method: string, params: any) => {
  const value = await fake.call(method, params);
  if (method === "thread/start" || method === "thread/resume") {
    value.sandbox.networkAccess = true;
    value.sandbox.writableRoots = [dir];
  }
  return value;
} } as Server;
const mismatched = { ...reviewed, call: async (method: string, params: any) => {
  const value = await reviewed.call(method, params);
  return method === "thread/start" ? { ...value, approvalsReviewer: "user" } : value;
} } as Server;
await assert.rejects(connect(mismatched, work, session, [process.cwd(), dir]), /approval policy/);
const attached: string[] = [];
const request = terminalRequests(reviewed, await prepare(reviewed, work, session, [process.cwd(), dir]), session, id => attached.push(id));
await assert.rejects(request("thread/start"), /Unavailable/);
await request("initialize");
await assert.rejects(request("thread/resume", { threadId: "other" }), /Unavailable/);
await request("thread/start", { approvalPolicy: "never", config: {}, sandbox: "danger-full-access", dynamicTools: [] });
assert.deepEqual(attached, ["thread-one"]);
const started = calls.at(-1).params;
assert.equal(started.approvalPolicy, "on-request");
assert.equal(started.approvalsReviewer, "auto_review");
assert.equal(started.config["sandbox_workspace_write.network_access"], true);
assert.deepEqual(started.config["sandbox_workspace_write.writable_roots"], [dir]);
assert.equal(started.sandbox, "workspace-write");
assert.deepEqual(started.dynamicTools, tools("session"));
const threadId = "thread-one";
const input = [{ type: "text", text: "This session is being parked.", text_elements: [] }];
const unsafe = { threadId, input, sandboxPolicy: { type: "dangerFullAccess" }, permissions: "other", approvalPolicy: "never",
  approvalsReviewer: "user", model: "other", cwd: "/", collaborationMode: {}, runtimeWorkspaceRoots: ["/"], clientUserMessageId: "c" };
await request("turn/start", unsafe);
assert.deepEqual(calls.at(-1).params, { threadId, input, clientUserMessageId: "c", effort: "high" });
await request("turn/steer", { ...unsafe, expectedTurnId: "active" });
assert.deepEqual(calls.at(-1), { method: "turn/steer", params: { threadId, input, clientUserMessageId: "c", expectedTurnId: "active" } });
for (const method of ["thread/start", "thread/resume", "thread/fork", "thread/shellCommand", "thread/settings/update", "turn/settings/update",
  "command/exec", "process/spawn", "fs/writeFile", "config/value/write", "skills/extraRoots/set", "mcpServer/tool/call"]) {
  await assert.rejects(request(method, unsafe), /Unavailable/);
}
await assert.rejects(request("turn/start", { ...unsafe, threadId: "other" }), /Unavailable/);
const resume = terminalRequests(reviewed, await prepare(reviewed, work, next, [process.cwd(), dir]), next, id => attached.push(id));
await resume("initialize");
await assert.rejects(resume("thread/start"), /Unavailable/);
await assert.rejects(resume("thread/resume", { threadId: "other" }), /Unavailable/);
await resume("thread/resume", { threadId, path: "/other", excludeTurns: true, initialTurnsPage: { limit: 3 } });
assert.equal(calls.at(-1).params.path, undefined);
assert.equal(calls.at(-1).params.initialTurnsPage.limit, 3);
assert.ok(!terminalArgs("unix:///x", session).includes("--cd"));
assert.equal(started.cwd, process.cwd());
assert.deepEqual(terminalArgs("unix:///x", next, "message").slice(-4), ["resume", threadId, "--", "message"]);

const stopOf = (executable: string, script = "") => new Promise<string>(resolve => {
  const server = new Server(["-e", script], process.env, executable);
  server.onClose = error => resolve(error.message);
});
assert.equal(await stopOf(process.execPath, 'process.stderr.write("first\\n\\x1b[31mdisk full\\x1b[0m\\n"); process.exitCode = 7'),
  "Codex app server stopped (exit code 7). Last error output: disk full");
assert.equal(await stopOf(process.execPath, 'process.kill(process.pid, "SIGKILL")'),
  "Codex app server stopped (killed by SIGKILL). It printed no error output.");
assert.match(await stopOf(join(dir, "missing-codex")), /^Codex app server stopped \(spawn .* ENOENT\)/);

{
  const reports = mkdtempSync(join(tmpdir(), "provider-report-"));
  mkdirSync(join(reports, "hooks"));
  writeFileSync(join(reports, "hooks", "session-report.mjs"),
    'import { writeFileSync } from "node:fs"; import { join } from "node:path"; export const writeReport = (dir, report) => writeFileSync(join(dir, "report.json"), JSON.stringify(report));');
  const before = { state: process.env.PASSE_STATE_DIR, session: process.env.PASSE_SESSION_DIR };
  process.env.PASSE_STATE_DIR = join(reports, "state");
  process.env.PASSE_SESSION_DIR = reports;
  try {
    const report = await reporter({ ...launch, agentDir: reports }, session);
    const running = join(reports, "state", `${process.pid}.json`);
    const written = () => JSON.parse(readFileSync(join(reports, "report.json"), "utf8"));
    for (const exit of ["crashed", "ended"] as const) {
      report("busy");
      assert.equal(written().ended, false);
      assert.ok(existsSync(running));
      report("idle", false, exit);
      assert.equal(written().ended, exit === "ended", "only a normal end counts as ended, so Passe can resume a crash");
      assert.equal(written().harnessId, session.id);
      assert.ok(!existsSync(running));
    }
  } finally {
    for (const [name, value] of [["PASSE_STATE_DIR", before.state], ["PASSE_SESSION_DIR", before.session]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

if (process.env.PASSE_CODEX_CONTRACT) {
  const home = mkdtempSync(join(tmpdir(), "codex-home-"));
  const env = { HOME: home, CODEX_HOME: home, PATH: process.env.PATH };
  const status = execFileSync(process.execPath, [join(import.meta.dirname, "check-hook.ts")], { env, encoding: "utf8", timeout: 45_000 });
  assert.equal(status.trim(), "review", "a fresh Codex home requires hook review before a worktree is reserved");
  const server = new Server(serverArgs("session"), env);
  try {
    await server.initialize();
    const listed = await server.call("hooks/list", { cwds: [process.cwd()] });
    assert.ok(listed.data[0].hooks.some((h: any) => h.command === hookCommand && h.source === "sessionFlags" && h.trustStatus === "untrusted"), JSON.stringify(listed));
    const name = "passe-contract-example";
    const skillsDir = join(dir, "example-plugin", "skills");
    const skill = join(skillsDir, name, "SKILL.md");
    mkdirSync(join(skillsDir, name), { recursive: true });
    writeFileSync(skill, `---\nname: ${name}\ndescription: Check plugin skill discovery in Passe.\n---\nReport the current directory.\n`);
    const skillServer = { ...fake, call: (method: string, params: unknown) =>
      method.startsWith("skills/") ? server.call(method, params) : fake.call(method, params) } as Server;
    for (const enabled of [true, false]) {
      const spec = harnessPlugin.launch({
        role: "session", model, interactive: true, taskHome: dir, sessionsDir: dir, stateDir: dir,
        dirs: { agent: dir, extra: enabled ? [{ skillsDir }] : [] },
      });
      await prepare(skillServer, JSON.parse(spec.argv[2]), session, [dir]);
      const { data } = await server.call("skills/list", { cwds: [process.cwd()], forceReload: true });
      const matches = data[0].skills.filter((s: any) => s.name === name);
      assert.deepEqual(matches.map((s: any) => [s.path, s.enabled]), enabled ? [[skill, true]] : []);
    }
  } finally { server.close(); }
  const isolated = new Server(serverArgs("expo"), env);
  try {
    const id = await connect(isolated, { ...launch, role: "expo" }, session, []);
    assert.ok(id);
  } finally { isolated.close(); }
  const { terminalContract } = await import("./terminal-contract.test.ts");
  await terminalContract();
}

const hookHome = mkdtempSync(join(tmpdir(), "provider-hook-"));
const thrown = { stderr: "file:///x/session-provider.ts:8\n  throw\n\nError: Invalid provider/plugin.json keys.\n    at settings (file:///x)\n\nNode.js v24.0.0\n" };
await assert.rejects(beforeWorktree({ taskHome: hookHome, run: async () => { throw thrown; } }),
  { message: "Could not check the Codex PreToolUse hook on this computer: Invalid provider/plugin.json keys. No worktree was created." });
await assert.rejects(beforeWorktree({ machine: "box", taskHome: hookHome, run: async () => { throw Object.assign(new Error("Command failed"), { killed: true }); } }),
  /hook on box: the check timed out\./);
await assert.rejects(beforeWorktree({ taskHome: hookHome, run: async () => "" }), /the check printed ""/);
await beforeWorktree({ taskHome: hookHome, run: async () => "trusted" });
await assert.rejects(beforeWorktree({ taskHome: hookHome, run: async () => "review" }), /needs PreToolUse approval/);
console.log("ok beforeWorktree reports why the hook check failed");
