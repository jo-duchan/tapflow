#!/usr/bin/env bash
# PostToolUse(Edit|Write|MultiEdit): editing prose under `docs/` at any depth injects a reminder to run the
# ai-tells detect pass. A nudge, not a gate — the gate is at Stop (docs-aitells-gate.sh).
#
# **English, because a contributor's agent reads it.** `.claude/` is committed, so these hooks fire
# for anyone working in the repo with Claude Code — measured: #698 arrived from a first-time
# contributor carrying a `.work/reviews/` record, which exists only because a hook demanded one.
# A Korean-language block is unreadable to exactly the people AGENTS.md says to write English for.
set -euo pipefail

input=$(cat)
fp=$(printf '%s' "$input" | jq -r '.tool_input.file_path // ""')

case "$fp" in
  # The rules files themselves: the /write-docs procedure (fact table, review) is for user-facing pages.
  */docs/AGENTS.md|*/docs/CLAUDE.md)
    jq -n '{
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext: "You changed prose under docs/. Run /ai-tells en detect before finishing (ko for docs/ko/). Finishing without an ai-tells pass for each language you changed is blocked at the Stop step."
      }
    }'
    ;;
  */docs/*.md)
    jq -n '{
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext: "You changed prose under docs/. Docs work (writing, reviewing, translating, applying feedback) follows the /write-docs skill: a fact table with file:line, a grep for the same fact elsewhere, a context-free review, then translation. Run /ai-tells ko detect for docs/ko/ and /ai-tells en detect for the rest before finishing (watch for translationese in KO, em-dash asides, and word order). Finishing without an ai-tells pass for each language you changed is blocked at the Stop step, and one language does not cover the other."
      }
    }'
    ;;
esac
exit 0
