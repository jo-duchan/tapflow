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
- [ ] 2026-12-10 · #1403 · AI session watch page, Agent activity during an MCP Flow Capture: the log is cut into collapsible `TraceStep` rows, "Test" (meta "the agent's own actions") and one "Verify · try N · <flow name>" per replay. A Verify's state icon and meta give its result: "Running", "Passed", "Failed at step N", "Reset failed", "Ended without a result" (skipped), each followed by "on <device>" when it ran on another device. A Test row with a Verify after it starts closed.
- [ ] 2026-12-10 · #1403 · AI session watch page, a passing Verify's body: lucide `file-code` icon and the YAML file name (mono, truncated), "Available while this page is open.", then two outline buttons below it, "Copy YAML" (`copy`) and "Download" (`download`), 120 px each; a "Copied." status line; where the page has no clipboard, a read-only mono textarea with the YAML selected and the ⌘C / Ctrl+C note.
- [ ] 2026-12-10 · #1403 · AI session watch page, a Verify with no YAML: a failed one shows its reason in `--destructive`, as "Step N: <reason>" when it failed at a numbered step and the reason alone otherwise (reset, error, or a step with no number), and no reason line when it has none. Every failed one shows "No YAML: a flow that did not replay is never handed out."; an interrupted one "Ended without a result: the agent left or was disconnected before this Verify finished."; a passing one too large to carry "The YAML is too large to show here. Ask the agent for the file."
- [ ] 2026-12-10 · #1413 · QA viewer, the input error toast: a new notice for an input the device may or may not have taken, title "Not sure that input reached the device", action "Check the screen before doing it again — it may already have happened." It is also what any input error reason this dashboard does not know now shows, in place of "Input is not reaching this device".
- [ ] 2026-12-12 · #1433 · Flow Capture Edit, a step's fragile note: a new reason `turned`, "The app was turned another way here than when you recorded, so this may land on something else. Check it, or remove it.", shown as the other fragile notes are.
- [ ] 2026-12-13 · #1437 · Flow Capture Edit, the device picture: hover, keyboard focus, the element picked to add, and the element a chip shows all use a 2px `--ring` outline 2px out from the element with the gap left empty (no band over the app), no longer `blue-500`; the shown element is set apart only by the rest of the picture dimmed (`--background` at 55%), and its ring is drawn over the picture's edge rather than cut by it. While an element is shown, no other takes a hover ring. A chip whose element is shown takes the `--ring` ring (2px with a band) in place of a blue border or ring. A "gone" check is a button that opens **At this tap** and shows its element there; under either picture, "Not found on this screen." when the element is not there, and under **At this tap** on a turned app "The app was turned here, so this picture cannot show where it is."
