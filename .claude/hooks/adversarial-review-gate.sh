#!/bin/bash
# PreToolUse(Bash) gate: blocks `gh pr create` unless an adversarial review
# record exists for the current branch AND references the current HEAD commit.
# Review records live in .work/reviews/<branch>.md (local-only, gitignored with
# the rest of .work/). The HEAD-hash check guarantees "reviewed code == PR code":
# any commit after the review invalidates the record until it is refreshed.

input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // ""')
# A payload with no `command` key is not an empty command -- `// ""` made the two identical and the
# gate passed at exit 0. Judge the whole payload instead, the way the sibling gates do; the
# command-position rule below still applies, so an ordinary payload is unaffected.
[ -n "$cmd" ] || cmd=$input
# Match the PR-create invocation only in command position: line start, after
# ; && |, inside $( ) capture, or after then/do. A plain substring match would
# false-positive on commit messages / docs that merely mention the command.
# Backticks are deliberately NOT a command position (markdown quoting).
# Fail-open by design (jq/git missing, not a repo): this gate guards a
# cooperative-but-forgetful agent, not an adversary.
printf '%s' "$cmd" | grep -qE '(^[[:space:]]*|(;|&&|\||\$\()[[:space:]]*|(^|[[:space:]])(then|do)[[:space:]]+)gh[[:space:]]+pr[[:space:]]+create' || exit 0

# Where the session actually is, when that is a work tree; the project dir
# otherwise. This used to read the project dir unconditionally, so a session
# working in a git worktree -- the ordinary way to work while another session
# holds the main checkout -- had its PR judged against whatever that checkout
# happened to be on. Blocking is the harmless half; the other half is that a
# record for that unrelated branch, referencing its own HEAD, satisfied the gate.
#
# Asked of git rather than tested with `[ -d ]`: a path that exists and is not a
# work tree has to reach the fallback, not fail open past it. HEAD is asked for in
# the same breath, because `--show-toplevel` alone succeeds on a repo with no
# commits — and the `|| exit 0` further down would then turn the gate off for the
# checkout the PR actually belongs to, rather than falling back to it. The empty
# case is checked first: `git -C ""` runs against the hook's own directory, which
# is nobody's checkout in particular.
root=$(printf '%s' "$input" | jq -r '.cwd // ""')
[ -n "$root" ] && git -C "$root" rev-parse --show-toplevel HEAD >/dev/null 2>&1 \
  || root="${CLAUDE_PROJECT_DIR:-.}"
cd "$root" 2>/dev/null || exit 0
# The record sits at the repo root, not beside wherever the shell happens to sit.
top=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null) || exit 0
head=$(git rev-parse HEAD 2>/dev/null) || exit 0
record="$top/.work/reviews/${branch//\//__}.md"

if [ ! -f "$record" ]; then
  echo "Blocked: no adversarial review record ($record). Before creating a PR, have an independent context (a fresh subagent — no extra accounts needed; Codex is optional) review the diff, then write findings and dispositions (fixed / skipped+reason) to that file, including the full 40-char HEAD hash (git rev-parse HEAD). Docs-only PR: skip the review but still write the record with the skip reason and the same full HEAD hash. If this command is not actually creating a PR (the text merely mentions the command), split that text into a separate command. See: AGENTS.md > Adversarial Review." >&2
  exit 2
fi
# Anchored on hex boundaries: unanchored, the match is satisfied by any longer
# hex string that merely contains the sha, which is not "reviewed == shipped".
if ! grep -qE "(^|[^0-9a-fA-F])$head([^0-9a-fA-F]|$)" "$record"; then
  echo "Blocked: $record does not reference the current HEAD ($head). Either commits were added after the review, or the record contains an abbreviated hash — refresh the review against the current diff and record the full 40-char hash (git rev-parse HEAD), then retry." >&2
  exit 2
fi

# **A branch that changes user docs also records each /write-docs step.**
#
# The write-docs procedure has steps that leave no file behind — the whole-flow check, the KO
# ai-tells pass — and those are the ones that got skipped: on 2026-12-06 a reference rewrite reached
# its PR without either, each judged "covered" by a neighbouring step, and only the user noticed.
# A step with no artifact does not happen (root AGENTS.md); this makes each one an artifact. A step
# may be skipped, but only by writing `skipped: <reason>` or `n/a: <reason>` against it, so a skip is
# a decision someone wrote down rather than a silence.
#
# Scope: Markdown under `docs/` changed on this branch since it left main; a deleted page has no
# prose left to check, so deletions alone do not count. `docs/AGENTS.md` and
# `docs/CLAUDE.md` are the writing rules, not pages a reader opens, so changing only them does not
# ask for the steps. The keys are read only inside the `## write-docs steps` section, so a line
# elsewhere in the record that happens to start with `- facts:` does not count.
base=""
for ref in origin/main main; do
  b=$(git merge-base HEAD "$ref" 2>/dev/null) && { base=$b; break; }
done
# From the repository root: a pathspec is relative to the cwd, so a session sitting in `docs/` would
# otherwise ask about `docs/docs` and pass a changed page with no steps.
if [ -n "$base" ] && git -C "$top" -c core.quotepath=off diff --name-only --diff-filter=d "$base" HEAD -- docs 2>/dev/null \
    | grep -E '^docs/.*\.md$' | grep -qvxE 'docs/(AGENTS|CLAUDE)\.md'; then
  section=$(awk '/^## write-docs steps[[:space:]]*$/{on=1; next} /^## /{on=0} on' "$record")
  missing=""
  for key in facts outline en-review ko-review ko-meaning flow-en flow-ko ai-tells-en ai-tells-ko render checks; do
    # A value, and not a bare `skipped:` / `n/a:` with no reason after it.
    printf '%s\n' "$section" | grep -E "^[-*][[:space:]]+$key:[[:space:]]*[^[:space:]]" \
      | grep -qvE "^[-*][[:space:]]+$key:[[:space:]]*(skipped|n/a):?[[:space:]]*$" || missing="$missing $key"
  done
  if [ -n "$missing" ]; then
    echo "Blocked: this branch changes docs/ pages, and $record has no value for these /write-docs steps:$missing. Add a '## write-docs steps' section with one line per step, e.g. '- flow-ko: 10 findings, 6 fixed, 4 rejected (reasons below)'. A step you did not run gets 'skipped: <reason>' or 'n/a: <reason>' (for example 'n/a: no KO change'), never silence. Steps: facts, outline, en-review, ko-review, ko-meaning, flow-en, flow-ko, ai-tells-en, ai-tells-ko, render, checks. See .claude/skills/write-docs/references/review.md." >&2
    exit 2
  fi
fi
exit 0
