# MCP server: page intro and data note

- Readers: developers setting up an AI agent (Claude Code, Codex, Cursor, VS Code) with tapflow.
- What the reader needs: what this gives them, where setup happens, what must already exist, and the one data caveat.

Facts (verified):
- `@tapflowio/mcp-server` lets an AI agent use the iOS simulators and Android emulators the team runs with tapflow: boot them, install a build, read the screen (UI tree, screenshot), tap and type.
- With it, the reader can ask the AI agent to test the app, to save that test as a flow (link: AI Agent Flow Capture, `/ai-agents/agent-flow-capture`), or to repair a flow that failed in CI (link: section "Fix a failed run" on this page, `#fix-a-failed-run`).
- Setup happens on the computer that runs the AI agent: install the npm package, then register it with the AI agent with a personal access token (PAT) and the relay's address. The relay is the tapflow server that serves the dashboard.
- That computer must reach the relay; nothing changes on the relay. If it cannot reach it yet, the relay may be down or on another network: ask the operator, or see External access (`/operate/external-access`, KO title 외부 접속).
- The AI agent sends what it reads through the MCP server (screenshots, UI trees) to its model. With a cloud model, as with Claude Code or Codex, that leaves the network. Do not ask it to test with data that must stay inside.
