---
title: Contributing
description: Where the full contributing guide lives, how to pick an issue you can verify, the packages in the monorepo, and how to report a bug, request a feature or report a security vulnerability.
---

# Contributing

Contributions are welcome. The full guide is [`CONTRIBUTING.md`](https://github.com/jo-duchan/tapflow/blob/main/CONTRIBUTING.md) in the repository. It covers development setup, claiming an issue, AI-assisted contributions, branches and releases, tests and commit messages, among other topics.

## Pick an issue {#pick-an-issue}

Look for issues labeled `good first issue` or `help wanted`. The labels also tell you what you need:

- **No `requires: macOS`**: a `good first issue` without it needs only Node.js and pnpm.
- **`requires: macOS`**: the change has to be tested on a real simulator or emulator, so you need a Mac with Xcode or the Android SDK. A pull request that was not tested there is closed, even if the code looks right. Without that environment, you can still post what you found in the code or logs on the issue.
- **`maintainers`**: the issue needs a design decision or involves work already in progress, and maintainers handle it.

Issues are not assigned in advance, and a comment saying you plan to work on one does not reserve it. To claim one, open a draft pull request or post what you found on the issue. See [Claiming an issue](https://github.com/jo-duchan/tapflow/blob/main/CONTRIBUTING.md#claiming-an-issue).

## Project structure {#project-structure}

```text
packages/
  agent-core/       ← DeviceAgent interface and AgentRegistry, shared by the agents
  protocol/         ← WebSocket message types between browser, relay and agents
  relay/            ← relay server, REST API and SQLite
  dashboard/        ← React dashboard, built into the relay (not published)
  cli/              ← the tapflow CLI
  ios-agent/        ← iOS simulator agent
  android-agent/    ← Android emulator agent
  audiotap-helper/  ← macOS audio helper (iOS sound capture, Android host mute)
  mcp-server/       ← MCP server for AI agents
  flow-runner/      ← replays YAML flows
  test-utils/       ← helpers shared by tests (not published)
docs/               ← this documentation site (VitePress)
playground/         ← local integration test environment
```

## Report a bug, request a feature {#reporting-bugs}

Report a bug with the [Bug Report](https://github.com/jo-duchan/tapflow/issues/new?template=bug_report.yml) issue template. Include the steps to reproduce, the expected and actual behavior, and the environment details the template asks for.

Propose a feature with the [Feature Request](https://github.com/jo-duchan/tapflow/issues/new?template=feature_request.yml) template. tapflow is self-hosted, and a proposal that routes app data or streams through an outside service is not accepted.

Do not report a security vulnerability in a public issue. Report it privately, as [`SECURITY.md`](https://github.com/jo-duchan/tapflow/blob/main/SECURITY.md) describes.
