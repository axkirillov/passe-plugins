import { upgrade } from "./profile.ts";
import { updates } from "./releases.ts";

export const activity = updates("claude", true, upgrade("claude"));
