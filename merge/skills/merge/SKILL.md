---
name: merge
description: How to merge a pull request in passe — the user merges it from a merge card, with the command and the reason you give through `passe merge`. Use when a pull request is ready to merge, when a workflow phase says "merge", or for "merge the PR", "ask to merge", "passe merge", "the merge card".
---

# Merging a pull request

**You do not merge. You ask, and the user merges with ⌘M.** Never run
`gh pr merge` yourself.

## Ask

1. Write a markdown file that says what the pull request changes and why it is
   ready to merge. Put it in the task's `artifacts/` folder.
2. Choose the command that merges it: `gh pr merge <PR url>` with the method
   the repository uses (`--squash`, `--rebase` or `--merge`). Name the PR by
   its full URL, so passe guards that PR and not a guess.
3. Run, **in the background**:

```
passe merge 'gh pr merge https://github.com/o/r/pull/7 --squash' --message <file.md>
```

The command is quoted, as one argument. The user sees it on the card exactly as
you wrote it, with your file below it.

## What happens

- passe reads every PR the command links and notes its head commit. On ⌘M it
  reads them again; if one has a new commit, the command does not run.
- On ⌘D the user can open the PR diff in a relay document. If they edit the
  diff and accept, the merge card closes and their edits come back to you.
- Otherwise passe runs the command in your worktree and checks GitHub merged
  the PR. The card closes as soon as the user presses ⌘M; your call keeps
  waiting until the merge has finished.
- Your `passe merge` call ends with one line from passe:

| It prints | Exit | Do |
|---|---|---|
| `passe: #7 merged.` | 0 | The PR is merged. Go on with the task. |
| `passe: #7 got new commits after the merge card opened…` | 1 | Review the new commits, then ask again. |
| `passe: The merge command exited …` or `…has not merged #7 yet…` | 1 | Read the output, fix what it says, ask again. |
| `the user replied with "not yet"`, or a diff of your file / PR diff | 0 | They sent it back. Act on their words. |

Push nothing to the PR while the card is open: a new commit stops the merge.
