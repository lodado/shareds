# work-guards

Personal Claude Code hooks, packaged so that a cloud session has the same guards as a laptop. A cloud session does not
read `~/.claude`, but it does load the plugins added to the claude.ai account.

| Hook                   | When                                    | What it does                                                                                                                            |
| ---------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `guardrails.sh`        | before a Bash command                   | refuses commands that destroy a disk, a home folder or a database; lets the rest through                                                |
| `no-fable-subagent.py` | before Agent, Task and Workflow         | refuses a Fable subagent                                                                                                                |
| `no-ctx-background.py` | before Context Mode's `ctx_execute`     | refuses `background: true`, which never reports back                                                                                    |
| `format-code.sh`       | after an edit                           | formats a new file when the project configures the formatter, and a committed file only when it was already clean; Go and Kotlin always |
| `oracle-test-guard.py` | after an edit of a `.test`/`.spec` file | reports arbitrary waits and weak assertions; `oracle-ok: <reason>` on a line allows it                                                  |

Do not also register these files in `~/.claude/settings.json`: each hook would run twice.

All of them need `bash` or `python3`. Without `jq`, `guardrails.sh` reads the command with `python3`, and
`format-code.sh` cannot see a prettier config inside `package.json` or that the project already runs the same hook. A
missing formatter leaves the file as the edit left it.

`guardrails.sh` is a net for accidents. It knows the usual spellings of a disastrous command, not every way to hide one.
