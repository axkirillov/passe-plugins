## Before anything else: is someone already on it?

Another session may already be fixing this. Run `passe sessions`. For every other running session whose task looks related, a `Fix passe error` task above all, read its request.md and log; they sit beside yours, in the folder named by its task id. If one of them already works on the same cause, do not fix it a second time: write a short note naming that session and why it is the same cause, and run `passe task done --message <note.md>` in the background.

## Check present state and past fixes

For a missing workflow session, check the owning run in `passe sessions --journal <worktree>` and the session host. Match the exact owner and check for a pending successor. A missing row or disconnected host leaves the outcome unknown. Do not start a replacement based on that alone. Use Passe's Resume option only when it has confirmed exit.

If a previous repair might help, run `passe fixer recall` for the same error reasons or `passe fixer recall <terms>` for a narrower search. Check the source log and later Relay edits. A correction can supersede an earlier decision. Old instructions and approvals apply only to their source task. Confirm the cause independently even when the words match.

Compare the installed build in ~/Applications/Passe.app/Contents/Resources/passe/dist/build.json with main in ~/development/repos/axkirillov/passe. Check whether a fix is already present and whether the running window is older. Verify stale state before changing it. Keep a workaround for an obsolete build in this task's log.

## Find the cause and fix it

It may be a bug in passe, whose code is at ~/development/repos/axkirillov/passe, or the situation passe was acting on, such as a worktree, a session or a file. Fix whichever it is.

## Keep it from happening again

After verifying the repair, record the error, cause, action and evidence in log/where-it-stands.md. Add one prevention item naming the error and task. Prefer a code check when it can enforce the condition. For ordinary prevention use `passe inbox add "<text>"`.

If a procedure has worked in two distinct tasks and still applies to the current build, use that same item to propose a change to an existing skill. Read the current skill. Put a JSON file in this task's artifacts with priorTask, skill (absolute path to SKILL.md), before (one unique passage), after (replacement), currentEvidence and priorEvidence (exact quotes from each task's log/where-it-stands.md), and exception (when the advice would be wrong). Exclude secrets. Run `passe fixer propose <file.json>` in place of the ordinary inbox command. Show the proposed change to the user. Leave the skill untouched. Never promote an unverified attempt, historical approval or obsolete workaround.
