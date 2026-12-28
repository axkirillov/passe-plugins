import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import init from "../init.ts";

const home = mkdtempSync(join(tmpdir(), "passe-config-"));
function selected() {
  const paths: string[] = [];
  init({ home, use: folder => paths.push(folder) });
  assert.equal(new Set(paths.map(path => basename(path))).size, paths.length);
  assert.ok(paths.every(path => path.startsWith("./")));
  for (const path of paths.filter(path => path.startsWith("./config/"))) {
    assert.ok(existsSync(join(import.meta.dirname, "..", basename(path), "index.ts")), path);
  }
  return paths;
}
try {
  const entry = join(home, "init.ts");
  symlinkSync(join(import.meta.dirname, ".."), join(home, "config"), "dir");
  writeFileSync(entry, 'export { default } from "./config/init.ts";');
  const useConfig = createRequire(entry)(entry).default;
  const paths: string[] = [];
  const use = (folder: string) => paths.push(folder);
  useConfig({ use });
  assert.deepEqual(paths, []);
  useConfig({ home, use });
  assert.deepEqual(paths, selected());
  assert.ok(selected().includes("./config/provider"));
  for (const name of ["provider", "machines", "worktrees", "slack-post", "usage"]) {
    mkdirSync(join(home, "plugins", name), { recursive: true });
    writeFileSync(join(home, "plugins", name, "index.ts"), "");
    assert.ok(selected().includes("./plugins/" + name));
  }
  assert.ok(selected().includes("./config/merge"));
  assert.ok(selected().includes("./config/claude-login"));
  assert.ok(selected().includes("./plugins/claude"));
  assert.ok(selected().includes("./plugins/pi"));
} finally {
  rmSync(home, { recursive: true, force: true });
}
