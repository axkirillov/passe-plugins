# passe-plugins

Plugins for [passe](https://github.com/axkirillov/passe). passe loads every folder in
`~/.task/plugins/` that has an `index.ts`. Link a plugin from this repository into place:

```sh
mkdir -p ~/.task/plugins
ln -s ~/development/repos/axkirillov/passe-plugins/fixer ~/.task/plugins/fixer
```

The `"type": "module"` in this repository's `package.json` is what lets passe import the
TypeScript directly, so link the folder, not a copy of it.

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
