# Machines

Run a Passe task in a machine that has its own shell, Git checkout and worktrees. Install with `passe plugin install axkirillov/passe-plugins machines`. Configure `~/.task/plugins/machines/plugin.json` on the host:

```json
{
  "machines": {
    "linux": {
      "run": ["orb", "-m", "linux"],
      "files": "~/OrbStack/linux",
      "shared": ["/Users"],
      "prompt": "You are in the Linux VM. Use its shell and worktree paths."
    }
  },
  "route": { "example/*": "linux" }
}
```

`route` matches repository names under `~/development/repos`, in order. `*` matches within one path component. Unmatched repositories stay on the host. `run` is an argument vector that starts a command in the machine; `files` is the host view of its root. `shared` lists absolute directories with the same spelling on both sides. `env` sets variables for sessions on this machine. `repos` and `worktrees` default to `~/development/repos` and `~/development/worktrees` in the machine.

To run Relay fences in their worktree, set `fenceShell` in the host’s `~/.relay/config.json` to the **absolute path** of the installed `~/.task/plugins/machines/fence-shell` executable. It uses the same machine definitions as Passe. Under a machine’s mounted root it starts the machine’s `$SHELL` in the corresponding directory; elsewhere it runs the host shell. This requires Node with TypeScript support on the host and Python 3 on the machine. The transport must forward stdin until EOF so a stopped fence can clean up its guest processes. The fence itself has closed stdin. `relay --cwd <directory> <file.md>` selects a different directory without changing the document path.

`link` is optional. It lists files and folders to link from the Mac repository into each new, restored or rebuilt worktree on this machine, for example `["AGENTS.md", "CLAUDE.md", ".claude/skills/*", ".pi/skills/*", ".agents/skills/*"]`. The rules are those of the `worktrees` plugin, which must be installed beside `machines` because its linking code is used here. The Mac repository is the one at the same path under `~/development/repos` as the clone under the machine's `repos`. Links point at the path as the machine sees it. Without `link`, nothing is linked. This needs a Passe build with the `worktree-hook.ts` hook.

`prompt` is optional. Passe appends it to the first task session’s message, not to subsequent handoffs. Move existing `machines` and `route` keys out of `passe.json` unchanged when upgrading. Plugin updates preserve `plugin.json`.
