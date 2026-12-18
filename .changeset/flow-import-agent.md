---
'tapflow': minor
---

`tapflow flow import --agent '<command>' --device <name> --build <id>` runs the given AI agent CLI once per Maestro flow with gaps, or per Appium, Espresso or XCUITest test file (`--from appium|espresso|xcuitest`, accepted only with `--agent`), and keeps a flow in `--out` only after tapflow's own `flow run` replays it with a reset and an install. Also `--agent-timeout`, `--limit` and `--yes`; a second run skips units already converted from an unchanged source. Refused on Windows.
