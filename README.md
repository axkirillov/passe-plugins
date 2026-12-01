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

## error-ledger

Tracks failures handed to an `errorAction` plugin in `~/.task/error-ledger.json` and shows one quiet
`↻` *being handled in …* card per session under Activity.

- Suppresses repeat occurrences of the same error id while it is in the ledger and counts them on
  the card as *came back N×*.
- Offers **go to it** for the handling session and a **dismiss** button that removes the entry from
  `~/.task/error-ledger.json` and removes the card from Activity so it stays gone across restarts
  and future occurrences show up as fresh failures.
- Automatically settles the entry and removes the card when the handling session finishes via Done.
- Restores open ledger entries when Activity loads.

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

## line-keys

Press `⌘F` (`Ctrl+Shift+F` off macOS) to navigate the session line. Press the letter shown on a
session group to switch to it. Navigation stays active. Each visible group takes the first unused
letter in its label, in display order. Rows get `1`–`9`, then the remaining letters. Press a row's
key to open its menu. `Escape` backs out of the menu first; outside a menu it releases the line.

## machines

[Run tasks in another machine](machines/README.md), route repositories to its worktrees and optionally tell the agent which environment it is using when the task starts.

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
