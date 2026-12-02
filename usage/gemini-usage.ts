import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export type GeminiSpend = {
  today: number;
  week: number;
  month: number;
  total: number;
  at?: number;
};

type CacheEntry = { size: number; mtimeMs: number; days: Record<string, number> };
type CacheFile = { version: 1; files: Record<string, CacheEntry> };

export function hasGoogleModel(models: readonly { agent: string; spec: string }[]): boolean {
  return models.some((model) => model.agent === "pi" && model.spec.startsWith("google/"));
}

export function dayKey(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function weekStartKey(at: number): string {
  const date = new Date(at);
  return dayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - (date.getDay() + 6) % 7).getTime());
}

export function monthStartKey(at: number): string {
  const date = new Date(at);
  return dayKey(new Date(date.getFullYear(), date.getMonth(), 1).getTime());
}

export function googleDaysOf(text: string, fallbackAt: number): Record<string, number> {
  if (!text.includes('"google"')) return {};
  const days: Record<string, number> = {};
  for (const line of text.split("\n")) {
    if (!line.includes('"google"') || !line.includes('"usage"')) continue;
    let entry: {
      type?: string;
      timestamp?: string;
      message?: {
        role?: string;
        provider?: string;
        timestamp?: number;
        usage?: { cost?: { total?: number } };
      };
    };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const message = entry.message;
    if (entry.type !== "message" || message?.role !== "assistant" || message.provider !== "google") continue;
    const cost = message.usage?.cost?.total;
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost <= 0) continue;
    const day = dayKey(timestampOf(entry.timestamp, message.timestamp, fallbackAt));
    days[day] = (days[day] ?? 0) + cost;
  }
  return days;
}

export async function read(
  now: number,
  root: string,
  cacheFile: string,
  showZero = false,
): Promise<GeminiSpend | null> {
  const files = await sessionFiles(root);
  const cache = await loadCache(cacheFile);
  const seen = new Set(files);
  let dirty = false;

  for (const path of Object.keys(cache.files)) {
    if (!seen.has(path)) {
      delete cache.files[path];
      dirty = true;
    }
  }

  const todayKey = dayKey(now);
  const weekKey = weekStartKey(now);
  const monthKey = monthStartKey(now);
  let today = 0;
  let week = 0;
  let month = 0;
  let total = 0;

  for (const file of files) {
    let info;
    try {
      info = await stat(file);
    } catch {
      continue;
    }
    let entry = cache.files[file];
    if (!entry || entry.size !== info.size || entry.mtimeMs !== info.mtimeMs) {
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch {
        continue;
      }
      entry = { size: info.size, mtimeMs: info.mtimeMs, days: googleDaysOf(text, info.mtimeMs) };
      cache.files[file] = entry;
      dirty = true;
    }
    for (const [day, amount] of Object.entries(entry.days)) {
      total += amount;
      if (day === todayKey) today += amount;
      if (day >= weekKey && day <= todayKey) week += amount;
      if (day >= monthKey && day <= todayKey) month += amount;
    }
  }

  if (dirty) await saveCache(cacheFile, cache);
  if (total === 0 && !showZero) return null;
  return { today, week, month, total };
}

async function sessionFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await sessionFiles(path)));
    else if (entry.name.endsWith(".jsonl")) found.push(path);
  }
  return found;
}

async function loadCache(file: string): Promise<CacheFile> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as CacheFile;
    if (parsed?.version === 1 && parsed.files && typeof parsed.files === "object") return parsed;
  } catch {}
  return { version: 1, files: {} };
}

async function saveCache(file: string, cache: CacheFile): Promise<void> {
  try {
    await mkdir(dirname(file), { recursive: true });
    const temporary = join(dirname(file), `.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(cache));
    await rename(temporary, file);
  } catch {}
}

function timestampOf(entryTimestamp: unknown, messageTimestamp: unknown, fallback: number): number {
  if (typeof entryTimestamp === "string") {
    const parsed = Date.parse(entryTimestamp);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof messageTimestamp === "number" && Number.isFinite(messageTimestamp) && messageTimestamp > 0) {
    return messageTimestamp;
  }
  return fallback;
}
