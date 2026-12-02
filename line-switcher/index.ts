import { readFileSync } from "node:fs";

type Catalog = { models: readonly { id: string }[]; aliases: readonly string[] };
type Group = { label: string; models: string[] } | { label: string; aliases: readonly string[] };

export function switchGroups({ models, aliases }: Catalog, config: unknown): Group[] {
  if (!config || typeof config !== "object" || !("families" in config) || !config.families || typeof config.families !== "object" || Array.isArray(config.families)) {
    throw new Error("plugin.json needs a families object mapping names to lists of model IDs.");
  }
  const available = new Set(models.map(model => model.id));
  const assigned = new Set<string>();
  const groups: Group[] = [];
  for (const [label, ids] of Object.entries(config.families)) {
    if (!label.trim() || label !== label.trim() || ["aliases", "other models"].includes(label.toLowerCase())) throw new Error(`Invalid family name in plugin.json: ${JSON.stringify(label)}.`);
    if (!Array.isArray(ids)) throw new Error(`Family ${label} needs a list of model IDs.`);
    const present: string[] = [];
    for (const id of ids) {
      if (typeof id !== "string" || !/^[a-z][a-z0-9_-]*$/.test(id) || assigned.has(id)) throw new Error(`Invalid or repeated model ID in family ${label}.`);
      assigned.add(id);
      if (available.has(id)) present.push(id);
    }
    if (present.length) groups.push({ label, models: present });
  }
  const other = [...available].filter(id => !assigned.has(id));
  if (other.length) groups.push({ label: "Other models", models: other });
  if (aliases.length) groups.push({ label: "Aliases", aliases });
  return groups;
}

export function lineSwitcher(catalog: Catalog): Group[] {
  return switchGroups(catalog, JSON.parse(readFileSync(new URL("./plugin.json", import.meta.url), "utf8")));
}
