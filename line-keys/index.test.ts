import assert from "node:assert/strict";
import { lineNavigation as nav } from "./index.ts";

const cmdF = { type: "keyDown", key: "F", meta: true };
const ctrlShiftF = { type: "keyDown", key: "F", control: true, shift: true };
assert.equal(nav.chord(cmdF, true), true);
assert.equal(nav.chord(ctrlShiftF, false), true);
assert.equal(nav.chord(cmdF, false), false);
assert.equal(nav.chord(ctrlShiftF, true), false);
for (const extra of [{ shift: true }, { alt: true }, { control: true }, { type: "keyUp" }, { key: "p" }]) {
  assert.equal(nav.chord({ ...cmdF, ...extra }, true), false);
}

const groups = ["active", "away", "waiting"].map(title => ({ id: title, title }));
const rows = Array.from({ length: 40 }, (_, i) => ({ key: `session:${i}` }));
const state = { groups, rows };
const assigned = nav.keys(state);
assert.deepEqual(assigned.groups, { active: "a", away: "w", waiting: "i" });
assert.equal(Object.values(assigned.rows).join(""), "123456789bcdefghjklmnopqrstuvxyz");
for (const [id, key] of Object.entries(assigned.groups)) {
  assert.deepEqual(nav.onKey({ key, shift: false }, state), { kind: "group", id });
}
for (const [row, key] of Object.entries(assigned.rows)) {
  assert.deepEqual(nav.onKey({ key, shift: false }, state), { kind: "row", key: row });
}
for (const key of ["0", "ArrowLeft", "ArrowRight", "Escape"]) {
  assert.deepEqual(nav.onKey({ key, shift: false }, state), { kind: "none" });
}
assert.deepEqual(nav.onKey({ key: "w", shift: true }, state), { kind: "none" });
assert.deepEqual(nav.keys({ groups: groups.slice(1), rows: [] }), { groups: { away: "a", waiting: "w" }, rows: {} });
