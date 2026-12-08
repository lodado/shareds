# Repository instructions

Claude and Codex load this repository's skills only through the `my-vibe-coding-helper` plugins.
Do not copy them into `~/.claude/skills`, `~/.codex/skills`, or `~/.agents/skills` (Codex reads
it too): a second copy shows up as a duplicate, often stale, entry in the skill list. JCode has
no plugin system, so it keeps plain copies in `~/.jcode/skills/`.

Install these plugins at user scope only. Do not add `--scope project` installs or run
`claude plugin update --scope project`: a project-scope install is a second copy that goes stale.

After a plugin's version bump merges into `main` on GitHub, refresh the installs. A bump is one version in the plugin's
`package.json`, `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json` when present, and its entry in the root
`.claude-plugin/marketplace.json`. A change under `packages/<plugin>/skills/` needs one (its contract test requires it),
and so does any other change the install ships, such as `hooks/` or `agents/`, which no contract test checks:

```sh
git -C ~/orca/my-Vibe-Coding-Helper pull --ff-only origin main  # Codex's local marketplace source; only while it is on main with no local work
claude plugin marketplace update my-vibe-coding-helper
claude plugin update <plugin>@my-vibe-coding-helper
codex plugin add <plugin>@my-vibe-coding-helper
rsync -a packages/<plugin>/skills/<skill>/ "$HOME/.jcode/skills/<skill>/"
```

The `rsync` line is for a plugin with `skills/`. A flat layout (`packages/<plugin>/skills/SKILL.md`, e.g.
frontend-system-design) copies `skills/` to `~/.jcode/skills/<plugin>/`. Run this only after the merge. The rsync does
not delete host-local files; verify each install against the repository source and preserve
local-only data. Restart Claude to load the new plugin version.

`pnpm check:installs`, run on `main` after the merge, lists every Claude Code install that is older than its entry in
this checkout's `.claude-plugin/marketplace.json`, with the `claude plugin update` line for it, and exits 1 when one is.
For a stale install in project or local scope it prints the `claude plugin uninstall` line instead: that copy is the
second one this file rules out. It does not read Codex or JCode installs.

## Checks

`pnpm lint` and `pnpm test` at the root run every package through turbo (cached); `pnpm test` also runs
`.claude/hooks/*.test.mjs`. For one package, filter by its `package.json` name, which can differ from the folder
(`pnpm --filter @lodado/harness-team-plugin test`). Under `~/orca` the agent-test hook denies these test commands typed
bare; run them alone in the call as `rtk proxy ~/.local/bin/agent-test run --runner generic -- pnpm test` (or
`-- pnpm --filter <name> test`). The pre-commit hook runs lint-staged and then both full commands;
commit headers follow conventional commits and stay within 100 characters. A fresh Orca worktree has no `node_modules`
or `.husky/_/`, so commits fail until `pnpm install --frozen-lockfile` runs.

## slack-dispatch service

`packages/slack-dispatch` runs on the owner's machine, from this checkout, as a macOS LaunchAgent (see its README). A
running service keeps the old code, so after a change under `packages/slack-dispatch/src` or
`packages/slack-dispatch/scripts` passes `pnpm lint` and `pnpm test` there, bring it up to date and check that it is back:

```sh
pnpm --filter @lodado/slack-dispatch service:restart
pnpm --filter @lodado/slack-dispatch service:status   # job state running, health: 200
```

Run `service:install` instead when the node version or the folder changed (the agent file holds absolute paths). Never
start a second copy by hand: a lock file in `~/.slack-dispatch` refuses it. Restart only when no run is in progress
(`/status` on `localhost:9814` shows `activeRuns`); a run cut off by a restart is charged its whole budget.
