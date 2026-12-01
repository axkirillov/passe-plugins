# passe-plugins

Plugins for [passe](https://github.com/axkirillov/passe). Install plugins from this repository with
`passe plugin install`:

```sh
passe plugin install axkirillov/passe-plugins
```

Or install one plugin by name, or from a local checkout:

```sh
passe plugin install axkirillov/passe-plugins merge
passe plugin install ~/development/repos/axkirillov/passe-plugins
```

Update installed plugins later with `passe plugin update`.

## fixer

Offers **fix** (key `f`) on failures under Activity and on the red line in passe's cards. Pressing it
starts one session with the failures in its task.

- `fixer/plugin.json` holds the settings:
  - `model`: an alias or a model ID from `~/.task/models.json`. Left out, `defaults.fixer` in
    `models.json` is used, then passe's default Claude model.
  - `repo`: the repository the worktree is made in. Left out, passe's scratch repository.
  - `prompt`: the file with the instructions, relative to the plugin folder. Left out, `prompt.md`.
- `fixer/prompt.md` follows the failures in the task. It has the session check for another session
  on the same cause, check whether the installed build already has the fix, find and fix the cause,
  and add an inbox item about keeping the error from happening again.

The worktree is named `fix-<title>-<MMDD-HHMMSS>`, or `fix-N-failures-<MMDD-HHMMSS>` for several.

## merge

Provides `passe merge '<command>' --message <file.md>`, the merge ask card, and the `merge` agent
skill.

- Reads every PR the command links (or the branch's PR if none is linked) and records each head
  commit before enabling **Merge** (`⌘M`).
- **Merge** (`⌘M`) closes the card, verifies no new commits arrived, runs the merge command in the
  session's worktree under Activity, verifies GitHub merged every PR, and returns the result to the
  waiting `passe merge` call.
- **Not yet** sends the card document back with any inline edits, or `the user replied with "not yet"`.
- **Diff** (`⌘D`) runs `gh pr diff` and opens the patch in an editable relay document. Editing and
  accepting the diff closes the merge card and sends the diff edits back to `passe merge`; accepting
  without edits or closing returns to the merge card.
- **Open PR** (`⌘O`) opens each PR in the browser.
