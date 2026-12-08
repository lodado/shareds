# lint-guard

Claude Code **mod** (needs Claude Code 2.1.287+). It enforces, with regexes and `git diff` instead of model judgment, the rule that an agent fixes a lint or type diagnostic rather than hiding it.

| Guard                                                                                                                                                                                                                                                                                                                                                                              | Event                          | Result                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Edit, Write or MultiEdit adds `eslint-disable`, `@ts-ignore`, `@ts-nocheck`, `as any`, `as unknown as`, `void <promise>`, `it.skip`/`.only`/`xit` to a code file, or `waitForTimeout` to a test file                                                                                                                                                                               | `tool.call`                    | deny                                                                                                                     |
| `git commit` while the diff against `HEAD` adds any of those (covers edits made through Bash or other tools). The session folder is read for every commit; each folder the command names (`git -C dir commit`, `cd dir && git commit`) is read too, once the call is allowed. A commit in a folder that is only known once the command runs (`cd "$REPO" && git commit`) is denied | `tool.call` + `tool.run`       | deny                                                                                                                     |
| A Bash command that skips git hooks: `--no-verify` on commit/push/merge/rebase/cherry-pick/am, `git commit -n`, `HUSKY=0`, `SKIP=`, `core.hooksPath`                                                                                                                                                                                                                               | `tool.call`                    | deny (approving a prompt would still ship code the hooks never checked)                                                  |
| New `waitFor`, `waitUntil`, `expect.poll`, `networkidle`, `setTimeout`/`sleep` or a raised test timeout in a test file                                                                                                                                                                                                                                                             | `tool.call` + `session.append` | a hint to use `findBy*`, a deferred barrier or fake timers is appended to the tool result Claude reads; nothing is asked |
| After an Edit, Write or MultiEdit of a code file: local ESLint (`npx --no-install eslint`) on that file                                                                                                                                                                                                                                                                            | `tool.call` + `session.append` | findings on the lines the call wrote are appended to the tool result Claude reads                                        |

Only lines the call **adds** are scanned, so an existing match that an edit leaves in place is not blamed on the agent. Markdown and other non-code files are ignored.

The hooks fail closed: if the edit guard throws or times out on an Edit, Write, MultiEdit or Bash call, that call is denied.

## Limits

- Tools that write files without a `file_path`/`new_string` shape (MCP editors, shell redirects) bypass the edit guard. The commit guard still catches what they add to tracked files; when the same command runs `git add`, untracked code files are scanned too. A file created by one command and committed by a later one without `git add` in it is only seen once staged.
- A regex match inside a string or comment is still a hit. Approved exceptions: start with `--safe-mode`.
- Post-edit lint runs `npx --no-install eslint` on the edited file from the nearest folder with a flat config, else the session directory, with a 45 second timeout. It never runs `--fix`. Only findings on the lines the call wrote are shown, so existing problems do not become the agent's. Whole-repo lint stays in `pnpm lint` and the pre-push gate.
- What Claude reads is cut to what it can act on now. Rules that report the same line and column share one row. A finding ESLint can fix by itself is counted, not listed, unless it shares its position with one that needs a person. A typed `no-unsafe-*` finding on a type that does not resolve yet (the imported module is not written, or the program is still loading) is counted, not listed: a real unresolved import is left to `tsc` and the full lint.
- A lint that cannot run is said once per cause for each loop (the main one, each subagent) until Claude Code restarts: no ESLint or config in the project, an ESLint crash, or a typed-lint setup error such as a file no `tsconfig.json` includes. A later edit that fails the same way adds nothing.
- The commit guard reads the session folder before the call is allowed, as it always did. A folder the command names is read at `tool.run`, after the permission check: git would otherwise run in a folder the session did not start in before anyone allowed the command, and a repository's own configuration can make git run programs. A call that is refused never reaches it.
- The named folders are read from the command text, one for every commit in it. A commit inside a command substitution (`$(...)` or backticks, quoted or not) counts, in the folder the substitution moves to. A commit whose folder the text does not settle is denied, with the spelling the guard can read (`git -C <path> commit`):
  - a folder computed when the command runs: `cd "$REPO"`, `cd -`, `popd`, `~user`, `~` with no `HOME`;
  - a move that may not run: inside `if` or a loop, behind `||`, behind `&&` once its chain has ended (`test -d app && cd app; git commit`), in a pipeline, or in a list sent to the background (`cd app && build & git commit`). `&>` counts as `&`, because `sh` reads it that way: behind a move, write `>file 2>&1`;
  - any commit after `case` or a function;
  - git pointed at a repository, an index or an object store the shell does not stand in: `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, any `GIT_CONFIG*` variable, `--git-dir`, `--work-tree`, and the settings `core.worktree`, `core.bare` and `include.path` passed with `-c` or `--config-env`;
  - a here-document whose lines may run and read as a commit or a move. Lines are plain text, and never judged, when the word that ends the here-document is quoted (`<<'EOF'`) and the command that takes them keeps them: `git` or `gh` reading them with no pipe behind it, or `cat` as the only command of a quoted substitution (`-m "$(cat <<'EOF' ...)"`). Anywhere else a shell may run them (`bash <<EOF`, `cat <<EOF | sh`, `cat > run.sh <<'EOF'` then `bash run.sh`) or the shell expands them, and they are read the way a command is, so `then cd app` and `export GIT_DIR=...` count. A here-document the shell may not take for one is never plain text: inside brackets `<<` may be a shift (`$((1 << 2))`), inside an open `${` it is text, and one that is never closed may end somewhere else. For a commit message, quote the end word or pass it with `-m`.
- A commit behind a command the guard does not know as a wrapper (`timeout 60 git commit`, `sudo -u bob git commit`, `xargs git commit`, `eval "git commit"`) is not seen as a commit, so nothing is read for it. The same goes for `env` with an option that takes a value (`env -u NAME git commit`, `env -C dir git commit`).
- The command text is read the way bash and zsh run it when every command in it succeeds. A `cd` that fails leaves the shell where it was: `cd /a; cd /typo; git commit` commits in `/a`, while `/typo` and the session folder are what is read. A group in a pipeline (`{ cd app; } | cat`) is read as a move though it moves nothing, `$'...'` is read as plain quotes, a function or a `case` inside a here-document's lines is not followed, a bracket inside an unquoted `${...}` (`${x:-)}`) is read as a subshell bracket, and a script run from a file (`bash release.sh`) is not read.
- The edit lint blocks the next step while it runs, so a slow typed config makes every edit slower.

## Develop

```sh
pnpm --filter @lodado/lint-guard-plugin test   # pure detectors, node --test
claude plugin test                             # mod-level tests, run in this directory
claude plugin validate .
claude --plugin-dir packages/lint-guard        # try it in one session
```

Install at user scope only, like every plugin in this repository:

```sh
claude plugin marketplace update my-vibe-coding-helper
claude plugin install lint-guard@my-vibe-coding-helper --scope user
```

- Regexes, not a parser: a pattern built at run time (`eval`, variables assembled into a command) or an alias such as `git ci` is not recognised. Writing a whole existing file with Write counts every line as added, so a pre-existing match in it is reported.
