#!/usr/bin/env python3
"""PreToolUse guard: refuse `background: true` on Context Mode's ctx_execute.

That option detaches a process the harness does not track, so no completion
notice ever arrives and an agent that ends its turn "waiting for the result"
is never woken.
Exit 2 sends the reason back to Claude.
"""

import json
import sys


def wants_background(value):
    return value is True or (isinstance(value, str) and value.strip().lower() == "true")


def main():
    try:
        data = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0
    if not isinstance(data, dict) or not str(data.get("tool_name") or "").endswith(
        "ctx_execute"
    ):
        return 0
    params = data.get("tool_input")
    if not isinstance(params, dict) or not wants_background(params.get("background")):
        return 0

    print(
        "ctx_execute background blocked: `background: true` detaches a process the harness does not track, "
        "so no completion notice arrives. Run a long command with Bash `run_in_background: true` instead, "
        "also when ctx_execute's own timeout error suggests `background: true`. "
        "A foreground ctx_execute call is fine up to its 10-minute cap.",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    sys.exit(main())
