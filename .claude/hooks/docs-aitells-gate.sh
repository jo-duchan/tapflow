#!/usr/bin/env bash
# Stop: if this session changed Markdown under `docs/` — at any depth — block finishing until
# /ai-tells detect has run for each language that changed: `ko` for anything under `docs/ko/`, `en`
# for the rest. Stopping a second time passes, so there is no loop.
#
# **English, because a contributor's agent reads it.** `.claude/` is committed, so these hooks fire
# for anyone working in the repo with Claude Code — measured: #698 arrived from a first-time
# contributor carrying a `.work/reviews/` record, which exists only because a hook demanded one.
# A Korean-language block is unreadable to exactly the people AGENTS.md says to write English for.
set -euo pipefail

input=$(cat)

# **Fail open on anything unparseable**, the way every other gate in this directory does. Under
# `set -e` a bare `jq` on a malformed payload took the whole script down with jq's own exit 5, which
# is not the clean pass this is supposed to be — and `pr-merge-guard.sh` is the calibration for how
# long a hook can be wrong about its payload without anyone noticing: 2191 parse failures to 1
# success, across 150 sessions.
tx=$(printf '%s' "$input" | jq -r '.transcript_path // ""' 2>/dev/null) || exit 0
[ -f "$tx" ] || exit 0

# Safety net: if the Stop hook has already re-entered after blocking (stop_hook_active), let it
# through so the user can deliberately skip — a scripting error must not block forever.
active=$(printf '%s' "$input" | jq -r '.stop_hook_active // false' 2>/dev/null) || exit 0
[ "$active" = "true" ] && exit 0

# **Which docs changed, from two sources.**
#
# 1. The transcript's Edit / Write / MultiEdit calls, parsed with `jq` rather than matched as text.
#    The previous regex required `file_path` to be the first key and saw 6 of 34 docs edits; `jq`
#    makes key order, spacing and `MultiEdit`'s `edits`-first shape irrelevant. `fromjson?` skips a
#    line that is not JSON, which is what a transcript truncated mid-write looks like.
# 2. git, because the transcript only sees the editing tools. A session that changes docs with a
#    script through Bash — the 2026-12-06 reference rewrite did almost all of its edits that way —
#    was invisible to source 1, and the gate passed it on a single unrelated `ai-tells` run. git
#    answers for uncommitted changes touched since the session began, and for commits this branch
#    made since then (`<merge-base with main>..HEAD`, so merged work from other people's branches is
#    not counted).
tool_paths='fromjson? | .message.content[]? | select(.type=="tool_use")'
paths=$(jq -rR "$tool_paths"' | select(.name=="Edit" or .name=="Write" or .name=="MultiEdit") | .input.file_path // empty | select(test("/docs/.*[.]md$"))' "$tx" 2>/dev/null) || paths=""

root=$(printf '%s' "$input" | jq -r '.cwd // ""' 2>/dev/null) || root=""
[ -n "$root" ] || root="${CLAUDE_PROJECT_DIR:-}"
if [ -n "$root" ] && top=$(git -C "$root" rev-parse --show-toplevel 2>/dev/null); then
  # The session's start: the transcript's first timestamped line. `first(inputs …)` stops reading
  # by itself; `jq … | head -n 1` was tried first and, on a long transcript, killed jq with SIGPIPE,
  # which `pipefail` turned into an empty value — silently switching the commit check off for
  # exactly the long sessions most likely to have committed docs (reproduced on a 94k-line one).
  since=$(jq -rRn 'first(inputs | fromjson? | .timestamp // empty)' "$tx" 2>/dev/null) || since=""
  # Uncommitted docs Markdown, tracked or new. `diff --name-only` and `ls-files` print paths with
  # spaces unquoted, which `status --porcelain` does not. Deleted pages (`--diff-filter=d`) have no
  # prose left to check.
  dirty=$({ git -C "$top" -c core.quotepath=off diff --name-only --diff-filter=d HEAD -- docs
            git -C "$top" -c core.quotepath=off ls-files -o --exclude-standard -- docs; } 2>/dev/null \
          | grep -E '^docs/.*\.md$' || true)
  # Only files touched since the session began. Stop runs every turn, so an uncommitted page left by
  # the user, or by an earlier session, would otherwise block a session that never went near docs.
  if [ -n "$since" ] && [ -n "$dirty" ]; then
    ref=$(mktemp 2>/dev/null) || ref=""
    if [ -n "$ref" ] && touch -d "$since" "$ref" 2>/dev/null; then
      dirty=$(printf '%s\n' "$dirty" | while IFS= read -r f; do
        [ -n "$f" ] && [ "$top/$f" -nt "$ref" ] && printf '%s\n' "$f"
      done || true)
    fi
    [ -n "$ref" ] && rm -f "$ref"
  fi
  # Commits since the session began on this branch only. The base is main, not `@{upstream}`: after
  # `git push -u` the upstream is the branch's own remote copy, which left only unpushed commits in
  # range and let a pushed docs commit pass unchecked.
  base=""
  for ref in origin/main main; do
    b=$(git -C "$top" merge-base HEAD "$ref" 2>/dev/null) && { base=$b; break; }
  done
  committed=""
  if [ -n "$since" ] && [ -n "$base" ]; then
    committed=$(git -C "$top" -c core.quotepath=off log "$base..HEAD" --since="$since" --diff-filter=d --name-only --pretty=format: -- docs 2>/dev/null | grep -E '^docs/.*\.md$' || true)
  fi
  paths=$(printf '%s\n%s\n%s\n' "$paths" "$dirty" "$committed")
fi

# Relative (docs/ko/x.md) and absolute (/repo/docs/ko/x.md) paths both end in this shape.
needs_ko=$(printf '%s\n' "$paths" | grep -cE '(^|/)docs/ko/.*\.md$' || true)
needs_en=$(printf '%s\n' "$paths" | grep -E '(^|/)docs/.*\.md$' | grep -cvE '(^|/)docs/ko/' || true)

# Which languages ai-tells ran for. Matched on the invocation rather than on the reminder's own
# wording, which is injected into the transcript and would otherwise let the gate satisfy itself.
# The skill takes `<lang> <mode> [target]`; a run without a language satisfies neither, because
# the skill itself stops and asks in that case.
langs=$(jq -rR "$tool_paths"' | select(.name=="Skill") | select(.input.skill=="ai-tells") | (.input.args // "") | ascii_downcase | ltrimstr(" ") | split(" ")[0]' "$tx" 2>/dev/null) || langs=""
ran_ko=$(printf '%s\n' "$langs" | grep -cx 'ko' || true)
ran_en=$(printf '%s\n' "$langs" | grep -cx 'en' || true)

missing=()
[ "${needs_en:-0}" -gt 0 ] && [ "${ran_en:-0}" -eq 0 ] && missing+=("en")
[ "${needs_ko:-0}" -gt 0 ] && [ "${ran_ko:-0}" -eq 0 ] && missing+=("ko")

if [ "${#missing[@]}" -gt 0 ]; then
  list=""; cmds=""
  for l in "${missing[@]}"; do
    list="${list:+$list and }$l"
    cmds="${cmds:+$cmds,} /ai-tells $l detect <files>"
  done
  jq -n --arg list "$list" --arg cmds "$cmds" '{
    decision: "block",
    reason: ("This session changed docs/ prose without an ai-tells pass for: " + $list + ". Run" + $cmds + " (KO: translationese, word order, commas after connective endings; EN: em-dash asides). One language does not cover the other. To skip deliberately, just stop again and this passes.")
  }'
fi
exit 0
