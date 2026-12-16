import { guests, mac, monitor, Notice, run, type Target } from "./activity.ts";

type Tool = "codex" | "claude" | "pi";
export type Release = { version: string; assets?: { name: string; digest: string }[] };
type Install = (target: Target, current: string, release: Release) => Promise<void>;
const labels = { codex: "Codex", claude: "Claude Code", pi: "Pi" };
export function version(input: string) {
  if (typeof input !== "string" || !/^\d+\.\d+\.\d+$/.test(input)) throw new Notice("Expected a stable version number.");
  return input;
}
export function compare(left: string, right: string) {
  return version(left).localeCompare(version(right), "en", { numeric: true });
}

export async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "passe-updates" } });
  if (!response.ok) throw new Notice("Release lookup failed (HTTP " + response.status + ").");
  return response;
}

export async function latest(tool: Tool): Promise<Release> {
  if (tool === "codex") {
    const data = await (await download("https://api.github.com/repos/openai/codex/releases/latest")).json();
    if (data.draft || data.prerelease || !data.tag_name.startsWith("rust-v")) throw new Notice("No stable Codex release found.");
    return { version: version(data.tag_name.slice(6)), assets: data.assets };
  }
  if (tool === "pi") {
    const data = await (await download("https://pi.dev/api/latest-version")).json();
    return { version: version(data.version) };
  }
  const response = await download("https://downloads.claude.ai/claude-code-releases/latest");
  return { version: version((await response.text()).trim()) };
}

export async function installed(target: Target, tool: Tool) {
  const text = await run(target, [tool, "--version"]);
  const match = /^(?:codex-cli )?(\d+\.\d+\.\d+)(?: \(Claude Code\))?$/.exec(text);
  if (!match) throw new Notice("Could not identify the installed " + labels[tool] + " release.");
  return match[1];
}

export function updates(tool: Tool, vm: boolean, install: Install) {
  const label = labels[tool];
  const targets = async () => {
    if (tool === "pi" && (process.env.PI_OFFLINE || process.env.PI_SKIP_VERSION_CHECK)) return [];
    return vm ? guests() : process.platform === "darwin" ? [mac] : [];
  };
  return monitor(label + (vm ? " VM" : " Mac"), targets, async target => {
    const [current, release] = await Promise.all([installed(target, tool), latest(tool)]);
    if (compare(release.version, current) <= 0) return;
    return {
      key: release.version,
      title: label + " " + release.version + " is available",
      detail: "Installed " + current + (vm && tool !== "pi" ? ". Update the local pin and rebuild the VM profile." : "."),
      action: "Update", progress: "Updating " + label,
      async take() {
        const before = await installed(target, tool);
        if (compare(before, release.version) >= 0) return label + " is already up to date";
        if (before !== current) throw new Notice("Installed version changed. Check for updates again.");
        await install(target, before, release);
        const after = await installed(target, tool);
        if (compare(after, release.version) < 0) throw new Notice(label + " still reports " + after + ". Check which executable is on PATH.");
        return label + " updated from " + before + " to " + after;
      },
    };
  }, 60);
}

export async function updatePi(target: Target) {
  if (target.prefix.length) {
    const path = await run(target, ["sh", "-c", 'realpath "$(command -v pi)"']);
    if (!path.startsWith("/home/") || target.shared.some(root => path.startsWith(root + "/"))) {
      throw new Notice("Install a separate Linux Pi launcher before updating.");
    }
  }
  await run(target, ["pi", "update", "--self", "--no-approve"], 600_000);
}
