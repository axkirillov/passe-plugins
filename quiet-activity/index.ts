type Update = { id: string; title: string; state: string; gone?: true };

const progress = ["running"];
const success = ["success"];
const both = ["running", "success"];

const hidden: Record<string, readonly string[]> = {
  Waking: both,
  Snoozing: both,
  Scheduling: both,
  Opening: both,
  Done: success,
  "fix started": success,
  "Login verified": success,
  "Claude Code login renewed": success,
  "Worktree removed": success,
  "Worktrees removed": success,
  "Task started": success,
  "Task ended without retry": success,
  "Launch retired": success,
  "Routing the task again": success,
  "Workflow retried": success,
  "Workflow resumed": success,
  "Workflow unblocked": success,
  "Ending the task": progress,
  Parking: progress,
  Archiving: progress,
  Closing: progress,
  Restarting: progress,
  "Bringing it back": progress,
  "Asking again": progress,
  Merging: progress,
  "Posting to Slack": progress,
  "Logging in": progress,
};

export const activity = {
  onPost<U extends Update>(update: U): (U & { gone: true }) | undefined {
    if (update.gone || !hidden[update.title]?.includes(update.state)) return undefined;
    return { ...update, gone: true };
  },
};
