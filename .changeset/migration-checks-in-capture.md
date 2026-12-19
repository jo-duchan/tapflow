---
"@tapflowio/mcp-server": patch
"tapflow": patch
---

The MCP guide tells an agent to add a check a capture cannot record (`assertField`, `assertNotVisible`, an `assertVisible` with a timeout after a slow step) with `run_flow` while capturing, where `capture_flow` records and replays it, rather than by editing the saved YAML. The migration guide names a password's secret after the source test's environment variable. `connect_device`'s reset failure on a shut-down device and `flow import --agent`'s request say to boot it with `boot_device`, and the needs-secret line says `flow import` takes no `--secret` and that running again runs the agent again.
