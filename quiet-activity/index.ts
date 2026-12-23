type Update = { id: string; title: string; state: string; gone?: true };

const hidden: Record<string, readonly string[]> = {
  Waking: ["running", "success"],
  Done: ["success"],
};

export const activity = {
  onPost<U extends Update>(update: U): (U & { gone: true }) | undefined {
    if (update.gone || !hidden[update.title]?.includes(update.state)) return undefined;
    return { ...update, gone: true };
  },
};
