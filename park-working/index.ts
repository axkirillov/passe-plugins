type Result = { ok: true; note: string } | { ok: false; why: string };
type Row = { worktree: string; park(): Promise<Result> };

export const lineButton = {
  group: "working",
  label: "Park all working",
  async run(rows: readonly Row[]): Promise<Result> {
    if (!rows.length) return { ok: true, note: "No working sessions to park." };
    const results = await Promise.all(rows.map(async row => {
      try { return await row.park(); }
      catch (error) { return { ok: false as const, why: `${row.worktree}: ${error instanceof Error ? error.message : String(error)}` }; }
    }));
    const failures = results.flatMap(result => result.ok ? [] : [result.why]);
    const asked = rows.length - failures.length;
    const note = `Asked ${asked} working ${asked === 1 ? "session" : "sessions"} to park.`;
    return failures.length ? { ok: false, why: [note, ...failures].join("\n") } : { ok: true, note };
  },
};
