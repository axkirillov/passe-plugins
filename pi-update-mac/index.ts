import { updatePi, updates } from "./releases.ts";

export const activity = {
  ...updates("pi", false, updatePi),
  onPost(card: { state: string; id: string }) {
    if (process.platform === "darwin" && card.state === "offer" && /^pi-\d+\.\d+\.\d+$/.test(card.id)) return null;
  },
};
