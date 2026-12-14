import { spawnSync } from "node:child_process";
import { machineNamed, runArgv } from "./machine-provider.ts";

const usage = "usage: passe vm install|check <machine> [--flake /absolute/path/to/vm]";
type Run = (argv: string[], stream?: boolean) => string;
const profile = "vm";

export function syncTools(action: "install" | "check", run: Run, flake?: string) {
  const read = () => JSON.parse(run(["nix", "profile", "list", "--json"])).elements[profile];
  const before = read();
  const source = flake ? `path:${flake}` : before?.originalUrl;
  if (typeof source !== "string" || !/^path:\/[^\0\n\r?#]+\/vm$/.test(source)) throw new Error("Specify a local locked --flake /absolute/path/to/vm on the guest.");
  if (before && (before.originalUrl !== source || !before.active || !/^packages\.[^.]+\.default$/.test(before.attrPath))) throw new Error("Refusing to replace an unrelated or disabled vm profile entry.");
  run(["test", "-f", `${source.slice(5)}/flake.lock`]);
  const expected = run(["nix", "eval", "--raw", "--no-write-lock-file", `${source}#default`, "--apply", "p: p.outPath"]).trim();
  if (!/^\/nix\/store\/[a-z0-9]+-[^/\s]+$/.test(expected)) throw new Error("Unexpected tools output from Nix.");
  if (!before?.storePaths?.includes(expected)) {
    if (action === "check") throw new Error("VM tools are missing or out of date. Run passe vm install for this machine.");
    const args = before ? ["upgrade", "--no-write-lock-file", profile] : ["add", "--no-write-lock-file", source];
    run(["nix", "profile", ...args], true);
    const after = read();
    if (!after?.active || after.originalUrl !== source || !after.storePaths?.includes(expected)) throw new Error("Nix did not activate the requested vm tools.");
  }
  run(["bash", "-c", `set -eu
for name in node codex codex-code-mode-host bwrap claude; do
  bin=$(command -v "$name") || { echo "Missing $name" >&2; exit 1; }
  [[ "$bin" -ef "$1/bin/$name" ]] || { echo "$name is shadowed on PATH" >&2; exit 1; }
done
for name in pi passe relay passe-session-host git python3; do
  command -v "$name" >/dev/null || { echo "Missing $name on PATH" >&2; exit 1; }
done
node -e 'if (Number(process.versions.node.split(".")[0]) < 24) process.exit(1)'
node --version
version=$(codex --version)
echo "$version"
node -e 'const match = process.argv[1].match(/(\\d+)\\.(\\d+)\\.(\\d+)/); if (!match || (+match[1] === 0 && +match[2] < 177)) { console.error("GPT-6.3 Astra requires Codex 0.177.0 or newer."); process.exit(1); }' "$version"
bwrap --version`, "passe-vm", expected], true);
  return expected;
}

export const cli = {
  name: "vm",
  summary: "Install or check the locked tools in a configured Linux VM.",
  run(args: string[]) {
    const [action, name, flag, flake] = args;
    if ((action !== "install" && action !== "check") || !name || !(args.length === 2 || (args.length === 4 && flag === "--flake" && flake?.startsWith("/")))) throw new Error(usage);
    const machine = machineNamed(name);
    const path = syncTools(action, (argv, stream) => {
      const [bin, words] = runArgv(machine, argv, { env: machine.env });
      const result = spawnSync(bin, words, { encoding: "utf8", stdio: ["ignore", stream ? "inherit" : "pipe", "inherit"] });
      if (result.status !== 0) throw new Error(`${name}: ${argv[0]} failed. Check Nix, the flake lock and the guest PATH.`);
      return result.stdout ?? "";
    }, flake);
    console.log(`${name}: active tools match ${path}`);
    return 0;
  },
};
