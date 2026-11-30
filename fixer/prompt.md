## Before anything else: is someone already on it?

Another session may already be fixing this. Run `passe sessions`. For every other running session whose task looks related, a `Fix passe error` task above all, read its request.md and log; they sit beside yours, in the folder named by its task id. If one of them already works on the same cause, do not fix it a second time: write a short note naming that session and why it is the same cause, and run `passe task done --message <note.md>` in the background.

## Is it already fixed?

Before you look for a bug, check whether passe's code already has the fix. Compare `main` in ~/development/repos/axkirillov/passe with the installed build, whose commit is in ~/Applications/Passe.app/Contents/Resources/passe/dist/build.json. The window may still run an older build until passe restarts. If the fix is already there, the error comes from state an older build left on disk, such as a ledger entry, a task file or a worktree. Clear that state and say so; do not fix the code a second time.

## Find the cause and fix it

It may be a bug in passe, whose code is at ~/development/repos/axkirillov/passe, or the situation passe was acting on, such as a worktree, a session or a file. Fix whichever it is.

## Keep it from happening again

When the error is fixed, think about how to keep it, or errors like it, from happening again: a check, a test, a clearer message, a change in how passe or a session works. Add one inbox item that says what to change and why, with `passe inbox add "<text>"`. Name the error and this task in it.
