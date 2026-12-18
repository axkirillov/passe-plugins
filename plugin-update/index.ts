import { updates } from "./batch.ts";
import { plugins } from "./plugins.ts";

updates.extend("Plugins", plugins);
export const activity = updates.activity;
