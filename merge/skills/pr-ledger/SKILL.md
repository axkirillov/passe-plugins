---
name: pr-ledger
description: Use passe pr for every pull request operation, including creating, reading, reviewing, editing, checking and merging PRs.
---

# PR ledger

Use `passe pr` for all pull request operations. Use the same subcommands and flags as `gh pr` except for merging. For PR-related REST and GraphQL requests use `passe pr api` with the arguments to `gh api`.

Creating a PR with `passe pr create` links it to this task. If you already have a PR, including work begun before the ledger was installed, run `passe pr attach <URL>`. Use full GitHub PR URLs. Check the task's PRs with `passe pr links`. Reading or reviewing a PR leaves ownership unchanged. Use `passe pr detach <URL>` to correct a link. This leaves the PR open.

The merge card is the only way to merge a PR, even when the user has already said to merge or waived review. Never run `gh pr merge` or call a merge API. A command hook denies both. Request approval through `passe pr merge`. The user merges from the card with `⌘M`.

While merge reviews are paused the card still opens. The user can queue it until the pause ends or merge anyway. A queued request is still waiting, so do not submit it again.

## Requesting a merge

Write a Markdown summary in the task's `artifacts/` folder explaining what the PR changes and why it is ready to merge. Use the full PR URL and the repository's merge method (`--squash`, `--rebase`, or `--merge`). Run the command **in the background**.

```sh
passe pr merge https://github.com/owner/repo/pull/7 --squash --message <file.md>
```

Do not push to the PR while the merge card is open; any new commit invalidates the merge.

## Card behavior and outcomes

- Passe records the head commit of every linked PR when the card opens and verifies before running `⌘M` that no new commits arrived.
- With a diff review plugin installed, pressing `⌘D` opens the PR diff for review; if the user edits and accepts it, the merge card closes and their edits return to the session. Without one the card has no Diff button.
- Otherwise `passe pr merge` waits until the command finishes and GitHub shows the PR merged.

| Output | Exit | Next step |
| --- | --- | --- |
| `passe: #7 merged.` | 0 | Continue with the task. |
| `passe: #7 got new commits after the merge card opened…` | 1 | Review the new commits, then request again. |
| `passe: The merge command exited …` or `…has not merged #7 yet…` | 1 | Inspect the error, fix it, then request again. |
| `the user replied with "not yet"`, or a diff of the note or PR | 0 | Act on the user's feedback. |
