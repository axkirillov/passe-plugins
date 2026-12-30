# passe-plugins

## Using the configuration

My Passe setup lives in `init.ts`. I link this checkout at `~/.passe/config` and keep a
single line in the local `~/.passe/init.ts` file.

```ts
export { default } from "./config/init.ts";
```

The script selects the Passe components by path and loads the other scripts from this checkout.
Existing local installations of machines, provider, slack-post, usage and worktrees take
precedence so the trusted hook and local settings keep their paths. Keep private settings and
task data outside this repository. Passe reloads an edited script by itself.

## Installing individual plugins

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

## Batch updates

Install `plugin-update` alone for installed plugins. Add `tool-update` for one **Update all** action covering plugins and configured tools. Restart Passe after installation.

```sh
passe plugin install axkirillov/passe-plugins plugin-update tool-update
```

Activity checks at startup and every 15 minutes. If a machine version check fails, Activity finishes the other checks, waits ten seconds and retries each failed machine check once. The offer lists available releases and any remaining failures. Clicking **Update all** runs the listed updates, continues after independent failures and reports the results. **Recheck** refreshes the list. Restart Passe to load changed plugin code. Passe updates defaults it installed from `init.ts` with the app. **Update all** skips those folders.

### Plugin releases

When a GitHub request fails, Activity finishes checking the other repositories, waits ten seconds once and retries failed lookups. Access errors, a missing `gh` and invalid releases skip the immediate retry. Activity shows the reason and checks again on its usual 15-minute schedule.

A GitHub rate limit pauses every repository at once, because the quota belongs to the account. The pause lasts until GitHub's `Retry-After` time, or the quota reset when no requests remain, or one minute when GitHub names neither. No GitHub request goes out during the pause. Activity retries automatically when the pause ends. The pause itself raises no warning. Other errors and available updates remain visible for that check. A Passe restart forgets the pause.

After both the test suite and the Codex contract pass on main, GitHub Actions publishes a [release](https://github.com/axkirillov/passe-plugins/releases/latest) named `build-<seven commit characters>` with a source bundle. The updater uses Git and an authenticated `gh` to check GitHub installations from repositories that publish this way, including Passe. Local installations and other Git hosts are skipped. The manual `passe plugin update` command still follows the installation source directly.

If a plugin is missing from the latest release, Activity checks for its `index.ts` on `main`. While a GitHub Actions push run for that commit is queued or running, Activity quietly rechecks once a minute. Other plugins can still update. If the file is absent on `main` or the run ends without publishing the plugin, Activity reports the missing plugin. Only published builds supply updates.

The updater compares files with the release tree, checks out the matching tag, verifies its full commit and validates the files before replacing changed plugins together per repository. It preserves installed `plugin.json` settings. With a Passe build that offers `settingsProblems`, it checks them against the new build's `settings.schema.json` and keeps the installed build of that repository when they do not fit. It records a hash of each installed file in `.passe-plugin.json`. A plugin whose files were edited in place since then is not updated, and the card lists the edited files; move the edits to the repository or reinstall to replace them. Plugins installed before the hashes existed have no record, so their local changes are replaced, including files removed upstream. Previous directories remain under `~/.passe/plugin-backups/`. Each check refreshes the files behind an unchanged offer, so updating one plugin by name between checks leaves the offer usable. Local edits found by a check replace the offer with a new card to review. Edits after the last check stop the swap and a failure rolls back that repository.

### Configuring tools

Edit [tool-update/plugin.json](tool-update/plugin.json) in the installed plugin and restart Passe. Target names are labels. A local target can limit checks by Node platform. A remote target selects a `machine` by name or uses `*` for all machines configured in the `machines` plugin. Remove unused targets and their install entries. Each tool defines a version command, an HTTPS release source and one installer per target. Commands are argument arrays. For example, this complete configuration checks a local CLI against a JSON endpoint.

```json
{
  "targets": { "Workstation": { "platform": "darwin" } },
  "tools": [{
    "name": "Example",
    "check": ["example", "--version"],
    "release": { "url": "https://example.org/latest.json", "path": "version", "prefix": "v" },
    "install": { "Workstation": { "command": ["example", "update"] } }
  }]
}
```

Omit `path` for a plain text version. Versions use three numeric components. `skipIfSet` lists environment variables that disable checks. `replaceOffer` suppresses a matching local Activity offer by ID prefix and version. `requireLocal` rejects a launcher in a shared folder.

The defaults run standalone Codex on macOS, update Pi separately on the Mac and VM, and use Nix for VM Codex and Claude Code. The Atlassian `twg` CLI updates on the Mac with `twg upgrade`, which also refreshes any `twg` agent skills installed there. Mac Claude keeps its own automatic updates. Pi updates only the CLI, leaving shared extensions to the **Update Pi** menu command.

Nix targets require the `machines` plugin and an active `vm` profile backed by a shared locked flake. The supplied ARM Linux configuration maps release assets and manifest fields to SHA-256 values in `codexPin` and `claudePin`. The plugin checks the active profile against the flake, edits the configured version and hashes together in `vm/flake.nix`, runs `passe vm install` once per machine and verifies the installed versions. The edits stay local. If installation fails and the old profile remains active, the plugin restores the previous flake unless it changed concurrently.

## Codex hook review

```sh
passe plugin install axkirillov/passe-plugins codex-hook-review
```

This independent Activity plugin requires `provider` and checks Passe’s PreToolUse hook every five minutes. With a Passe build that supports `beforeWorktree`, the provider also checks approval on the selected machine before creating a worktree. A missing approval brings **Review hook** back to Activity immediately. After review, retry with the same name. The driver checks the hook again in the new worktree. It also checks configured machines with `machines` and a shared plugins directory. **Review hook** opens Terminal on the selected machine. Review the hook in `/hooks` and quit Codex. The plugin never grants trust.

## provider

This plugin runs the Codex harness and schedules optional preference sync from the Passe window. To enable it, set `"syncTo": ["passe-linux"]` in the installed provider's `plugin.json`, using names from the machines plugin. The default is an empty list. Restart Passe after updating the plugin. It checks at startup and every five minutes, independently of Codex launches.

The guest needs Python 3.11 or newer and its own regular `~/.codex/config.toml`. The machines plugin must list shared paths covering the host's Codex configuration and the installed provider. The host controls `model`, `model_reasoning_effort`, `service_tier`, `personality` and `model_auto_compact_token_limit`. Guest edits to those fields are replaced on the next sync. Removing a field on the host clears the guest override. An empty source, invalid TOML or a detected concurrent edit stops the write. Passe reports failures in Activity and retries automatically. Hook approvals, project trust and other local settings stay on each machine.

Install with `passe plugin install axkirillov/passe-plugins provider` on a Passe build with
version 1 harness plugins. The folder name keeps the reviewed hook path stable. The harness
ID is `codex`. It runs independently of Claude Code and pi. Use Node 24 or newer and a signed-in
Codex CLI with its code-mode host. CI targets 0.177.4. Review the Passe PreToolUse hook with
`node ~/.passe/plugins/provider/review.ts` before first use. The driver checks hook trust and the
sandbox before sending a work prompt.

List the models Codex runs under `models` in this plugin's `plugin.json`, each with an `id`,
`label`, the full `openai/` or `openai-codex/` `spec` and its `efforts`, and name the starting one
in `default`. Model IDs must be unique across harnesses. Passe moves `"agent": "codex"` entries and
`defaults.codex` from an old `~/.passe/models.json` here once at startup. Set the expo independently.
If you restrict `harnesses` in `passe.json`, include `codex` to enable launches and scheduled sync.
`openai` and `drivers` (a driver per full spec, formerly `models`) apply only to older Passe builds.
Keep the plugin installed to resume existing threads.

Example settings in `~/.passe/plugins/provider/plugin.json` follow.

```json
{
  "syncTo": [],
  "skills": [],
  "instructions": [],
  "checks": [],
  "mcpServers": []
}
```

Codex work sessions pick up skills from enabled Passe plugins at launch and on resume. There is no need to list those directories in `skills`. Expo skips plugin skills.

The `skills`, `instructions` and `checks` lists optionally name additional skills directories, instruction files and executable Bash checks (`.mjs` runs under Node). Paths may start with `~/`. A check receives a PreToolUse JSON object on stdin. Exit successfully with no output or an explicit allow, or deny with a nonzero exit or a deny decision. These are command checks, not a sandbox. They do not cover every tool path, including input to an already running shell. The provider also rejects direct Bash calls to `security find-generic-password` and `security dump-keychain`. No pi extensions or pi Auto classifier run in Codex.

Set `"mcpServers": ["braze"]` to allow a server named `braze` in Codex work sessions. Configure and authenticate each server in the session machine’s Codex home first. The list defaults to empty. Passe keeps Codex’s own enablement and tool permissions for listed servers and disables every other server. Expo sessions always disable all servers. Use letters, digits, hyphens and single underscores in server names. A trailing underscore would conflict with the tool name separator. Relaunch the session after changing the list.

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

Set `codexHome` to give Passe its own Codex home on a platform, for example `"codexHome": {"darwin": "~/.codex-passe"}`. Keys are Node platform names; the session machine picks its own entry, and a platform without one keeps the default `~/.codex`. Passe threads then stay out of the ChatGPT app and Codex CLI on that machine. The new home needs its own sign-in and its own review of the hook: run `CODEX_HOME=~/.codex-passe codex login`, then `node ~/.passe/plugins/provider/review.ts`, which uses the configured home. Preference sync still reads `~/.codex/config.toml`. Threads started in the old home resume only after their rollout files are copied to the same place under the new home's `sessions` folder.

Set `terminal` to a list of Passe task IDs to try the native Codex terminal on specific tasks, or `true` for all interactive Codex tasks. The default is `false`. This setting selects the interface independently of `reviewedWorkspace`, which applies to all Codex work sessions on their next launch. Remove `reviewedWorkspace` to return to the default permissions.

The driver stores the thread ID and summary transcript under `~/.passe/harnesses/codex/sessions`. It can resume old provider journals in their original location even when pi is disabled. Codex owns the full thread, including tool outputs. Existing conversations keep their driver. With the terminal enabled, the session host runs the Codex CLI from launch. Line attaches to the existing terminal, so closing the viewer leaves the conversation running. The CLI connects through a private, single-client Unix socket. Passe owns the thread, model, effort, approval policy and tools. Commands to switch threads, run direct shell commands or change these settings are unavailable. Use a handoff to switch an existing run. Without a terminal, the progress display accepts pasted prompts. A message during work can steer the current turn. A pending Relay still waits for a reply. `passe_relay` waits for edits, `passe_background` notifies the thread after a read-only sandboxed job, and `passe_action` handles lifecycle commands. Expo uses a read-only thread with `passe_route` for routing and no shell. The plugin and CLI must be available on the machine that runs the session.

## error-ledger

Tracks failures handed to an `errorAction` plugin in `~/.passe/error-ledger.json` and shows one quiet
`↻` *being handled in …* card per session under Activity.

- Does nothing on a Passe that shows the working session on the failure's own card (`linksErrors`).
- Suppresses repeat occurrences of the same error id while it is in the ledger and counts them on
  the card as *came back N×*.
- Offers **go to it** for the handling session and a **dismiss** button that removes the entry from
  `~/.passe/error-ledger.json` and removes the card from Activity so it stays gone across restarts
  and future occurrences show up as fresh failures.
- Automatically settles the entry and removes the card when the handling session finishes via Done.
- Restores open ledger entries when Activity loads.

## worktrees

Install with `passe plugin install axkirillov/passe-plugins worktrees`. After Passe creates, restores or rebuilds a local worktree, the plugin links files and folders from the main repository into it. List them in `~/.passe/plugins/worktrees/plugin.json`:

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

Choose which sources to read in `~/.passe/plugins/usage/plugin.json`. The default is `{"providers":["claude","codex","gemini"]}`. List only the providers you want, or use `[]` for none. Edits apply to the open pane and the next CLI call. Disabled providers are not polled or shown, even when cached.

The plugin also gives passe the prices for the token usage view's costs (the `prices` capability).
They are `prices` in the same file: dollars per million tokens for each model, as `input`, `output`,
`cacheRead`, `cacheWrite5m` and `cacheWrite1h`. A model takes the price of its own name or of the
longest name it starts with. Edit them under **Task ▸ Plugin Settings… ▸ usage**. A new install
ships the current Claude prices; updates keep an installed `plugin.json`, so add `prices` there on an
older installation, for example from an old `~/.passe/prices.json`.

Claude and Codex poll independently, usually every five minutes and every minute near a limit. Failures back off and preserve the last usable numbers. The CLI reuses each provider’s entry in `~/.relay/usage.json` for ten minutes. Credentials stay in memory and never enter the cache. Removing the plugin stops these reads and hides Limits, without changing per-task token reports.

## fixer

Offers **fix** (key `f`) on failures under Activity and on the red line in passe's cards. Pressing it
starts one session with the failures in its task.

- `fixer/plugin.json` holds the settings:
  - `model`: an alias or a model ID from a harness plugin's settings. Left out, the default model
    on the first catalog harness.
  - `repo`: the repository the worktree is made in. Required.
  - `prompt`: the file with the instructions, relative to the plugin folder. Left out, `prompt.md`.
- `fixer/prompt.md` follows the failures in the task. It has the session check for another session
  on the same cause, check whether the installed build already has the fix, find and fix the cause,
  and add an inbox item about keeping the error from happening again.

The worktree is named `fix-<title>-<MMDD-HHMMSS>`, or `fix-N-failures-<MMDD-HHMMSS>` for several.

### Looking up an earlier repair

`passe fixer recall` matches the error reasons in the calling Fixer task. A shared card title is insufficient.
An exact phase breaks ties, then newer tasks come first. `passe fixer recall <terms>` searches for every
term in the first error line or a single line of the status page. Each of up to three earlier Fixer tasks
gets one result with the request path, a short status excerpt when available, and links to recent Relay
edits. The lookup runs locally on demand. It builds no index and reads no agent transcripts.

The optional Relay history reader must be installed beside Fixer. Matching uses the recorded worktree and
conversation interval. Missing history and changes of worktree can leave gaps. Check later replies and the
current installed build before using a past fix. Past approval belongs to that task alone. For missing sessions,
check the owning run and any successor in the session journal. Use the existing Resume check for a confirmed exit.

### Proposing a skill change

After the same procedure has worked in two tasks, `passe fixer propose <file.json>` creates the single
prevention inbox item for human review and leaves the skill untouched. Use these JSON fields.

| Field | Value |
| --- | --- |
| `priorTask` | Earlier Fixer task ID |
| `skill` | Absolute path to the current SKILL.md |
| `before`, `after` | Unique original passage and proposed replacement |
| `currentEvidence`, `priorEvidence` | Exact quotes from the two tasks’ log/where-it-stands.md pages |
| `exception` | Circumstances where following this advice would be wrong |

The command verifies the two quotes and the original passage. The reviewer judges whether the evidence
supports the change. Keep secrets out of the quotes and diff. One-off findings stay in the log.

## quiet-activity

Hides routine notices from Activity, in both the live view and **Recent**: the progress of actions on a session, a merge, a Slack post or a login, and the success of actions you started yourself. `quiet-activity/index.ts` lists every hidden title and state. Failures, offers and the results of updates and commands still show. So does *It ended with a problem*, which newer Passe builds post when a session leaves something behind; older builds post that as *Done*, which is hidden.

## park-working

Install with `passe plugin install axkirillov/passe-plugins park-working`. Right-click **Working** and choose **Park all** to ask every session in that group to write its handoff and park, including triage workflows. Other groups are untouched. Activity reports how many requests were sent and names any sessions that could not be asked. Sessions that left the group or are already changing are listed as skipped, not as errors. Requires a Passe build with `lineButton` support; builds whose `park()` does not return `skipped` report those sessions as errors.

## machines

[Run tasks in another machine](machines/README.md), route repositories to its worktrees and optionally tell the agent which environment it is using when the task starts.

## PR ledger

Install or update the `merge` package. Its name, key settings, pending cards and `passe merge '<command>' --message <file.md>` alias stay compatible with previous installations.

Use `passe pr` for GitHub PR operations. For example, `passe pr create --fill` runs in the calling session's checkout and links the resulting PR. Other ordinary subcommands such as `view`, `checks`, `edit` and `review` pass through to GitHub CLI without claiming ownership. Use `passe pr api` for REST and GraphQL operations on PRs. The `pr-ledger` skill explains this workflow.

- `passe pr attach <URL>...` links existing PRs, including work already in progress. `passe pr detach <URL>...` removes links without changing GitHub. Both use full github.com pull request URLs.
- `passe pr links` prints one URL per line. Each event in `~/.task/pr-ledger/` identifies the session. Links follow the task across handoffs and parking. Sessions without a task have separate ledgers. Line reads these files locally on builds with the pullRequests capability.
- `passe pr merge https://github.com/owner/repo/pull/7 --squash --message <file.md>` links the PR and opens a merge card. Choose the repository's merge method or omit the flag to use the GitHub CLI default.
- Before opening a card, the CLI reads every linked PR or the local branch’s PR.
  If any lookup fails or a PR is closed or in draft, the session gets the error directly.
  The card uses the titles and head commits from that lookup.
- **Merge** (`⌘M`) closes the card, verifies no new commits arrived, runs the merge command in the
  session's worktree under Activity, verifies GitHub merged every PR, and returns the result to the
  waiting `passe pr merge` call. Activity drops the item once the merge succeeds.
- For new task-linked merge cards, the plugin writes a **Merge outcome** page in the task log before
  submitting the command. It records each pull request URL and reviewed head. A handoff can read the
  page even if the original transcript disappeared. An interrupted or queued merge remains unconfirmed
  until GitHub reports the reviewed head as merged. Check GitHub before retrying. Each request in a
  batch has its own result. The page omits command text and output. A failed log write before submission
  stops the command. Older cards without a task ID still work without this page.
- **Not yet** (`⌘Y`) sends the card document back with any inline edits, or `the user replied with "not yet"`.
- Every new request opens its card. **Queue** (`⌘U`) moves that card to the **merge queue** tab for later. It stays
  there across restarts until you open it. This needs a Passe build that can queue a single card.
- The **merge queue** tab in the left column lists every waiting request by repository, oldest first. Click a title to
  open that card, then merge it or choose **Queue** to put it back. Click a PR number or ticket to open it in the
  browser. When more than one repository waits, buttons above the list filter it: click a repository to see only
  its merges, Shift-click to add or remove another, and click **all** or the only selected repository to see
  everything. The number on the tab always counts the whole queue. The tab hides when nothing waits.
- **Diff** (`⌘D`) runs `gh pr diff` and hands the patch to the installed diff review plugin
  (`passe plugin install axkirillov/passe/plugins/diff-review` does it with relay). Editing and
  accepting the diff closes the merge card and sends the diff edits back to `passe pr merge`; accepting
  without edits or closing returns to the merge card. Without a diff review plugin there is no
  Diff button.
- **Open PR** (`⌘O`) opens each PR in the browser.
- The letters come from `keys` in `merge/plugin.json`, which maps each button ID (`merge`,
  `not-yet`, `diff`, `open`, `queue`) to a letter. A button without an entry has no letter.

## slack-post

Provides `passe slack-post CHANNEL [THREAD_TS] [--file PATH]`, which reads a Slack draft on stdin,
the slack-post ask card and the `slack-post` agent skill. The plugin does not talk to Slack itself.
It runs a Slack CLI that you name in `slack-post/plugin.json`, and posts only when you send the
draft unchanged.

```json
{
  "slack": ["~/bin/slack"],
  "keys": { "send": "s", "cancel": "y" }
}
```

- `slack` is the CLI as an argument array. A leading `~/` means the home folder of the machine that
  runs it. The CLI must answer `user ID`, `channel ID` and `replies CHANNEL TS --limit 1` with
  Slack's JSON. It must post the text from stdin with `post CHANNEL [THREAD_TS] [--file PATH]` and
  print the permalink. It finds its own credentials.
- `keys` maps the card's button IDs (`send`, `skip`, `cancel`) to ⌘ letters. A button without an entry has
  no letter.
- Before opening a card, the session's side looks up the channel or person and the parent message.
  It copies an attached file into the task home, so the host can upload it.
- The card shows where the message goes, the parent message and the file. The draft is the editable
  document below it.
- **Send** (`⌘S`) posts only if the document still holds the draft exactly. The post runs on the
  host under Activity, which drops it once the message is posted, and `passe slack-post` prints the
  permalink. If you edited the draft, nothing
  is posted and the session gets your edits as a diff.
- **Skip** tells the session to continue without a Slack post.
- **Reject** (`⌘Y`) tells the session to wait for feedback before trying again. It keeps the
  `cancel` ID so existing shortcuts still work. Both choices discard edits and post nothing.

Keep drafting preferences in a skill of your own, outside this plugin.

The plugin cannot stop a session from running the Slack CLI's own `post`. Deny that command in the
harness settings.

## calendar

Provides `passe calendar EMAIL [--on YYYY-MM-DD] [--until YYYY-MM-DD]`, which prints the events in a
Google calendar that you can see. It calls Google's Calendar MCP server directly, so a lookup uses no
model and no tokens. Without `--on` it shows today. `--until` includes the day it names. When a Google
data policy blocks part of the range, it shows the readable days and names the blocked ones.

It needs [hush](https://github.com/axkirillov/hush) and one setup:

1. In a Google Cloud project, enable `calendar-json.googleapis.com` and `calendarmcp.googleapis.com`.
2. Create an OAuth client of the type **Desktop app** with **Use this client for an AI-powered agent**
   selected.
3. Store its ID and secret with `hush ask GOOGLE_CALENDAR_CLIENT_ID` and
   `hush ask GOOGLE_CALENDAR_CLIENT_SECRET`.
4. Run `passe calendar login` and sign in. The login can read events and change nothing. It is stored
   in hush as `GOOGLE_CALENDAR_REFRESH_TOKEN`.

`calendar/plugin.json` holds the hush command, the names of the secrets and an optional `timeZone`.

## Task cleanup

Install [cleanup](cleanup/README.md) to register disposable resources for automatic, checked retirement on final task completion. The plugin includes the cleanup skill and records outcomes in the task log.

## Claude Code login

With the Claude harness enabled, Activity checks the local Claude CLI at startup and every
15 minutes. **Renew Claude Code login** appears within 48 hours of the reported deadline.
After expiry, choose **Sign in** instead. Complete the browser flow once. Passe checks for a
later deadline and leaves open chats running. Retry interrupted turns after checking what
already ran. If a chat still reports an expired login, resume it in a fresh Claude process.
