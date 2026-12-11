# Figma sync list

The dashboard's code changes before its Figma files do. This list holds what the code has that the Figma
library or product screens do not yet, so nothing is lost between a PR and the next Figma pass.

- **Add a line in the PR that changes a screen, a component or a token.** Anyone can, contributors too.
  Say what changed and where, not how to draw it: `- [ ] YYYY-MM-DD · #PR · what changed`.
- **Check it off when Figma has it**, with the date: `- [x] … · in Figma YYYY-MM-DD`.
- **Never delete a line.** Checked lines are the record of what reached Figma and when. New lines go at the
  bottom; `- [ ]` finds what is still open.

How to work in the Figma files is in [figma.md](./figma.md).

## List

- [ ] 2026-12-11 · #1419 · Tokens `--machine`, `--machine-foreground`, `--machine-solid` (light and dark values in [DESIGN.md](../DESIGN.md)): the touch marks' machine blue, for what tapflow added rather than the person.
- [ ] 2026-12-11 · #1419 · Flow Capture Edit, the Expected row of a chosen tap: tapflow's checks as `--machine` chips with a lucide `sparkles` icon beside the person's grey chips; a check that something must be gone as an outline chip (`--machine-solid` border) reading `"X" gone`; a check's required state in its label (`"Notifications" (on)`); an info icon after "Expected" with the tooltip; a `↺ N` restore button after "+ Add"; "Nothing is checked after this tap." with a `--warning-solid` dot.
- [ ] 2026-12-11 · #1419 · Flow Capture Edit, the Expected row's buttons (chips, ×, + Add, info, restore) take the `--ring` focus ring.
