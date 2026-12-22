type Result = { ok: true; note: string } | { ok: false; why: string };
type Row = { worktree: string; park(): Promise<Result> };

export const lineButton = {
  group: "working",
  label: "Park all",
  async run(rows: readonly Row[]): Promise<Result> {
    if (!rows.length) return { ok: true, note: "No working sessions to park." };
    const results = await Promise.all(rows.map(async row => {
      try {
        const result = await row.park();
        if (result.ok) return result;
        const name = row.worktree;
        if ([
          `${name} is no longer in this group.`,
          `${name}: Closing — waiting for its note.`,
          `${name}: Archiving — waiting for its note.`,
          `${name}: Parking — waiting for its note.`,
          `${name}: Scheduling — waiting for its note and condition.`,
        ].includes(result.why)) return { skipped: result.why };
        return result;
      } catch (error) { return { ok: false as const, why: `${row.worktree}: ${error instanceof Error ? error.message : String(error)}` }; }
    }));
    const skipped: string[] = [];
    const failures: string[] = [];
    for (const result of results) {
      if ("skipped" in result) skipped.push(result.skipped);
      else if (!result.ok) failures.push(result.why);
    }
    const asked = rows.length - failures.length - skipped.length;
    const summary = `Asked ${asked} working ${asked === 1 ? "session" : "sessions"} to park.`;
    const note = [summary, ...(skipped.length ? [`Skipped ${skipped.length}.`, ...skipped] : [])].join("\n");
    return failures.length ? { ok: false, why: [note, ...failures].join("\n") } : { ok: true, note };
  },
};
