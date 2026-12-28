---
"tapflow": minor
"@tapflowio/flow-runner": minor
"@tapflowio/mcp-server": patch
"@tapflowio/relay": patch
---

`tapflow flow run --summary <path>` adds a Markdown table of the results to a file, and `--dashboard-url <url>` links the run's page in CI too, in the log, the summary and the `runUrl` of `--result`. In CI, a refused token or a failed connection no longer prints the relay's host. Signing in to the dashboard from a link opens the page the link was to.
