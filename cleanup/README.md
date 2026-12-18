# Task cleanup

Install with `passe plugin install axkirillov/passe-plugins cleanup`. Requires Passe with plugin commands, skills and the activity hooks for startup and task completion. The plugin runs on the configured macOS host and its shared-home OrbStack guest `passe-linux`. It uses the system Python 3 interpreter on the owning machine. No additional CLI installation or scheduled service is needed.

[The plugin skill](skills/cleanup/SKILL.md) explains when to register resources. The commands return an id and exact resource, except for `owner` (the label), `list` (the registry) and `keep` or `pin` (the id). The calling live Passe session determines the task and machine. A registration authorizes retirement at final completion, subject to all resource checks. Register only disposable resources.

## Registration fields

Each `passe cleanup register` argument is one JSON object with `kind` and the fields in its row. No commands, selectors, arbitrary paths or additional fields are accepted as actions.

| Kind | Fields | Restrictions |
|---|---|---|
| scratch | path | Single closed regular file directly under task scratch or a registered private Claude scratchpad. Numeric scratchpads require a matching environment attachment and allow individual nested files. Prefer `passe cleanup scratch NAME` for new files. |
| cache | path | Exact ignored, untracked PHP tool cache in the primary checkout. |
| branch | tree, branch, tip, optional squash | Primary checkout path, local branch, full merged head and optional full squash commit. Requires checkout history and an unchecked-out ref. |
| container | id | Full local Docker ID with both creation labels, no mounts or restart policy. |
| network | id | Full labelled local bridge ID. Must be empty after container cleanup. |
| port-forward | pid, port, started_at | Single loopback listener launched from this task. Record the trimmed LC_ALL=C TZ=UTC ps -p PID -o lstart= value at creation. |
| tunnel | config, pid, started_at | Task-only DB CLI config named cleanup-OWNER-SUFFIX. Use the exact PID and start timestamp from DB tunnel state. |
| job | context, namespace, name, uid | Labelled, standalone terminal Job on an allowed shop cluster. |
| configmap | context, namespace, name, uid, job, job_uid | Immutable labelled script map owned solely by that finished Job. No other consumers, including custom controllers or external readers. |

Create secondary checkouts with `passe cleanup checkout` as described in the skill. The plugin records the actual creation, repository, branch, checkout identity and initial reflogs. A later log attachment cannot substitute for creation. A squash must be reachable on the default integration branch, have a parent in the head history and match the full head tree.

## Lifecycle and recovery

Only the final task event queues registered machines. Startup and periodic local checks resume pending work. A worker locks its task registry, verifies that sessions have released it, persists a plan for each eligible resource, rechecks identities, then verifies each result. A busy file can wait for three further checks. An interrupted mutation is verified without repeating it. Denied or inconclusive actions do not fall back to another removal method. No historical inventories are imported.

Private records and completion notices live under the Passe task home in `cleanup/`. The task log links to a resource history per machine. A file can be restored from its recorded Trash path. To recover a checkout, first restore the deleted local branch at the logged tip, then return the checkout and its sibling `registration.gitdir` to the recorded original paths. Containers, networks, stopped processes and accepted Kubernetes deletions have no Trash recovery. Only disposable instances belong in the registry.
