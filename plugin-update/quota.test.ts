import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { mock } from "node:test";

type Card = { id: string; state: string; title: string; detail?: string; action?: string; gone?: true };

const home = mkdtempSync(join(tmpdir(), "passe-quota-"));
const bin = join(home, "bin");
const responses = join(home, "responses");
const requestLog = join(home, "requests");
const exhausted = join(home, "exhausted");
const originalPath = process.env.PATH;
const releasedSha = "1".repeat(40);
const minute = 60_000;
const start = Date.UTC(2026, 11, 29, 14, 0, 0);
const reset = start + 5 * minute;
const retryAt = reset + 1000;

const responseFile = (path: string) => join(responses, path.replace(/[^\w.-]/g, "_"));
const requests = () => existsSync(requestLog) ? readFileSync(requestLog, "utf8").trim().split("\n") : [];
const releasePath = (repo: string) => "repos/" + repo + "/releases/latest";
const treePath = (repo: string) => "repos/" + repo + "/git/trees/" + releasedSha + "?recursive=1";

function repository(name: string, installedCode: string, releasedCode: string) {
  const repo = "owner/" + name;
  const dir = join(home, "plugins", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, ".passe-plugin.json"), JSON.stringify({ kind: "git", source: "https://github.com/" + repo, subpath: name }));
  writeFileSync(join(dir, "index.ts"), installedCode);
  const sha = createHash("sha1").update("blob " + Buffer.byteLength(releasedCode) + "\0" + releasedCode).digest("hex");
  writeFileSync(responseFile(releasePath(repo)), JSON.stringify({ tag_name: "build-1111111", target_commitish: releasedSha, draft: false, prerelease: false }));
  writeFileSync(responseFile(treePath(repo)), JSON.stringify({ truncated: false, tree: [{ type: "blob", mode: "100644", path: name + "/index.ts", sha }] }));
  return repo;
}

mkdirSync(bin);
mkdirSync(responses);
writeFileSync(join(bin, "gh"), `#!/bin/sh
[ "$1 $2" = "api --include" ] || exit 2
echo "$3" >> "${requestLog}"
if [ -f "${exhausted}" ]; then
  cat "${exhausted}"
  echo "gh: API rate limit exceeded (HTTP 429)" >&2
  exit 1
fi
printf 'HTTP/2.0 200 OK\\r\\n\\r\\n'
cat "${responses}/$(printf %s "$3" | tr -c 'A-Za-z0-9_.-' '_')"
`, { mode: 0o755 });
writeFileSync(exhausted, "HTTP/2.0 429 Too Many Requests\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: " + reset / 1000 + "\r\n\r\n{\"message\":\"API rate limit exceeded\"}");

const current = repository("current", "same", "same");
const outdated = repository("outdated", "old", "new");
const posts: Card[] = [];
const passe = { taskHome: home, post(card: Card) { posts.push(card); } };
mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: start });
const { updates } = await import("./batch.ts");
const { activity } = await import("./index.ts");
let checks = 0;
updates.extend("Check counter", async () => { checks++; return { jobs: [], problems: [] }; });
const settle = () => new Promise(resolve => setImmediate(resolve));

try {
  process.env.PATH = bin + delimiter + originalPath;

  activity.onReady(passe);
  await updates.check(passe);
  assert.equal(checks, 1);
  assert.deepEqual(requests(), [releasePath(current)], "one 429 pauses both repositories");
  assert.deepEqual(posts, [], "a rate limit posts no card that could offer Fix");

  mock.timers.tick(retryAt - start - 1);
  await settle();
  assert.equal(checks, 1, "nothing is checked before the quota resets");

  rmSync(exhausted);
  mock.timers.tick(1);
  await settle();
  assert.equal(checks, 2, "the reset starts the scheduled retry");
  await updates.check(passe);
  const retried = [releasePath(current), releasePath(current), treePath(current), releasePath(outdated), treePath(outdated)];
  assert.deepEqual(requests(), retried);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts, [{
    id: posts[0].id, state: "offer", title: "1 update available", detail: "outdated build-1111111", action: "Update all",
  }]);

  mock.timers.tick(start + 15 * minute - 1 - Date.now());
  await settle();
  assert.equal(checks, 2, "one 429 schedules one retry before the next regular check");
  assert.deepEqual(requests(), retried);
  assert.equal(posts.length, 1);
  console.log("ok one 429 on a shared GitHub quota retries once after the reset and offers the next update without an error card");
} finally {
  activity.onStop(passe);
  mock.timers.reset();
  process.env.PATH = originalPath;
  rmSync(home, { recursive: true, force: true });
}
