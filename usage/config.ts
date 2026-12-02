import { readFileSync } from "node:fs";

export const providerNames = ["claude", "codex", "gemini"] as const;
export type ProviderName = typeof providerNames[number];
export const settingsFile = new URL("./plugin.json", import.meta.url);

export function providersIn(config: unknown): ProviderName[] {
  if (!config || typeof config !== "object" || !("providers" in config) || !Array.isArray(config.providers) || config.providers.some(name => !providerNames.includes(name))) {
    throw new Error("usage/plugin.json: providers must be a list containing only claude, codex or gemini.");
  }
  const selected = new Set(config.providers);
  return providerNames.filter(name => selected.has(name));
}

export function selectedProviders(file = settingsFile): ProviderName[] {
  let config: unknown;
  try { config = JSON.parse(readFileSync(file, "utf8")); }
  catch { throw new Error("usage/plugin.json could not be read as JSON."); }
  return providersIn(config);
}
