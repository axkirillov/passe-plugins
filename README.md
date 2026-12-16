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

## CLI updates and Codex hook review

Install any of these Activity plugins independently and restart Passe. Update checks run on startup and hourly. Each offer shows the installed version, available stable release and machine. Clicking **Update** runs the installer and checks the resulting CLI version. An offer alone changes nothing.

| Plugin | Action |
| --- | --- |
| `codex-update-mac` | Run the standalone `codex update` on macOS. |
| `codex-update-vm` | Update the VM's Codex CLI and code mode host together. |
| `claude-update-vm` | Update Claude Code from the Linux ARM64 release manifest. |
| `pi-update-mac` | Update the Mac's Pi CLI. This replaces the bundled Pi Activity offer while installed. |
| `pi-update-vm` | Update the VM's own Pi CLI. A launcher shared with the host is rejected. |
| `codex-hook-review` | Check Passe's PreToolUse hook on the Mac and configured machines every five minutes. **Review hook** opens Terminal on the selected machine. Review the hook in `/hooks` and quit Codex. The plugin never grants trust. |

```sh
passe plugin install axkirillov/passe-plugins codex-update-mac codex-update-vm claude-update-vm pi-update-mac pi-update-vm codex-hook-review
```

VM actions use the installed `machines` plugin. Hook review also needs `provider` and a shared plugins directory. It asks the Codex app server for the hook list in each machine's configured Codex home without opening a thread. Pi uses `pi update --self --no-approve` so sharing settings does not cause a CLI update to change extensions on both machines. The Mac's existing Update Pi menu command still covers extensions.

The two Nix updaters expect an active `vm` profile entry from a shared local ARM Linux flake ending in `/vm`. The flake defines the Codex version and two SHA-256 hashes in `codexPin` (`version`, `cli`, `host`) and Claude in `claudePin` (`version`, `checksum`). Each card checks the active profile against the flake, edits only its own values in `vm/flake.nix` and runs `passe vm install`. Git stays untouched. If installation fails while the old profile is still active, the plugin restores the previous flake unless it has been edited concurrently.

## provider

This plugin runs the Codex harness and schedules optional preference sync from the Passe window. To enable it, set `"syncTo": ["passe-linux"]` in the installed provider's `plugin.json`, using names from the machines plugin. The default is an empty list. Restart Passe after updating the plugin. It checks at startup and every five minutes, independently of Codex launches.

The guest needs Python 3.11 or newer and its own regular `~/.codex/config.toml`. The machines plugin must list shared paths covering the host's Codex configuration and the installed provider. The host controls `model`, `model_reasoning_effort`, `service_tier`, `personality` and `model_auto_compact_token_limit`. Guest edits to those fields are replaced on the next sync. Removing a field on the host clears the guest override. An empty source, invalid TOML or a detected concurrent edit stops the write. Passe reports failures in Activity and retries automatically. Hook approvals, project trust and other local settings stay on each machine.

Install with `passe plugin install axkirillov/passe-plugins provider` on a Passe build with
version 1 harness plugins. The folder name keeps the reviewed hook path stable. The harness
ID is `codex`. It runs independently of Claude Code and pi. Use Node 24 or newer and a signed-in
Codex CLI with its code-mode host. CI targets 0.177.4. Review the Passe PreToolUse hook with
`node ~/.task/plugins/provider/review.ts` before first use. The driver checks hook trust and the
sandbox before sending a work prompt.

Choose `"agent": "codex"` in `~/.task/models.json` for each OpenAI entry you want Codex to run.
Keep the full `openai/` or `openai-codex/` spec. Set the expo and editor independently.
If you restrict `harnesses` in `passe.json`, include `codex` to enable launches and scheduled sync.
When migrating, move the appropriate default to `defaults.codex` and update or remove
`defaults.pi`. The old `openai` and `models` plugin settings apply only to older Passe builds.
Keep the plugin installed to resume existing threads.

Example settings in `~/.task/plugins/provider/plugin.json` follow.

```json
{
  "syncTo": [],
  "skills": [],
  "instructions": [],
  "checks": [],
  "mcpServers": []
}
```

The `skills`, `instructions` and `checks` lists optionally name additional skills directories, instruction files and executable Bash checks (`.mjs` runs under Node). Paths may start with `~/`. A check receives a PreToolUse JSON object on stdin. Exit successfully with no output or an explicit allow, or deny with a nonzero exit or a deny decision. These are command checks, not a sandbox. They do not cover every tool path, including input to an already running shell. The provider also rejects direct Bash calls to `security find-generic-password` and `security dump-keychain`. No pi extensions or pi Auto classifier run in Codex.

Set `"mcpServers": ["braze"]` to allow a server named `braze` in Codex work sessions. Configure and authenticate each server in the session machine’s Codex home first. The list defaults to empty. Passe keeps Codex’s own enablement and tool permissions for listed servers and disables every other server. Expo and editor sessions always disable all servers. Use letters, digits, hyphens and single underscores in server names. A trailing underscore would conflict with the tool name separator. Relaunch the session after changing the list.

By default, work sessions use workspace-write with shell networking off and approvals disabled. To use native Codex Auto-review on requests for additional permissions, add `reviewedWorkspace` to the installed provider settings. The example grants network access to shell commands and read-only background jobs, and lets the model write to the specified extra directory. Only include directories you intend to make writable. Paths resolve on the session machine. Existing directories are canonicalized and missing paths are skipped. Codex may still protect paths such as Git metadata. Auto-review only evaluates actions that require approval. The driver checks the effective policy before submitting the first message and declines any remaining manual approval prompts.

```json
{
  "terminal": ["example-task-id"],
  "reviewedWorkspace": {
    "networkAccess": true,
    "writableRoots": ["~/development/repos"]
  }
}
```

Set `codexHome` to give Passe its own Codex home on a platform, for example `"codexHome": {"darwin": "~/.codex-passe"}`. Keys are Node platform names; the session machine picks its own entry, and a platform without one keeps the default `~/.codex`. Passe threads then stay out of the ChatGPT app and Codex CLI on that machine. The new home needs its own sign-in and its own review of the hook: run `CODEX_HOME=~/.codex-passe codex login`, then `node ~/.task/plugins/provider/review.ts`, which uses the configured home. Preference sync still reads `~/.codex/config.toml`. Threads started in the old home resume only after their rollout files are copied to the same place under the new home's `sessions` folder.

Set `terminal` to a list of Passe task IDs to try the native Codex terminal on specific tasks, or `true` for all interactive Codex tasks. The default is `false`. This setting selects the interface independently of `reviewedWorkspace`, which applies to all Codex work sessions on their next launch. Remove `reviewedWorkspace` to return to the default permissions.

The driver stores the thread ID and summary transcript under `~/.task/harnesses/codex/sessions`. It can resume old provider journals in their original location even when pi is disabled. Codex owns the full thread, including tool outputs. Existing conversations keep their driver. With the terminal enabled, the session host runs the Codex CLI from launch. Line attaches to the existing terminal, so closing the viewer leaves the conversation running. The CLI connects through a private, single-client Unix socket. Passe owns the thread, model, effort, approval policy and tools. Commands to switch threads, run direct shell commands or change these settings are unavailable. Use a handoff to switch an existing run. Without a terminal, the progress display accepts pasted prompts. A message during work can steer the current turn. A pending Relay still waits for a reply. `passe_relay` waits for edits, `passe_background` notifies the thread after a read-only sandboxed job, and `passe_action` handles lifecycle commands. Expo uses a read-only thread with `passe_route` for routing and no shell; the settings editor uses an ephemeral read-only thread without routing actions. The plugin and CLI must be available on the machine that runs the session.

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

## worktrees

Install with `passe plugin install axkirillov/passe-plugins worktrees`. After Passe creates, restores or rebuilds a local worktree, the plugin links files and folders from the main repository into it. List them in `~/.task/plugins/worktrees/plugin.json`:

```json
{
  "link": ["AGENTS.md", "CLAUDE.md", ".claude/skills/*", ".pi/skills/*", ".agents/skills/*"],
  "exclude": ["/.pi"]
}
```

- Each entry is a path relative to the main repository.
- An entry ending in `/*` makes the folder in the worktree if needed and links each entry of the main repository's folder into it one by one, so a folder Git tracks can sit beside linked ones.
- Each link is a symlink to the main repository's file or folder; a symlink there is followed to its target.
- Nothing is linked where the worktree already has something, or through a symlink in the worktree.
- Without `link`, or with an empty list, nothing is linked.

`exclude` is a separate list of Git ignore patterns for both local and machine clones. The shipped setting, `["/.pi"]`, ignores the root `.pi` path in ordinary `git status` and `git add`. Linking `AGENTS.md` does not ignore it. Updates preserve your existing `plugin.json`; add `exclude` there to opt in on an older installation.

When Passe creates, restores or rebuilds a worktree, the plugin updates its marked section of the clone’s `.git/info/exclude`. The main checkout and all linked worktrees share these rules. To clear that section on the next such event, use `"exclude": []` or omit the setting. Unmarked rules, including any from older versions, are left alone. Tracked files are unaffected.

Linking on a machine is left to the `machines` plugin, which uses the same linking code and its own `link` per machine. Requires a Passe build with the `worktree-hook.ts` hook.

## usage

Install with `passe plugin install axkirillov/passe-plugins usage` to show the Limits pane and enable `passe --usage`. Requires a Passe build with the `usage` hook. Claude reads subscription limits using the macOS keychain; Codex asks pi for its OAuth bearer and reads its subscription windows. Gemini totals direct Google costs from local pi transcripts; it makes no network call. The plugin does not pause or signal sessions.

Choose which sources to read in `~/.task/plugins/usage/plugin.json`. The default is `{"providers":["claude","codex","gemini"]}`. List only the providers you want, or use `[]` for none. Edits apply to the open pane and the next CLI call. Disabled providers are not polled or shown, even when cached.

Claude and Codex poll independently, usually every five minutes and every minute near a limit. Failures back off and preserve the last usable numbers. The CLI reuses each provider’s entry in `~/.relay/usage.json` for ten minutes. Credentials stay in memory and never enter the cache. Removing the plugin stops these reads and hides Limits, without changing per-task token reports.

## fixer

Offers **fix** (key `f`) on failures under Activity and on the red line in passe's cards. Pressing it
starts one session with the failures in its task.

- `fixer/plugin.json` holds the settings:
  - `model`: an alias or a model ID from `~/.task/models.json`. Left out, `defaults.fixer` in
    `models.json` is used, then the default model on the first catalog harness.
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

## line-switcher

Adds **Switch to** to a live session’s row menu. Choose a family, a model version and an effort, or take an alias directly. The menu is the same on all harness rows. Claude models also have a **with Chrome** choice when the session has a pane.

Edit `~/.task/plugins/line-switcher/plugin.json` to change the menu. `families` maps each family name to an ordered list of model IDs from `~/.task/models.json`, for example `"GPT": ["astra", "sol"]`. The plugin reads it each time the menu opens. IDs absent from the catalog are skipped; models not assigned to a family stay under **Other models**. Model specs, effort levels and aliases still come from the shared model catalog. Removing the plugin removes the switcher, not the parked-session or new-task picker.

## park-working

Install with `passe plugin install axkirillov/passe-plugins park-working`. Right-click **Working** and choose **Park all** to ask every session in that group to write its handoff and park, including triage workflows. Other groups are untouched. Activity reports how many requests were sent and names any sessions that could not be asked. Requires a Passe build with `lineButton` support.

## machines

[Run tasks in another machine](machines/README.md), route repositories to its worktrees and optionally tell the agent which environment it is using when the task starts.

## merge

Provides `passe merge '<command>' --message <file.md>`, the merge ask card, and the `merge` agent
skill.

- Before opening a card, the CLI reads every linked PR or the current branch’s PR if there are no
  links. If any lookup fails or a PR is closed or in draft, the session gets the error directly.
  The card uses the titles and head commits from that lookup.
- **Merge** (`⌘M`) closes the card, verifies no new commits arrived, runs the merge command in the
  session's worktree under Activity, verifies GitHub merged every PR, and returns the result to the
  waiting `passe merge` call.
- **Not yet** (`⌘Y`) sends the card document back with any inline edits, or `the user replied with "not yet"`.
- **Diff** (`⌘D`) runs `gh pr diff` and opens the patch in an editable relay document. Editing and
  accepting the diff closes the merge card and sends the diff edits back to `passe merge`; accepting
  without edits or closing returns to the merge card.
- **Open PR** (`⌘O`) opens each PR in the browser.
