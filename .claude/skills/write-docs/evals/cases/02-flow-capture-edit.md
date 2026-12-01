# AI Agent Flow Capture: "Edit a captured flow" section

- Readers: developers who keep captured flows in their repo.
- What the reader needs: when and how to hand-edit a captured flow, and how it gets re-checked.

Facts (verified):
- A capture cannot record `assertNotVisible` (e.g. a spinner or error that should be gone) or a per-step `timeout`. To add them, or to repair a flow that failed in CI, the YAML is edited by hand, by the reader or by the AI agent.
- The AI agent checks an edited flow by replaying it with the MCP tool `run_flow`. It replays twice and the flow is kept only if both replays pass, to catch a flaky step.
- `run_flow` does not take secrets. A flow that types a secret (`inputText: { secret: NAME }`) cannot be checked this way; capture it again instead.
- Before replaying, the AI agent ends the capture by passing `capture: false` to `connect_device`. While a capture is open, the MCP server refuses any `run_flow` that types text.
