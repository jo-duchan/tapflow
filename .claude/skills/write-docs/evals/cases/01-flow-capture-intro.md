# AI Agent Flow Capture: page intro

- Page: AI Agent Flow Capture (feature page, experimental). Part: the opening of the page, under the H1 and before "How to use". Roles to cover: what the feature gives the reader, how tapflow verifies a flow, what the verification covers and does not. Choose the paragraphs and any H3 yourself.
- Links available: Flow reference `/automation/flows` (KO title 플로우 레퍼런스), Run flows in CI `/automation/ci` (KO title CI에서 플로우 실행).
- Readers: developers and QA/test automation engineers who use an AI agent (Claude Code, Codex) with tapflow's MCP server.
- What the reader needs here: what the feature does for them, and whether they can trust a saved flow.

Facts (verified against source):
- An AI agent tests on a device; AI Agent Flow Capture saves that test as a flow (a UI test in tapflow's YAML format) that CI can run as a regression test with `tapflow flow run`.
- Before returning a flow, tapflow resets the device the same way as `tapflow flow run`, then replays the flow with no AI model. It returns the flow only if the replay passes.
- During the replay, a step that acts on an element waits for that element (selector) up to the step's timeout; if it is not found, the replay fails.
- A step by screen coordinates (tap on a point, swipe) is sent without checking where it landed.
- An expectation is an element the AI agent chose to check after a step (e.g. "Welcome back" after signing in). It becomes an `assertVisible` step; the replay fails if it does not appear.
- If the flow has no expectation, or only expectations that were already on screen before their step, the replay does not confirm what the steps changed, and the YAML's header comment includes the line `Warning: no expectation — the flow checks only that each step could be done`.
