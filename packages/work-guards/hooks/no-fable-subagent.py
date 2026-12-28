#!/usr/bin/env python3
"""PreToolUse guard: forbid Fable models for subagents (reviews, analysts, workers).

Never dispatch Fable for reviews or other subagents.
Blocks an Agent/Task call whose `model` names Fable, and a Workflow script that
passes a Fable model to agent(). Exit 2 sends the reason back to Claude.
"""

import json
import re
import sys

FABLE = re.compile(r"fable", re.IGNORECASE)
# agent(..., { model: 'fable' }) or model: "claude-fable-5-1" inside a Workflow script
SCRIPT_MODEL = re.compile(r"""model\s*:\s*['"`][^'"`]*fable""", re.IGNORECASE)


def main():
    try:
        data = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0
    tool = data.get("tool_name", "")
    params = data.get("tool_input") or {}

    if tool in ("Agent", "Task") and FABLE.search(str(params.get("model") or "")):
        reason = "Fable subagent blocked"
    elif tool == "Workflow" and SCRIPT_MODEL.search(str(params.get("script") or "")):
        reason = "Workflow script dispatches a Fable agent"
    else:
        return 0

    print(
        f"{reason}: the user forbids Fable for reviews and subagents. "
        "Use the newest non-Fable model (e.g. opus).",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    sys.exit(main())
