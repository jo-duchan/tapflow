# Harness regression cases

A change to the writing harness (docs/AGENTS.md "문서 작성 원칙", cases.md, translate-brief.md, review-brief.md) is
checked here before it is applied to pages. Following a rule is not the same as writing well: the 2026-12-01 rules
produced over-simplified terms ("a step that passes only sometimes"), invented concepts ("a step's name") and rows of
the same subject, while every rule was kept.

Each file in `cases/` holds one passage that went wrong in a real review: its readers, what they need from it, and
facts verified against source. No sentences, so a harness cannot pass by copying.

Run every stage the real procedure runs, so a KO problem can be traced to the stage that made it. A harness
directory holds `AGENTS.md`, `translate-brief.md`, `review-brief.md` and `cases.md` (copy the current ones, or old
ones from `git show`).

1. `brief.mjs write` → EN, one subagent per run with no other context. Two runs per harness, since one run says
   little about the spread.
2. `brief.mjs translate` → KO with Codex `gpt-6.1-terra`, as in `references/translate.md`.
3. `brief.mjs edit-ko` → KO after the reader review (no EN, as the real KO lens).
4. `brief.mjs meaning` → the final EN↔KO meaning check on the edited KO, findings only (SKILL.md step 8). Then
   `brief.mjs fix-ko` with those findings, which fixes every meaning or glossary finding whatever its severity
   (severity is not calibrated across reviewers); with none, the edited KO is final.
   Round 2 had no such stage, and a reader edit turned "to catch a flaky step" into a guarantee. Round 3 ran it as a
   rewrite, and it put English wording back into seven sentences while fixing no meaning change.
5. `brief.mjs facts` → one checker reads every output against the case facts and lists what changed meaning. Run it
   with a model that wrote none of the outputs (Codex `gpt-6.2-astra`). The maintainer then judges writing, not
   facts: in round 2 the semantic drift was found only by reading.
6. Shuffle each case's outputs (plus `gold/` where one exists) under fresh labels, give them to the maintainer with
   the key kept aside, and record the verdict and the facts report in `results/`.

Judge the result, not a score: technical accuracy first, then whether a developer understands it on one read,
then whether each language reads as if written in it. A harness change that wins some cases and loses others is not
applied until the losses are understood.
