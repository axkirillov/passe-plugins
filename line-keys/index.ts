type Chord = { type: string; key: string; meta?: boolean; control?: boolean; shift?: boolean; alt?: boolean };
type State = { groups: { id: string; title: string }[]; rows: { key: string }[] };
const alphabet = [..."abcdefghijklmnopqrstuvwxyz"];

function keys(state: State) {
  const unused = new Set(alphabet);
  const groups: Record<string, string> = {};
  for (const { id, title } of state.groups) {
    const letter = [...title.toLowerCase()].find(ch => unused.has(ch)) ?? unused.values().next().value;
    if (!letter) break;
    groups[id] = letter;
    unused.delete(letter);
  }
  const pool = [..."123456789", ...unused];
  const rows = Object.fromEntries(state.rows.slice(0, pool.length).map(({ key }, i) => [key, pool[i]]));
  return { groups, rows };
}

export const lineNavigation = {
  chord(press: Chord, mac: boolean) {
    if (press.type !== "keyDown" || press.alt || press.key.toLowerCase() !== "f") return false;
    return mac ? !!press.meta && !press.control && !press.shift : !!press.control && !!press.shift && !press.meta;
  },
  keys,
  onKey({ key, shift }: { key: string; shift: boolean }, state: State) {
    if (shift || !/^[1-9a-z]$/.test(key)) return { kind: "none" };
    const assigned = keys(state);
    const group = Object.entries(assigned.groups).find(([, letter]) => letter === key);
    if (group) return { kind: "group", id: group[0] };
    const row = Object.entries(assigned.rows).find(([, badge]) => badge === key);
    return row ? { kind: "row", key: row[0] } : { kind: "none" };
  },
};
