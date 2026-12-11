# To Figma: the code changed first

What the dashboard's code has that the Figma library or product screens do not yet. The other direction,
Figma changed first, is [to-code.md](./to-code.md).

- **Written by** the PR that changes a screen, a component or a token, contributors too: `- [ ] YYYY-MM-DD · #PR · what changed`.
  Say what changed and where, not how to draw it.
- **Checked off** when Figma has it, with the date: `- [x] … · in Figma YYYY-MM-DD`.
- **Never delete a line.** Checked lines record what reached Figma and when. New lines go at the bottom;
  `- [ ]` finds what is still open.

How to work in the Figma files is in [figma.md](../figma.md).

## List

- [ ] 2026-12-11 · #1419 · Tokens `--machine`, `--machine-foreground`, `--machine-solid` (light and dark values in [DESIGN.md](../../DESIGN.md)): the touch marks' machine blue, for what tapflow added rather than the person.
- [ ] 2026-12-11 · #1419 · Flow Capture Edit, the Expected row of a chosen tap: tapflow's checks as `--machine` chips with a lucide `sparkles` icon beside the person's grey chips; a check that something must be gone as an outline chip (`--machine-solid` border) reading `"X" gone`; a check's required state in its label (`"Notifications" (on)`); an info icon after "Expected" with the tooltip; a `↺ N` restore button after "+ Add"; "Nothing is checked after this tap." with a `--warning-solid` dot.
- [ ] 2026-12-11 · #1419 · Flow Capture Edit, the Expected row's buttons (chips, ×, + Add, info, restore) take the `--ring` focus ring.
- [ ] 2026-12-11 · #1419 · Flow Capture Verify, an opened touch step: the effect line names only the checks the file will hold, and a touch that changed the screen with none written reads "A run does not check what this touch changes."
