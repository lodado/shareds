# work-guards

Personal Claude Code hooks, packaged so that a cloud session has the same guards as a laptop. A cloud session does not
read `~/.claude`, but it does load the plugins added to the claude.ai account.

| Hook                   | When                                    | What it does                                                                             |
| ---------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `guardrails.sh`        | before a Bash command                   | refuses commands that destroy a disk, a home folder or a database; lets the rest through |
| `no-fable-subagent.py` | before Agent, Task and Workflow         | refuses a Fable subagent                                                                 |
| `no-ctx-background.py` | before Context Mode's `ctx_execute`     | refuses `background: true`, which never reports back                                     |
| `format-code.sh`       | after an edit                           | formats the file when the project configures a formatter or the file was already clean   |
| `oracle-test-guard.py` | after an edit of a `.test`/`.spec` file | reports arbitrary waits and weak assertions; `oracle-ok: <reason>` on a line allows it   |

Do not also register these files in `~/.claude/settings.json`: each hook would run twice.

`guardrails.sh` and `format-code.sh` need `bash` and use `jq` when it is there; the other three need `python3`. A
missing formatter leaves the file as the edit left it.
