#!/usr/bin/env bash
# guardrails PreToolUse hook (Bash) — block only unambiguously catastrophic commands.
# Design: fail-OPEN. Any parse error / missing dep => exit 0 (allow). A broken guard
# must never brick the shell. It is a safety net for disasters, not a linter.
# Blocking = exit 2 (Claude Code convention: stderr shown to model, tool call denied).
#
# Deliberately NOT blocked (too many legit uses):
#   rm -rf ./node_modules, rm -rf .next, git push --force (feature branch),
#   DROP TABLE, git reset --hard, truncate.

set -u

# --- read stdin (hook payload JSON) ---
payload="$(cat 2>/dev/null || true)"
[ -z "$payload" ] && exit 0

# --- extract the command; fail open if we can't ---
cmd=""
if command -v jq >/dev/null 2>&1; then
  cmd="$(printf '%s' "$payload" | jq -r '.tool_input.command // empty' 2>/dev/null || true)"
fi
# without jq, python3 reads the JSON (-I: never import a json.py from the project folder)
if [ -z "$cmd" ] && command -v python3 >/dev/null 2>&1; then
  cmd="$(printf '%s' "$payload" | python3 -I -c 'import json, sys; print((json.load(sys.stdin).get("tool_input") or {}).get("command") or "")' 2>/dev/null || true)"
fi
# last resort: grep the raw payload, where the JSON quotes hide some of the patterns below
[ -z "$cmd" ] && cmd="$payload"

block() {
  # message -> stderr, exit 2 blocks the tool call
  printf 'BLOCKED by guardrails hook: %s\n' "$1" >&2
  printf 'If this is a deliberate, safe action, run it yourself via the `! ` prefix or reword.\n' >&2
  exit 2
}

# normalize whitespace for matching
c="$(printf '%s' "$cmd" | tr '\n' ' ' | tr -s ' ')"

# 1) fork bomb  :(){ :|:& };:
printf '%s' "$c" | grep -Eq ':\(\)\s*\{[^}]*:\s*[|&]\s*:' && block "fork bomb"

# 2) rm -rf targeting root / home / bare wildcard
#    require recursive+force flags (rf, fr, or -r..-f), then a catastrophic target.
#    Evaluate each shell segment (split on ; && || |) on its own. Checking the whole
#    command string flagged `rm -rf .next ... for p in / /x` because a bare `/` from an
#    unrelated segment matched. A target only counts if it belongs to the rm segment.
while IFS= read -r seg; do
  [ -z "$seg" ] && continue
  if printf '%s' "$seg" | grep -Eiq '(^|[[:space:]])rm[[:space:]][^|;&]*(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|-r[[:space:]]+-f|-f[[:space:]]+-r|--recursive|--force)'; then
    # catastrophic targets, quoted or not: / , ~ , $HOME , ${HOME} , a root folder, a user's home;
    # each also with a trailing / or /*
    printf '%s' "$seg" | grep -Eq '(^|[[:space:]])["'"'"']?(/\*?|(~|\$\{?HOME\}?|/(bin|etc|usr|var|lib|boot|sys|root|home|opt|Users)|/(home|Users)/[^/[:space:]"'"'"']+)["'"'"']?(/\*?)?)["'"'"']?([[:space:]]|$)' \
      && block "rm -rf on a system-critical / home / root path"
  fi
done <<< "$(printf '%s' "$c" | tr ';&|' '\n\n\n')"

# 3) disk destruction
printf '%s' "$c" | grep -Eq '\bmkfs(\.[a-z0-9]+)?\b' && block "mkfs (formats a filesystem)"
printf '%s' "$c" | grep -Eq '\bdd\b[^|;&]*of=/dev/(sd|nvme|disk|hd|mmcblk)' && block "dd writing to a raw disk device"
printf '%s' "$c" | grep -Eq '>[[:space:]]*/dev/(sd|nvme|disk|hd|mmcblk)' && block "redirect overwriting a raw disk device"

# 4) drop an entire database
printf '%s' "$c" | grep -Eiq 'DROP[[:space:]]+DATABASE\b' && block "DROP DATABASE (destroys an entire database)"

# 5) chmod / chown -R on filesystem root
printf '%s' "$c" | grep -Eiq '\b(chmod|chown)\b[^|;&]*-[a-z]*R[a-z]*[^|;&]*(^|[[:space:]])/([[:space:]]|$)' && block "recursive chmod/chown on /"

exit 0
