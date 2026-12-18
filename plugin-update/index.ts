import { updates } from "./batch.ts";
import { plugins } from "./plugins.ts";

updates.extend("Plugins", (home, passe) => plugins(home, undefined, undefined, undefined, passe.settingsProblems?.bind(passe)));
export const activity = updates.activity;
