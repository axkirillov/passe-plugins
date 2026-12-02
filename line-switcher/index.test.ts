import assert from "node:assert/strict";
import { lineSwitcher, switchGroups } from "./index.ts";

const catalog = { models: ["neon", "sol", "other", "fable", "astra", "opus"].map(id => ({ id })), aliases: ["quick"] };
assert.deepEqual(lineSwitcher(catalog), [
  { label: "Claude", models: ["opus", "fable"] }, { label: "GPT", models: ["astra", "sol"] },
  { label: "Gemini", models: ["neon"] }, { label: "Other models", models: ["other"] }, { label: "Aliases", aliases: ["quick"] },
]);
assert.deepEqual(switchGroups({ models: [{ id: "v2" }], aliases: [] }, { families: { Empty: ["gone"], Custom: ["v1", "v2"] } }), [{ label: "Custom", models: ["v2"] }]);
for (const config of [null, {}, { families: [] }, { families: { A: "v1" } }, { families: { A: ["v1"], B: ["v1"] } }, { families: { Aliases: [] } }]) {
  assert.throws(() => switchGroups(catalog, config));
}
