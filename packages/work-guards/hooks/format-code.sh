#!/bin/bash

# Claude Code Auto-Formatting Hook
# Automatically formats source code files after Claude edits them

# Read JSON input from stdin
json_input=$(cat)

# Try to extract file path using jq if available, otherwise use grep/sed
if command -v jq &> /dev/null; then
    file_path=$(echo "$json_input" | jq -r '.tool_input.file_path // empty')
else
    # Fallback: extract file_path using grep and sed
    file_path=$(echo "$json_input" | grep -o '"file_path"[[:space:]]*:[[:space:]]*"[^"]*"' | sed 's/.*"file_path"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/')
fi

# Exit silently if no file path found or file doesn't exist
if [ -z "$file_path" ] || [ ! -f "$file_path" ]; then
    exit 0
fi

# >>> skip-when-project-formats
# A project that registers an identical copy of this hook formats the file itself, so skip
# here and do not format one edit twice. Every doubt falls through and formats as before:
# no jq, a copy that differs from this file (this block aside), a registration that is not
# PostToolUse or whose matcher misses this tool, hooks disabled, or a project path with
# spaces (the project's unquoted command cannot run there).
project_copy="${CLAUDE_PROJECT_DIR-}/.claude/hooks/format-code.sh"
case "${CLAUDE_PROJECT_DIR-}" in
    "" | *[[:space:]]*) ;;
    *)
        if command -v jq &> /dev/null && [ -x "$project_copy" ] \
            && sed '/^# >>> skip-when-project-formats$/,/^# <<< skip-when-project-formats$/d' "$0" | cmp -s - "$project_copy" \
            && jq -e --arg tool "$(echo "$json_input" | jq -r '.tool_name // empty')" '
                (.disableAllHooks != true) and any(.hooks.PostToolUse[]?;
                    ((.matcher // "") as $m | $m == "" or $m == "*" or ($tool | test("^(" + $m + ")$")))
                    and any(.hooks[]?; (.command // "") | test("\\.claude/hooks/format-code\\.sh")))
            ' "$CLAUDE_PROJECT_DIR/.claude/settings.json" &> /dev/null; then
            exit 0
        fi
        ;;
esac

# <<< skip-when-project-formats
# Derive project root from the file location (if inside a git repo). The folder is
# resolved like git resolves the root (absolute, symlinks followed), so the config
# search below stops at the root.
file_dir=$(cd "$(dirname "$file_path")" 2> /dev/null && pwd -P) || exit 0
repo_root=""
if repo_root=$(cd "$file_dir" && git rev-parse --show-toplevel 2>/dev/null); then
    NODE_BIN="$repo_root/node_modules/.bin"
    if [ -d "$NODE_BIN" ]; then
        PATH="$NODE_BIN:$PATH"
    fi
fi

# Get file extension and basename
extension="${file_path##*.}"
basename="${file_path##*/}"

# Prettier and ruff rewrite the whole file. So that they do not rewrap committed lines
# that were never formatter-clean, they run only inside a git repository, on a file
# whose committed version the formatter already leaves unchanged, or on a file with no
# committed version in a project that configures the formatter. A file outside git, or
# a committed file the formatter would rewrap, stays as the edit left it. An edited
# table or array is still re-padded whole, and earlier uncommitted edits in the file
# are formatted with it.

# Runs "$@ <dir>" for the file's directory and each parent up to the repository root
# (never above it, never past /); true as soon as one call is true.
any_dir_up() {
    local d="$file_dir"
    while :; do
        "$@" "$d" && return 0
        [ "$d" = "$repo_root" ] || [ "$(dirname "$d")" = "$d" ] && return 1
        d=$(dirname "$d")
    done
}

prettier_config_in() {
    local name
    for name in .prettierrc .prettierrc.json .prettierrc.json5 .prettierrc.yaml .prettierrc.yml \
        .prettierrc.toml .prettierrc.js .prettierrc.cjs .prettierrc.mjs .prettierrc.ts \
        .prettierrc.mts .prettierrc.cts prettier.config.js prettier.config.cjs \
        prettier.config.mjs prettier.config.ts prettier.config.mts prettier.config.cts; do
        [ -e "$1/$name" ] && return 0
    done
    [ -f "$1/package.json" ] && command -v jq &> /dev/null \
        && jq -e 'has("prettier")' "$1/package.json" &> /dev/null && return 0
    [ -f "$1/package.yaml" ] && grep -q '^prettier:' "$1/package.yaml"
}

ruff_config_in() {
    [ -e "$1/ruff.toml" ] || [ -e "$1/.ruff.toml" ] && return 0
    [ -f "$1/pyproject.toml" ] && grep -q '^\[tool\.ruff' "$1/pyproject.toml"
}

prettier_configured() { any_dir_up prettier_config_in; }
ruff_configured() { any_dir_up ruff_config_in; }

# $1: function that says whether the project configures the formatter; the rest:
# the formatter reading the file on stdin and writing the result to stdout.
safe_to_format() {
    local configured=$1
    shift
    [ -n "$repo_root" ] || return 1
    if (cd "$file_dir" && git cat-file -e "HEAD:./$basename" 2> /dev/null); then
        cmp -s <(cd "$file_dir" && git show "HEAD:./$basename") \
            <(cd "$file_dir" && git show "HEAD:./$basename" | "$@" 2> /dev/null)
    else
        "$configured"
    fi
}

# Format based on file extension
case "$extension" in
    # JavaScript/TypeScript and Markdown files - use prettier
    js|jsx|ts|tsx|md)
        if command -v prettier &> /dev/null \
            && safe_to_format prettier_configured prettier --stdin-filepath "$file_path"; then
            prettier --write "$file_path" &> /dev/null
        fi
        ;;

    # Python files - use ruff via uv tool
    py)
        if command -v uv &> /dev/null \
            && safe_to_format ruff_configured uv tool run ruff format --stdin-filename "$file_path" -; then
            uv tool run ruff format "$file_path" &> /dev/null
        fi
        ;;
    
    # Go files - use goimports then go fmt
    go)
        if command -v goimports &> /dev/null; then
            goimports -w "$file_path" &> /dev/null
        fi
        if command -v go &> /dev/null; then
            go fmt "$file_path" &> /dev/null
        fi
        ;;
    
    # Kotlin files - use ktlint, fallback to ktfmt
    kt|kts)
        if command -v ktlint &> /dev/null; then
            ktlint --format "$file_path" &> /dev/null
        elif command -v ktfmt &> /dev/null; then
            ktfmt "$file_path" &> /dev/null
        fi
        ;;
esac

# Always exit successfully to avoid blocking Claude's operations
exit 0
