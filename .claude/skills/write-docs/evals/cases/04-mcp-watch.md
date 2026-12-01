# MCP server: "Watch the device an AI agent drives" section

- Readers: the developer who asked the AI agent to test, and teammates they share the link with.
- What the reader needs: how to get the link, who can open it, what they see, when it ends.

Facts (verified):
- When it connects to a device, the AI agent gets a watch link (`watchUrl` from `connect_device`); its instructions tell it to give the link to the person who asked. If it does not, ask it for the `watchUrl`.
- Anyone signed in to the dashboard can open the link. The dashboard has no list of these sessions, so the link is the only way in.
- The page is read-only (clicks do not reach the device) and has no sound.
- Beside the device, "Agent activity" lists what the AI agent does in order: each tap or swipe is also drawn on the device in blue (a swipe as a line from start to lift); typing shows as a character count without the text; a flow run via `run_flow` or `tapflow flow run` shows each step as a collapsible row with its actions; the log keeps the latest 100 entries, is not stored, and starts when the page is opened.
- If the AI agent's connection drops briefly, the page keeps the last frame and waits. The watch ends when the AI agent releases the device (`disconnect_device`) or a teammate starts using the device; the last frame and log stay until the tab is closed.
- Link address: if the relay has an address teammates can open (tunnel or `relay.url`), the link uses it. Otherwise the MCP server builds it from `TAPFLOW_RELAY_URL`; e.g. `ws://localhost:4000` gives a link starting `http://localhost:4000/automation/sessions/` that opens only on the relay's own Mac, where this MCP server then runs (packages/mcp-server/src/client.ts `watchUrlFor`). For an address to share, see External access (`/operate/external-access`, KO title 외부 접속).
