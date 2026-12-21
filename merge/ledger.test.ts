import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cli, prCli, pullRequests, type PluginCliApi } from "./index.ts";

const home = mkdtempSync(join(tmpdir(), "pr-ledger-"));
const first = "https://github.com/example/first/pull/7";
const second = "https://github.com/example/second/pull/7";
const owner = { sessionId: "a", cwd: "/mounted/repo", taskId: "one" };
const api: PluginCliApi = {
  taskHome: home,
  caller: () => owner,
  commandIn: (cwd, argv) => ({ cwd: "/", argv: ["machine", cwd, ...argv] }),
  ask: async () => assert.fail("unexpected approval"),
};
const links = () => pullRequests({ sessionId: "next", taskId: "one" }, home).map(link => link.url);
try {
  assert.deepEqual(cli.map(command => command.name), ["pr", "merge"]);
  await prCli.run(["create", "--title", "two words"], api, async (command, capture) => {
    assert.deepEqual(command, { cwd: "/", argv: ["machine", owner.cwd, "gh", "pr", "create", "--title", "two words"] });
    assert.equal(capture, true);
    return { code: 0, stdout: first + "\n" };
  });
  assert.deepEqual(links(), [first]);
  assert.deepEqual(pullRequests({ sessionId: "a", taskId: "other" }, home), []);
  const output = async () => ({ code: 0, stdout: second });
  await prCli.run(["view", second], api, output);
  await prCli.run(["create", "--dry-run"], api, output);
  await prCli.run(["api", "graphql"], api, async ({ argv }) => {
    assert.deepEqual(argv.slice(-3), ["gh", "api", "graphql"]);
    return output();
  });
  assert.equal(await prCli.run(["create"], api, async () => ({ code: 3, stdout: second })), 3);
  assert.deepEqual(links(), [first]);
  await assert.rejects(prCli.run(["attach", second, "file:///bad"], api), /full PR URL/);
  assert.deepEqual(links(), [first]);
  await prCli.run(["attach", first, second, second], api);
  assert.deepEqual(links(), [second, first]);
  await prCli.run(["detach", first], api);
  assert.deepEqual(links(), [second]);
  const folder = join(home, "sessions", "old");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "record.json"), JSON.stringify({ task: "one" }));
  assert.deepEqual(pullRequests({ sessionId: "a", recordId: "old" }, home), [{ number: 7, url: second }]);
  await assert.rejects(prCli.run(["merge", second, "--admin"], api), /usage/);
  await assert.rejects(prCli.run(["merge", second + ";echo"], api), /full PR URL/);
  await prCli.run(["attach", first], { ...api, caller: () => ({ sessionId: "alone", cwd: "/" }) });
  assert.deepEqual(pullRequests({ sessionId: "alone" }, home), [{ number: 7, url: first }]);
  assert.deepEqual(links(), [second]);
} finally {
  rmSync(home, { recursive: true, force: true });
}
