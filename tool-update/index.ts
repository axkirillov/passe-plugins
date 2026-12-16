import { readFileSync } from "node:fs";
import { updates, type Plan } from "../plugin-update/batch.ts";
import { command, compare, installed, latest, type Destination, type Pinned, type Target, type Tool } from "./releases.ts";
import { upgrade } from "./profile.ts";

type Config = { targets: Record<string, Destination>; tools: Tool[] };
const config: Config = JSON.parse(readFileSync(new URL("./plugin.json", import.meta.url), "utf8"));

async function resolve(name: string, destination: Destination): Promise<Target[]> {
  const { platform, machine, profile, system } = destination;
  if (platform && platform !== process.platform) return [];
  if (!machine) return [{ name, prefix: [], shared: [] }];
  const { machines, runWords } = await import("../machines/machine-provider.ts");
  const selected = machines().filter(item => machine === "*" || item.name === machine);
  if (!selected.length && machine !== "*") throw new Error("Unknown machine.");
  return selected.map(item => ({
    name: item.name, prefix: runWords(item, [], { env: item.env }), shared: item.shared, profile, system,
  }));
}

function enabled(tool: Tool) {
  return !tool.skipIfSet?.some(key => process.env[key]);
}

export async function tools(settings: Config, services = { resolve, installed, latest, command, upgrade }): Promise<Plan> {
  const plan: Plan = { jobs: [], problems: [] };
  const groups = new Map<string, Pinned[]>();
  const targets = new Map<string, Target[]>();
  const selected = settings.tools.filter(enabled);
  for (const [name, destination] of Object.entries(settings.targets)) {
    if (!selected.some(tool => Object.hasOwn(tool.install, name))) continue;
    try { targets.set(name, await services.resolve(name, destination)); }
    catch { plan.problems.push(name); }
  }
  for (const tool of selected) {
    const pairs = Object.entries(tool.install).flatMap(([name, install]) => {
      if (!Object.hasOwn(settings.targets, name)) plan.problems.push(tool.name + " on " + name);
      return (targets.get(name) ?? []).map(target => ({ target, install }));
    });
    if (!pairs.length) continue;
    const release = await services.latest(tool.release).catch(() => undefined);
    if (!release) {
      plan.problems.push(tool.name);
      continue;
    }
    for (const { target, install } of pairs) {
      const name = tool.name + " on " + target.name;
      try {
        const before = await services.installed(target, tool);
        if (compare(before, release.version) >= 0) continue;
        const label = name + " " + before + " → " + release.version;
        const action = { tool, target, before, release, label };
        if ("pin" in install) {
          const group = groups.get(target.name) ?? [];
          group.push({ ...action, install });
          groups.set(target.name, group);
        } else {
          plan.jobs.push({ labels: [label], apply: () => services.command(action, install) });
        }
      } catch { plan.problems.push(name); }
    }
  }
  for (const group of groups.values()) {
    plan.jobs.push({ labels: group.map(item => item.label), apply: () => services.upgrade(group) });
  }
  return plan;
}

updates.extend("Tools", () => tools(config));
export const activity = {
  onPost(card: { id: string; state: string }) {
    if (card.state !== "offer") return;
    for (const tool of config.tools) {
      if (!tool.replaceOffer || !enabled(tool) || !card.id.startsWith(tool.replaceOffer) || !/^\d+\.\d+\.\d+$/.test(card.id.slice(tool.replaceOffer.length))) continue;
      if (Object.keys(tool.install).some(name => {
        const target = config.targets[name];
        return target && !target.machine && (!target.platform || target.platform === process.platform);
      })) return null;
    }
  },
};
