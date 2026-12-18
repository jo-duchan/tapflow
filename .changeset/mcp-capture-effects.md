---
"@tapflowio/mcp-server": minor
"@tapflowio/flow-runner": minor
"@tapflowio/relay": patch
---

A flow an AI agent captures with `capture_flow` now carries the same checks of what each tap and long press did (`expect: { appear, gone }`) as one captured in the dashboard: its Verify watches every touch on two replays from a reset and writes what both saw. Verify always replays twice now, and each touch costs about 2.5 seconds more per replay. flow-runner exports the shared rule (`agreeEffects`, `withoutSecretAnchors`, `effectsByVerify`); the dashboard's Flow Capture uses it unchanged. flow-runner's `EngineOptions` also takes an optional `clock` (`EngineClock`) for the settling waits, and `waitForStableScreen` a `clock` beside its timeout; both default to the real clock.
