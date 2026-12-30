---
'@tapflowio/protocol': minor
'@tapflowio/agent-core': minor
'@tapflowio/flow-runner': minor
'@tapflowio/relay': minor
'@tapflowio/mcp-server': minor
---

AI agents can record the device screen as video through MCP. The new `start_recording`, `stop_recording` and `recording_status` tools turn the holder's stream on for the recording (`session:stream` in the protocol, answered under its `requestId`), mux the H.264 frames into an MP4 with no re-encode, and upload it to the relay recordings store, which now accepts a `view` API token as well as the dashboard cookie. `stop_recording` returns the link to give the person. On iOS the device must be booted with `boot_device` `acceptH264: true` first, since it otherwise streams JPEG; Android always streams H.264. Update the relay and the MCP server together: an older relay cannot send the stream to record, and the tools say so.
