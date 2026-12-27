---
"@tapflowio/flow-runner": minor
"@tapflowio/relay": minor
"@tapflowio/mcp-server": minor
"tapflow": minor
---

`tapflow flow run --retries <n>` runs a flow that failed on the app again, up to 3 times, and reports one that then passes as flaky; `--fail-on-flaky` exits 1 for it. The JUnit report, run records, a run's page and `get_run` say which flows were flaky. `tapflow migrate --ignore-running-devices net-filter` no longer reads the subcommand as the option's value.
