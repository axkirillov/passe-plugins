---
name: merge
description: Request a pull request merge through Passe's merge card using passe merge. Use when a PR is ready to merge or when a workflow phase calls for merging.
---

# Merging a pull request

Never run `gh pr merge` yourself. Ask the user through `passe merge`, and the user merges from the card with `⌘M`.

## Requesting a merge

1. Write a markdown summary explaining what the PR changes and why it is ready to merge in the task's `artifacts/` folder.
2. Build the exact merge command using the full PR URL and the repository's merge method (`--squash`, `--rebase`, or `--merge`).
3. Run `passe merge` **in the background** with the command quoted as a single argument:

```sh
passe merge 'gh pr merge https://github.com/owner/repo/pull/7 --squash' --message <file.md>
```

Do not push to the PR while the merge card is open; any new commit invalidates the merge.

## Card behavior and outcomes

- Passe records the head commit of every linked PR when the card opens and verifies before running `⌘M` that no new commits arrived.
- With a diff review plugin installed, pressing `⌘D` opens the PR diff for review; if the user edits and accepts it, the merge card closes and their edits return to the session. Without one the card has no Diff button.
- Otherwise `passe merge` waits until the command finishes and GitHub shows the PR merged.

| Output | Exit | Next step |
| --- | --- | --- |
| `passe: #7 merged.` | 0 | Continue with the task. |
| `passe: #7 got new commits after the merge card opened…` | 1 | Review the new commits, then request again. |
| `passe: The merge command exited …` or `…has not merged #7 yet…` | 1 | Inspect the error, fix it, then request again. |
| `the user replied with "not yet"`, or a diff of the note or PR | 0 | Act on the user's feedback. |
