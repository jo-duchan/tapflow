<div align="center">
  <img src="https://raw.githubusercontent.com/jo-duchan/tapflow/main/docs/public/readme-hero.jpg" alt="tapflow — Quality for everyone." />

  <h3>Self-hosted mobile app testing for the whole team — manually, with AI agents, or in CI</h3>

  <p>
    Run iOS simulators and Android emulators on Macs you already own. Your team can test apps directly in the browser, let AI agents control devices through MCP, and turn both manual and AI-driven tests into reusable flows that run in CI without an AI model.<br />
    Builds, streams, and recordings stay on infrastructure you control.
  </p>

  <p>
    <strong>No WebDriverAgent</strong>
    &nbsp;·&nbsp;
    <strong>2-line setup</strong>
    &nbsp;·&nbsp;
    <strong>MIT</strong>
  </p>

  <p>
    <a href="https://github.com/jo-duchan/tapflow/stargazers"><img src="https://img.shields.io/github/stars/jo-duchan/tapflow" alt="GitHub stars" /></a>
    <a href="https://hub.docker.com/r/tapflow/tapflow"><img src="https://img.shields.io/docker/pulls/tapflow/tapflow" alt="Docker pulls" /></a>
    <a href="https://github.com/jo-duchan/tapflow/releases"><img src="https://img.shields.io/github/v/release/jo-duchan/tapflow?include_prereleases&sort=semver" alt="Latest release" /></a>
    <a href="https://github.com/jo-duchan/tapflow/commits/main"><img src="https://img.shields.io/github/last-commit/jo-duchan/tapflow" alt="Last commit" /></a>
    <a href="https://www.bestpractices.dev/projects/15158"><img src="https://www.bestpractices.dev/projects/15158/badge" alt="OpenSSF Best Practices" /></a>
    <a href="https://badges.greensoftware.foundation/awards/sci/gsf-sci-2026-00003"><img src="https://img.shields.io/badge/GSF%20SCI-self--certified-2e7d6b" alt="GSF SCI self-certified (GSF-SCI-2026-00003)" /></a>
  </p>

  <p>
    <a href="https://www.tapflow.dev">📖 Docs</a>
    &nbsp;·&nbsp;
    <a href="https://www.tapflow.dev/get-started/quick-start">🚀 Quick Start</a>
    &nbsp;·&nbsp;
    <a href="https://www.tapflow.dev/get-started/introduction">🎥 Demo</a>
    &nbsp;·&nbsp;
    <a href="https://www.tapflow.dev/operate/environment-setup#tapflow-setup">🎬 Setup</a>
  </p>
</div>

<!-- readme-sync:exempt npm-has-no-video -->
<div align="center">
  <a href="https://github.com/user-attachments/assets/dbba8bde-74b6-4fb9-bdb6-3919bc4295c4" target="_blank" rel="noopener noreferrer">
    <img src="https://raw.githubusercontent.com/jo-duchan/tapflow/main/docs/public/demo-thumbnail.png" alt="tapflow demo — click to play" width="100%" />
  </a>
  <p><em>Click to play</em></p>
</div>
<!-- /readme-sync:exempt -->

<p align="center"><em>Streams over H.264 with a zero-buffer decoder (no MSE) — <a href="https://github.com/jo-duchan/tapflow/blob/main/contributing/streaming-latency-log.md">latency measurements ↗</a></em></p>

> **v0.x, actively developed** — backward-compatible by default; breaking changes are rare and always noted in the [changelog](https://github.com/jo-duchan/tapflow/blob/main/CHANGELOG.md). [Roadmap →](https://github.com/jo-duchan/tapflow/blob/main/ROADMAP.md)

---

## Why tapflow?

Testing a mobile build takes a simulator, an emulator or a device, and most of a team has none of them at hand. So everyone else asks a mobile developer:

> **Backend developer** — "How do I install the sandbox build to check what was deployed?"
>
> **Product manager** — "I keep installing and removing versions just to compare behavior."
>
> **Designer** — "I need to check the layout across screen sizes, but I don't have the right devices."

| Solution | The catch |
|----------|-----------|
| Appetize / BrowserStack | Recurring cost, and app builds are uploaded to a third-party cloud |
| Physical devices | Cost, availability, OS coverage, management overhead |
| Xcode / Android Studio | Each teammate needs a Mac and a full mobile toolchain |
| **tapflow** | Runs on Macs you already own, and your team tests from a browser |

## Three ways to test

**Manual QA.** Teammates pick a build in the browser and use it on a real simulator or emulator: touch, keyboard, deep links, audio, offline mode, screenshots and recordings. Flow Capture saves what they did as a flow. [Manual QA →](https://www.tapflow.dev/testing)

**AI Agent QA.** Claude Code, Codex or another MCP client drives the same devices while you watch live, and saves a test it ran as a flow. [AI Agent QA →](https://www.tapflow.dev/ai-agents)

**Automation QA.** `tapflow flow run` replays flows in CI with no AI model, and can write a JUnit report. `tapflow flow import` converts Maestro flows, and your own AI agent can finish what it could not convert or bring over Appium, Espresso and XCUITest tests. [Automation QA →](https://www.tapflow.dev/automation)

## How it works

```text
Browser · AI agent · CI  ←──→  Relay + dashboard  ←── outbound ──  Agent on each Mac
                               (Mac, Linux, Docker)                (iOS · Android)
```

- The **relay** serves the dashboard, stores builds, and passes video and input between people and devices.
- An **agent** runs on each Mac with simulators or emulators. It dials out to the relay, so that Mac needs no inbound firewall rule, and it injects iOS touch directly, without WebDriverAgent.

tapflow is not a device farm, and it does not replace Xcode or Android Studio. It makes the simulators and emulators you already run available to the rest of the team. [VISION.md](https://github.com/jo-duchan/tapflow/blob/main/VISION.md) says where it is heading.

## Quick Start

On a Mac:

```sh
npm install -g tapflow
tapflow setup   # installs what the simulators and emulators need
tapflow start   # starts the relay and the agents (Android only: add --platform android)
```

With npm 12 or later, or pnpm 10 or later, install with [this command](https://www.tapflow.dev/troubleshooting/install-and-agents#install-scripts-blocked) instead. Those versions block install scripts the relay needs.

Open `http://localhost:4000`, create the admin account, and upload a build. If something is missing, `tapflow doctor` says what.

Next: [invite your team](https://www.tapflow.dev/operate/team-and-roles) · [connect an AI agent](https://www.tapflow.dev/ai-agents/mcp-server) · [run flows in CI](https://www.tapflow.dev/automation/ci)

## Requirements

| Component | Requirements |
|-----------|-------------|
| **Relay** | macOS, Linux or Windows on x64 or arm64, Node.js ≥ 22.14. Or Docker |
| **iOS agent** | Apple silicon Mac, macOS 26 or 27, Xcode 26 or 27 with an iOS Simulator runtime, Node.js ≥ 22.14 |
| **Android agent** | Mac, Java, Android SDK with an AVD, Node.js ≥ 22.14. Windows (x64) is community-supported |
| **Browser** | A current version of Chrome, Firefox, Safari or Edge |

The maintainers do not test on Windows, and starting and streaming an emulator there has not been verified. See [Requirements](https://www.tapflow.dev/operate/requirements).

## Self-hosting and security

For a team, run the relay on an always-on machine on your network:

```sh
export TAPFLOW_ADMIN_PASSWORD='<at least 8 characters>'
docker run -d --restart unless-stopped -p 4000:4000 -v tapflow-data:/app/.tapflow/data \
  -e TAPFLOW_RELAY_URL=http://<relay-host-ip>:4000 \
  -e TAPFLOW_ADMIN_EMAIL=you@example.com \
  -e TAPFLOW_ADMIN_PASSWORD \
  tapflow/tapflow:latest
```

The two admin variables create the first account. Sign in with them at `http://<relay-host-ip>:4000`.

On each Mac, install and set up tapflow (the first two Quick Start commands), then connect it with an [Agent-type token](https://www.tapflow.dev/operate/agents#remote-relay-authentication) that an Admin creates in **Settings → Tokens**:

```sh
tapflow agent start --relay ws://<relay-host-ip>:4000 --token <agent-token>
```

- Builds, recordings and accounts are stored on the relay host. tapflow has no cloud service to send them to.
- Browsers always sign in. Agents and tools need a token, except an agent on the same machine as a relay that is not in Docker.
- An AI agent sends the screenshots and UI trees it reads to its model. If that model runs in the cloud, that data leaves your network.
- Without HTTPS, sign-ins and the device stream cross the network unencrypted. Set it up before you use the relay on a network you do not fully trust.

Guides: [Docker](https://www.tapflow.dev/operate/docker) · [Self-hosting](https://www.tapflow.dev/operate/deployment) · [External access](https://www.tapflow.dev/operate/external-access) · [Security & privacy](https://www.tapflow.dev/reference/security). Found a vulnerability? See [SECURITY.md](https://github.com/jo-duchan/tapflow/blob/main/SECURITY.md).

## Documentation

Full docs: **[www.tapflow.dev](https://www.tapflow.dev)**

- **Guides** — [Quick Start](https://www.tapflow.dev/get-started/quick-start) · [Environment Setup](https://www.tapflow.dev/operate/environment-setup) · [Self-Hosting](https://www.tapflow.dev/operate/deployment) · [Uploading Builds (CI/CD)](https://www.tapflow.dev/testing/app-center) · [Troubleshooting](https://www.tapflow.dev/troubleshooting)
- **Reference** — [CLI](https://www.tapflow.dev/reference/cli) · [Configuration](https://www.tapflow.dev/reference/configuration) · [REST API](https://www.tapflow.dev/reference/api) · [Security & Privacy](https://www.tapflow.dev/reference/security)
- **AI Agent QA and Automation QA** — [MCP Server](https://www.tapflow.dev/ai-agents/mcp-server) · [Flow reference](https://www.tapflow.dev/automation/flows) · [Flow Runs](https://www.tapflow.dev/automation/runs)

## Contributing

tapflow is actively developed and PRs are welcome — see [CONTRIBUTING.md](https://github.com/jo-duchan/tapflow/blob/main/CONTRIBUTING.md) for branch strategy, commit conventions, and an architecture overview. For deep dives, the [contributor notes](https://github.com/jo-duchan/tapflow/blob/main/CONTRIBUTING.md#technical-internals) cover the SimulatorKit reverse-engineering and the streaming render pipeline. Everyone taking part is expected to follow the [Code of Conduct](https://github.com/jo-duchan/tapflow/blob/main/CODE_OF_CONDUCT.md).

**Requirements**: Node.js ≥ 22.14, pnpm ≥ 9

```sh
git clone https://github.com/jo-duchan/tapflow.git
cd tapflow
pnpm install
pnpm dev
```

## Recognition

- Gold Prize (NIPA President's Award), Open Track — [2026 Open Source Developer Contest (Korea)](https://www.oss.kr/opensource/hub/62843)
- Self-certified compliant with ISO/IEC 21031:2024 (SCI), verified by GSF — [certificate GSF-SCI-2026-00003](https://badges.greensoftware.foundation/awards/sci/gsf-sci-2026-00003) · [disclosure](https://github.com/Green-Software-Foundation/certification/blob/main/submissions/gsf-sci-2026-00003/disclosure.md)

## License

[MIT](https://github.com/jo-duchan/tapflow/blob/main/LICENSE) — Copyright © 2026-present tapflow contributors

> tapflow bundles [scrcpy-server](https://github.com/Genymobile/scrcpy) (Apache-2.0) for Android screen streaming. See [NOTICE](https://github.com/jo-duchan/tapflow/blob/main/NOTICE) for full attribution.
