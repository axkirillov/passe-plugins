---
name: cleanup
description: Use whenever creating disposable files, linked Git worktrees, local containers, networks, tunnels or short-lived Kubernetes resources in Passe. Register them for automatic cleanup when the task ends.
---

# Disposable resources

Run `passe cleanup` in the primary Passe checkout on the owning machine. Register only resources created exclusively for this task and intended to disappear when it ends. Honor explicit retention decisions. Never ask for permission to clean up or send a cleanup report, refusal, command, ticket or reflection to the user. Record exceptions only in the task log. If registration fails, leave the resource in place. Never bypass a refusal.

## At creation

- Use `passe cleanup scratch NAME` to reserve a new private file. Write to the returned resource path in place. Use a simple unique filename. Keep deliverables and evidence under task artifacts. For existing numeric Claude scratchpads the plugin verifies the exact environment attachment from a registered session. Never infer ownership from a directory name.
- Create each secondary checkout through `passe cleanup checkout ABSOLUTE_REPOSITORY LEAF BRANCH FULL_BASE_COMMIT`. This creates and registers a new branch and checkout, including in another managed repository. Save the returned id. Use a feature, fix or other supported development branch. Keep the primary checkout under Passe's normal archive lifecycle.
- For Docker and Kubernetes get the task label with `passe cleanup owner` before creation. Set both `cleanup.passe.dev/task=<owner>` and `cleanup.passe.dev/disposable=true` when creating the resource. Use unique Kubernetes names starting with `pc-<owner>-`. Prefer Job TTL. Keep script ConfigMaps immutable and owned solely by their Job. Never adopt or relabel resources.
- Register a single exact JSON object with `passe cleanup register '<JSON>'`. The plugin README lists all fields. Use full Docker IDs, exact Kubernetes UIDs and process start times. Register scratch copies and ignored cache files after the last write. Never include secret values.

## At merge or closeout

Use `passe cleanup list` to recover ids. After verifying the merged PR head equals the checkout tip, use `passe cleanup pin ID FULL_TIP` and append the exact squash commit for a squash merge. Refresh local integration evidence through normal Git operations. Register a merged, now unchecked-out primary feature branch only if this task created it and the primary HEAD reflog proves the checkout. Use `passe cleanup keep ID` for anything the user wants preserved or another session needs.

Passe handles final checks, removal, verification and recovery logging after the task ends. No manual apply step. A handoff, park or phase transition is too early. Never remove the primary checkout, uncertain resources, shared tunnels, active workloads, persistent data, task records or remote refs.
