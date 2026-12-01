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

`prompt` is optional. Passe appends it to the first task session’s message, not to subsequent handoffs. Move existing `machines` and `route` keys out of `passe.json` unchanged when upgrading. Plugin updates preserve `plugin.json`.
