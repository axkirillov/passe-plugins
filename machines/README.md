# Machines

Run a Passe task in a machine that has its own shell, Git checkout and worktrees. This plugin also tells Passe where repositories and worktrees live on the host. Install with `passe plugin install axkirillov/passe-plugins machines`. Configure `~/.passe/plugins/machines/plugin.json` on the host:

```json
{
  "local": { "repos": "~/code", "worktrees": "~/code/worktrees" },
  "machines": {
    "linux": {
      "run": ["orb", "-m", "linux"],
      "files": "~/OrbStack/linux",
      "shared": ["/Users"],
      "repos": "~/code",
      "worktrees": "~/code/worktrees",
      "prompt": "You are in the Linux VM. Use its shell and worktree paths."
    }
  },
  "route": { "example/*": "linux" }
}
```

`local` names the host's repository folder (`repos`) and worktree folder (`worktrees`), each starting with `/` or `~/`. Passe creates worktrees at `<worktrees>/<repo>/<name>` and finds a worktree's main checkout under `repos`. There is no default: without `local`, creating, reopening or routing a worktree fails and names the missing setting. `route` matches repository names under `local.repos`, in order. `*` matches within one path component. Unmatched repositories stay on the host. `run` is an argument vector that starts a command in the machine; `files` is the host view of its root. `shared` lists absolute directories with the same spelling on both sides. `env` sets variables for sessions on this machine. `launch` is an optional argument vector put in front of every session started on this machine, for example a sandbox wrapper. The wrapper must `exec` the command it is given, so the session keeps its process ID. Each machine needs `repos` and `worktrees`, its own repository and worktree folders, each starting with `/` or `~/`, where `~` is the machine's home.

To run Relay fences in their worktree, set `fenceShell` in the host’s `~/.relay/config.json` to the **absolute path** of the installed `~/.passe/plugins/machines/fence-shell` executable. It uses the same machine definitions as Passe. Under a machine’s mounted root it starts the machine’s `$SHELL` in the corresponding directory; elsewhere it runs the host shell. This requires Node with TypeScript support on the host and Python 3 on the machine. The transport must forward stdin until EOF so a stopped fence can clean up its guest processes. The fence itself has closed stdin. `relay --cwd <directory> <file.md>` selects a different directory without changing the document path.

## Guest tools

Run `passe vm install passe-linux` on the host. The installer uses the configured machine runner and the existing `vm` Nix profile entry. For the first install, pass `--flake /absolute/guest/path/to/vm` pointing to a shared locked Nix flake with a default package. The installer changes only the `vm` entry when the expected store path differs. It refuses to replace a different source or a disabled entry. `passe vm check passe-linux` reports drift without changing the profile.

The profile must provide Node 24+, Codex, bubblewrap and Claude Code. The installer checks that these resolve to the pinned binaries, and that pi, passe, relay, passe-session-host, Git and Python 3 are on PATH. It does not bootstrap Nix, create Mac command links, change credentials or replace a running session host. Sign in to Codex and review the provider hook in the guest separately. Run the check again after a VM rebuild or tool update.

## Worktree links

`link` is optional. It lists files and folders to link from the Mac repository into each new, restored or rebuilt worktree on this machine, for example `["AGENTS.md", "CLAUDE.md", ".claude/skills/*", ".pi/skills/*", ".agents/skills/*"]`. The rules are those of the `worktrees` plugin, which must be installed beside `machines` because its linking code is used here. The Mac repository is the one at the same path under `local.repos` as the clone under the machine's `repos`. Links point at the path as the machine sees it. Without `link`, nothing is linked. This needs a Passe build with the `worktree-hook.ts` hook.

`prompt` is optional. Passe appends it to the first task session’s message, not to subsequent handoffs. Move existing `machines` and `route` keys out of `passe.json` unchanged when upgrading. Plugin updates preserve `plugin.json`.
