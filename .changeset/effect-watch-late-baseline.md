---
"@tapflowio/flow-runner": patch
"@tapflowio/mcp-server": patch
"@tapflowio/relay": patch
---

Flow Capture keeps the check for an effect that came up late, and a point touch's `expect` no longer passes without the screen before it (#1498, #1500). Verify read what a touch brought from the screen once it held still and kept only what a read 1.5 seconds later still showed, so an alert that came up between the two reads was no touch's effect, and the next touch (its OK) took the alert as gone on one replay and not the other: the two replays agreed on neither touch, and the saved flow checked neither. What the later read shows first now counts as the touch's effect once a read 1.5 seconds after it still shows it; that read is taken only when something came up late. Separately, a tap or long press on a point whose flow says what it brings passed when the screen before it could not be read and the screen after it already showed the effect; it now fails as the environment's before the touch is sent.
