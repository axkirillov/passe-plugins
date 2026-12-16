import { updatePi, updates } from "./releases.ts";

export const activity = updates("pi", true, updatePi);
