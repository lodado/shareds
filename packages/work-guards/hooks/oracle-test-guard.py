#!/usr/bin/env python3
"""PostToolUse guard: block test anti-patterns (frontend-oracle-design skill).

Scans Write/Edit payloads targeting test files. Exit 2 feeds violations back
to Claude for immediate fix. Suppress a line with an `oracle-ok: <reason>`
comment when the usage is genuinely justified.
"""

import json
import re
import sys

TEST_FILE = re.compile(r"\.(test|spec)\.[cm]?[jt]sx?$")
RULES = [
    (
        re.compile(r"waitForTimeout\s*\("),
        "waitForTimeout — 임의 sleep 금지. 조건/이벤트 대기 또는 deferred pending barrier 사용",
    ),
    (
        re.compile(r"\.toBeTruthy\s*\(\s*\)"),
        "toBeTruthy — weak assertion. 정확한 값/횟수로 (예: toBe(1))",
    ),
    (
        re.compile(r"\.toBeGreaterThan\s*\(\s*0\s*\)"),
        "toBeGreaterThan(0) — weak assertion. 정확한 횟수로",
    ),
    (
        re.compile(r"\.toBeDefined\s*\(\s*\)"),
        "toBeDefined — weak assertion. 구체 값/구조 검증으로",
    ),
]


def main():
    try:
        data = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0

    tool_input = data.get("tool_input") or {}
    file_path = tool_input.get("file_path") or ""
    if not TEST_FILE.search(file_path):
        return 0

    text = tool_input.get("content") or tool_input.get("new_string") or ""
    violations = []
    for lineno, line in enumerate(text.splitlines(), 1):
        if "oracle-ok" in line:
            continue
        for pattern, msg in RULES:
            if pattern.search(line):
                violations.append(f"  L{lineno}: {msg}\n    > {line.strip()[:120]}")

    if not violations:
        return 0

    sys.stderr.write(
        "[oracle-test-guard] 테스트 anti-pattern 감지 — 수정 필요 "
        "(frontend-oracle-design 스킬 Anti-pattern 표):\n"
        + "\n".join(violations)
        + "\n정당한 사용이면 해당 줄에 `// oracle-ok: <사유>` 주석 추가 후 재시도.\n"
    )
    return 2


if __name__ == "__main__":
    sys.exit(main())
