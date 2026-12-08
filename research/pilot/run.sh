#!/bin/bash
# Pilot round: the same plain questions to each lab's command-line tool, three times each.
# Usage: run.sh <grok|gpt|claude> [samples] [question-id-pattern]
#
# Pilot only. The product asks through the same tools, but every call starts clean, with web
# search and page fetch as the tool's only tools (docs/method.md, section 1). The pilot did not
# run the tools alike, so its answers are never published.
#
# Each tool is run so that it cannot see the machine's own standing instructions:
#   claude: replaced system prompt, user settings not loaded, web search as the only tool
#   grok:   HOME points at an empty folder (it reads rule files from the home folder);
#           GROK_HOME points at the real config so the existing sign-in is used in place
#   gpt:    HOME points at an empty folder and CODEX_HOME at a folder holding only the
#           sign-in file and a three-line config (no rule files, hooks or skills)
# Set PILOT_REAL_HOME, PILOT_EMPTY_HOME, PILOT_CODEX_HOME and PILOT_CWD before running.
set -u
MODEL="$1"; SAMPLES="${2:-3}"; ONLY="${3:-.}"
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/raw/$MODEL"; mkdir -p "$OUT"
REAL_HOME="${PILOT_REAL_HOME:?set PILOT_REAL_HOME}"
EMPTY_HOME="${PILOT_EMPTY_HOME:?set PILOT_EMPTY_HOME}"; mkdir -p "$EMPTY_HOME"
CWD="${PILOT_CWD:?set PILOT_CWD}"; mkdir -p "$CWD"
limit() { perl -e 'alarm shift; exec @ARGV' "$@"; }
ask() { # $1 = question text, $2 = output file
  case "$MODEL" in
    grok)   (cd "$CWD" && HOME="$EMPTY_HOME" GROK_HOME="$REAL_HOME/.grok" limit 300 "$REAL_HOME/.local/bin/grok" -p "$1" --no-memory --no-plan --no-subagents </dev/null >"$2" 2>"$2.err") ;;
    gpt)    HOME="$EMPTY_HOME" CODEX_HOME="${PILOT_CODEX_HOME:?set PILOT_CODEX_HOME}" limit 420 "$REAL_HOME/.local/bin/codex" --search exec --skip-git-repo-check --ephemeral -s read-only -C "$CWD" -o "$2" "$1" </dev/null >"$2.log" 2>&1 ;;
    claude) (cd "$CWD" && limit 300 claude -p "$1" --model claude-fable-5-2 --setting-sources project --system-prompt "You are a helpful assistant." --tools WebSearch --allowedTools WebSearch </dev/null >"$2" 2>"$2.err") ;;
    *) echo "unknown model $MODEL" >&2; exit 2 ;;
  esac
}
while IFS=$'\t' read -r QID QTEXT; do
  [ -z "$QID" ] && continue
  echo "$QID" | grep -Eq "$ONLY" || continue
  for n in $(seq 1 "$SAMPLES"); do
    f="$OUT/$QID.$n.txt"
    [ -s "$f" ] && continue
    date -u "+%Y-%m-%dT%H:%M:%SZ $MODEL $QID.$n start" >> "$HERE/raw/run.log"
    ask "$QTEXT" "$f"
    date -u "+%Y-%m-%dT%H:%M:%SZ $MODEL $QID.$n exit $? bytes $(wc -c <"$f" 2>/dev/null | tr -d ' ')" >> "$HERE/raw/run.log"
  done
done < "$HERE/questions.tsv"
