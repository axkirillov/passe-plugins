---
name: pr-ledger
description: Use passe pr for every pull request operation, including creating, reading, reviewing, editing, checking and merging PRs.
---

# PR ledger

Use `passe pr` for all pull request operations inside a session. Use the same subcommands and flags as `gh pr` except for merging. For PR-related REST and GraphQL requests use `passe pr api` with the arguments to `gh api`. (Standalone shell wake commands passed to `passe schedule` run outside a session via `zsh -c`, so `gh` is expected there.)

Creating a PR with `passe pr create` links it to this task. If you already have a PR, including work begun before the ledger was installed, run `passe pr attach <URL>`. Use full GitHub PR URLs. Check the task's PRs with `passe pr links`. Reading or reviewing a PR leaves ownership unchanged. Use `passe pr detach <URL>` to correct a link. This leaves the PR open.

The merge card is the only way to merge a PR. Request approval through `passe pr merge`.

## Requesting a merge

Write a Markdown summary in the task's `artifacts/` folder explaining what the PR changes and why it is ready to merge. Use the full PR URL and the repository's merge method (`--squash`, `--rebase`, or `--merge`). Run the command **in the background**.

```sh
passe pr merge https://github.com/owner/repo/pull/7 --squash --message <file.md>
```

Do not push to the PR while the merge card is open; any new commit invalidates the merge.

## Pull requests that must merge first

When a PR must not merge before other PRs (in any repository), name them with `--after`, once per PR:

```sh
passe pr merge https://github.com/owner/api/pull/9 --squash --after https://github.com/owner/backend/pull/7 --message <file.md>
```

To add them to a PR whose merge card is already open or queued, run `passe pr after <URL> <URL that must merge first>...`. Print them with `passe pr after <URL>`, and remove one with `passe pr after --remove <URL> <URL>...`. Name only dependencies you know about; the card does not read PR descriptions.

The card shows what it waits for, and its Merge button reads Check again until GitHub shows every one merged. It never merges on its own.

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
