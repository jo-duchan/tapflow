---
type: rules
topics: [relay, websocket, server]
status: living
---

# relay — AGENTS.md

> Common rules: [AGENTS.md](../../AGENTS.md) | Full index: [INDEX.md](../../INDEX.md)

---

## WHAT

WebSocket relay server + dashboard serving: handles NAT traversal, session routing, and JWT auth, while also serving the dashboard static files from `public/` over HTTP.
A single process on a single configurable port (default: 4000) handles both WebSocket connections and HTTP static serving. With `tls` configured it terminates HTTPS + WSS on that same port (LAN secure context, required for WebCodecs hardware decode) — full setup in [`docs/reference/configuration.md`](../../docs/reference/configuration.md). Given a `tunnelPort` it also listens on a loopback-only **tunnel port**: the same handler, `WebSocketServer` and TLS material, but nothing arriving there counts as local. The CLI passes one whenever a tunnel is configured (default 4001, `TAPFLOW_TUNNEL_PORT`); `server.ts` passes only what `local.tunnelPort` names, because that entry point starts no tunnel.

## Domain Structure — apps / builds separation (migration 004+)

`apps` and `builds` are separate entities.

- **apps**: product-level app identity. Its bundle IDs live in `app_bundle_ids` (migration 020, #1086), one row per (app, platform), so an app can have a different ID on iOS and Android. Two rules the table does not hold are kept in `lib/appBundleIds.ts`: **an ID belongs to one app whatever the platform** (every ownership lookup ignores the platform; `POST /apps` refuses a taken ID with 409) and **an app has at most one ID per platform** (a different ID for a platform the app already has goes to that ID's own app, so a build flavor stays separate). `platform` is `ios` | `android` | `both`, widened when a build or ID for the other platform arrives. `__unknown__` collects builds whose ID could not be read and never takes part in a create or a merge. `POST /apps/:id/merge` moves one platform's ID and builds into another app and deletes the source when it has nothing left, and `POST /apps/:id/split` moves them into a new app, the way back (the source must keep its other platform). The rules for the side that leaves are one function, `cannotLeave`, shared by both; everything else a build has hangs off `build_id` and follows it, and only `builds.app_id` points at `apps`.
- **builds**: build artifacts. `app_id FK → apps.id`. Contains `version_name`, `build_number`, `file_path`.
  `version_name` / `build_number` are what the build file says and never change after upload; a person's values go
  in `version_name_override` / `build_number_override` (migration 022, #1084). **Read builds through the
  `builds_effective` view**, which is the one place the value in use is made (`binary_*` keeps the file's).
  `__tests__/buildsEffectiveReads.test.ts` finds a query that reads them straight from `builds` — a floor; the fence
  is `buildOverride.test.ts`. Write rules (trim, empty = none, 100 characters, an override equal to the file's value
  is none) are `lib/buildVersion.ts`, shared by the upload and the edit. The label (`version_label`) is not the app's
  name when the file has none: that is the file name.
- An upload's bundle ID finds its app (`routeUploadToApp` / `upsertApp`) → re-uploading the same app adds only a new `builds` row. `app_id` adds the ID to the named app only when that app has none on the platform and no other app holds it; an `app_id` naming no app (merged away) is routed by the ID. A build's `platform` is its file type, never the caller's field.

Build file storage path: `uploads/builds/`.

## Schema conventions

What the schema already does, written down so the next table follows it rather than whatever the last migration
happened to show. Each cites where it holds.

1. **A fact is stored once.** A value a person may set beside one tapflow derives goes in its own NULL-able column,
   NULL meaning "not set", and the value in use is made in SQL with `COALESCE`: `users.display_name` (the email's
   name part otherwise), `builds.*_override`. When several queries read it, one VIEW makes it (`builds_effective`),
   so no query can forget. `device_prefs.display_name` falls back in the dashboard instead, because devices are not
   in the database. NULL is the only "not set": `users.display_name` keeps that in code (`api/profile.ts` stores
   `trim() || null`); from 022 a CHECK holds it in the schema too (`trim(x) <> ''`).
2. **Many of a thing to one is a table, not columns**: `app_bundle_ids` (an app's ID per platform),
   `flow_run_video_chunks` (a video's chunks). `flow_run_videos` is a table of its own for timing, not count: its
   chunks arrive before the flow row exists.
3. **A closed set of values is a CHECK**: `status_label`, `platform`, a skipped flow's reason only with a skip
   (017).
4. **A rule the table cannot hold lives in one `lib/` function with tests**: `lib/appBundleIds.ts` (an ID belongs
   to one app whatever the platform), `lib/buildVersion.ts`.
5. **Migrations are numbered and only added.** A table another references is never rebuilt — inside the migration
   transaction `PRAGMA foreign_keys = OFF` does nothing, so dropping it fails (020). One nothing references may be,
   inside the transaction (017). 007 rebuilt `apps`, which `builds` references, under that same no-op pragma: it is
   the case 020 warns about, not a precedent. A view references nothing and is dropped and recreated when its table
   gains a column. Dropping a column is a decision of its own. A column nothing reads: `builds.label` (the upload
   still writes it).
6. **One `users` row is not a person**: `placeholder = 1` (migration 025, at most one by a partial unique index) is
   the author a removed member's comments move to (#1327), since `comments.author_id` is NOT NULL and `comments`
   cannot be rebuilt (rule 5). A team route that lists members, or acts on one by an id taken from the request, adds
   `placeholder = 0`; an id from a session cannot name the row, since it has no password. Find the row itself only by
   the flag, never by its address. Rules and reasons: `lib/removedMember.ts`.
7. **A build id is never handed out twice** (migration 026, #435). `build_id_high_water` holds the highest id ever
   inserted, and the upload inserts `high_water + 1` explicitly. The trigger `builds_id_never_reused` aborts any
   `INSERT INTO builds` whose id is at or below the mark, with `build id already used`. That includes a manual SQL
   fix and a row copied back from a backup. To put such a row back, give it a new id the way the upload does:
   `(SELECT high_water + 1 FROM build_id_high_water)`, and move its comments, recordings and runs to that id. Leaving
   the id out does not work: SQLite then picks `MAX(id) + 1`, which is at or below the mark once the newest builds were
   deleted. Lowering the mark is safe only when no build ever had an id above the new value, because the next upload
   would hand that id out again. On an install that existed before 026, the mark starts at the highest id still
   present, so an id purged before the upgrade can be handed out once more.

iOS build format: `.app.zip` **or** `.tar.gz`/`.tgz` (EAS `eas build` simulator artifacts). `.ipa` uploads return 400. `.tar.gz` is stored natively (no re-zip) so the `.app`'s exec bits / symlinks survive to install time; `tar` extraction happens on the macOS agent.
- Auto-extracts `CFBundleIdentifier`, `CFBundleShortVersionString`, `CFBundleVersion`, `CFBundleDisplayName`/`CFBundleName` from the top-level `*.app/Info.plist` (zip: `unzip -p`; tar: `tar -xzOf`).
- Validates simulator slices by reading `LC_BUILD_VERSION`'s platform from the executable's Mach-O header (`lib/machoPlatform.ts`, #1338), so it runs on every OS, Linux and Docker included. A CPU check cannot do it: a device slice and an Apple Silicon simulator slice are both arm64. A file it cannot read, or a slice without `LC_BUILD_VERSION` (a deployment target below iOS 12, even from a current Xcode), skips the check and the install reports the problem instead.
- `.tar.gz` uploads are validated before storage (`validateTarGz`): rejects path traversal (`..`/absolute), symlink/hardlink entries, corrupt gzip, and gzip bombs (`TAPFLOW_MAX_UNPACKED_BYTES`, default upload cap ×4). `tar` resolves PAX/GNU long names so header parsing can't be bypassed.
- `.app.zip` uploads get the same refusals (`validateZip`), read from the central directory in-process (`lib/zipEntries.ts`), because the Docker image's BusyBox `unzip` shows no mode bits. Its size check uses the declared sizes: the relay never inflates a whole zip.

## HOW

- The agent connects to the relay via outbound WebSocket first (the key to NAT traversal).
- **Auth boundary**: connections from `localhost` **on the relay port** are unauthenticated; every other connection must authenticate — browsers by JWT cookie or a PAT with the `view` scope, agents by a PAT with the `agent` scope whose owner is currently an Admin (`Authorization: Bearer`).
  **Every credential is re-read from the database, at the handshake and for as long as the socket is open.** `getAuth` checks the users row on every call, which is the one place every cookie path passes; a remote socket's principal (cookie user + JWT `exp`, or PAT id) is kept in a `WeakMap` and re-judged by `revalidatePrincipal` on the heartbeat and from `onAuthChanged()`, which the team, token and invitation handlers call after their write. A new handler whose write can take access away gets that hook too; the heartbeat still catches it within 30 s if it does not. Host-only doors (`auth/init`, `auth/status`, `/api/v1/logs`) share `resolveRequestClient` with the same trusted-proxy list as the socket path. **Loopback on the tunnel port is not local.** A tunnel client (rathole, `tailscale serve`) connects from loopback on someone else's behalf, and rathole adds no header, so the listener is the only fact that tells it apart from `tapflow start`'s own agent. `resolveClientAddress` takes a required `viaTunnel` for that, and requests are marked by the tunnel server before anything reads them. The role (browser / agent / stream) is decided in `classifyConnection` (`lib/connectionAuth.ts`); a `browser`-role socket that sends an agent-only message (`directionOf` from `@tapflowio/protocol/validate`, which counts `stream:register` as its own direction) is closed with 1008, and so is an `agent`/`stream`-role socket on a token without `view` that sends a browser-direction one (agents' own sends are `AgentToRelay | AgentToBrowser`, none browser-direction). That set used to be `AGENT_MSG_TYPES`, a hand-copied array of 29 literals held against the protocol by two type assertions; it is derived now, and the derived set was verified member for member against the array it replaced.

  **The role and direction are settled before the shape is, and the order is load-bearing.** A malformed frame is dropped, but an agent-only type a browser spoofed *badly* must still close the socket — gating after shape validation lets such a spoofer keep its connection. The direction is a fact about the `type` alone, which is known even when the payload is not. A failed handshake is the one exception: it confers no role, so an agent whose `agent:register` does not parse gets its frame dropped rather than a `Forbidden` close, and its next attempt still introduces it.
- JSON messages and binary frames share the same WebSocket connection, branched by the `isBinary` flag.
- Control message protocol: `input:touch:*`, `input:pinch:*`, `input:button`, `input:key`, `input:type`, `input:rotate`, `input:posture`, `input:keyboard:toggle`, `device:boot`, `device:lease`, `device:shutdown`, `session:start`, `session:leave`, `session:end`, `session:activity`, `clipboard:read`, `clipboard:write`, `network:set`, `watch:start`, `watch:stop`, `agents:list` — the authority is `BrowserToRelay`, not this line.
- **The message shapes live in [`@tapflowio/protocol`](../protocol/AGENTS.md), not here.** Every message the relay *originates* goes through `sendTo(socket, msg: RelayOutbound)`, so adding one means adding it to that union first — the compiler will not let you do it in the other order. **Inbound frames are parsed into a discriminated union at the door** (`parseInbound`), not cast — see the header of `protocol/src/validate/`. Which frame gets forwarded differs by direction and is checked by `scripts/__tests__/browserInboundRouting.test.mjs`:

  - **agent → browser: the original frame (`raw`).** `z.object` strips undeclared keys, so forwarding the parse product would delete a field a newer agent added — the one direction where the sender is the more recently updated side.
  - **browser → agent: the parse product (`msg`).** Here the stripping is the point: a key a viewer appended from devtools is gone before any agent sees it.

  **A refused browser request is answered, not just dropped.** The envelope is judged separately from
  the payload, so a frame with a valid sessionId and its required or optional requestId can be answered.
  `refuseMalformed` sends the error type that request's own waiter reads, with `reason: 'malformed'`
  on the input pair. Without it this door would have converted an answered failure into silence: a
  malformed `open-url` used to reach the agent, whose guard answered, and `IOSAgent.ts` names this
  validation as what takes that over. The cost is worst on the inputs, because `awaitInputAck` reports
  silence from a never-acked session as **success** (#457). `ANSWERABLE` and `refuseMalformed` are held
  to the derived required-correlator set plus optional lifecycle shutdown by
  `scripts/__tests__/correlatedRequestsGated.test.mjs`. A malformed shutdown echoes a supplied ID and
  omits it when absent; an invalid supplied ID remains an unanswerable envelope.

  Agent payloads are **deliberately not validated**, and the reason is not a deferral. `AgentRegister.platform` is `string`, open so a third-party platform can register through `AgentRegistry.register()` (OCP), while `ChromePayload` is a closed two-member union — so a platform this repo promises to support has no valid `session:chrome` variant, and refusing one would cost it bezel and buttons for the life of the session. The eight messages the relay *consumes* (`agent:register`, `agent:devices`, `agent:resources`, the screenshot and ui-tree replies, `ui:field:response`) are validated, with a `.default()` for every field the relay used to read through a `??`.
- **Clipboard bridge** (`clipboard:*`): browser→agent `clipboard:read` (`payload.press`: `'copy' | 'cut'` presses that chord on the device first) and `clipboard:write` (`payload.text`, `payload.pasteAfter`); agent→browser `clipboard:data` / `clipboard:write-done` / `clipboard:error`, correlated by `requestId`. Unlike the other agent→browser replies these are **bound to the session's own `agentSocket`** — their payload lands on the viewer's host OS clipboard, so a second agent must not be able to address someone else's session. An undeliverable request answers `clipboard:error` immediately rather than letting the caller's deadline expire. Agents advertise `capabilities: ['clipboard']` in `agent:register`; the relay echoes them on `session:joined` so a viewer can tell a capable agent from one that predates the feature instead of inferring it from silence.
- **An input the relay cannot dispatch is answered here, with a reason.** The four terminal frames get an
  `input:error` and `input:type` gets an `input:type-error`, so an MCP or browser caller fails now instead of
  waiting out its own timeout — which its fallback would report as success. `input:type` used to receive
  nothing and burn its full deadline; widening the terminal set would not have fixed it, because its waiters
  key on the `input:type-*` pair and ignore an `input:error`, and L5c did what the note here called the
  honest fix — a reply in the shape those waiters read.
  Two situations reach that reply and only one is the agent's fault, so they carry **different prose
  and the same reason**: a held session with a closed socket is `agent offline`, while no session at
  all is `Session not found` — evicted after the reconnect grace, or never valid, and the agent may be
  perfectly healthy. `device:boot` already told that pair apart with those two strings. The reason is
  `channel-unavailable` for both because the set is derived from what a consumer must *do* differently
  and both want a reconnect or a re-join; the machine field was right for both while the prose was
  wrong for one, which is the concrete case for reading `reason` rather than `message` (#492).
  **Everything else gets nothing, and that is the contract**: opening and move frames, `input:rotate`,
  `input:posture`, `input:keyboard:toggle` and `input:touch:cancel` (whose sender is leaving, #1115) have no
  waiter, so a reply would be one nobody is listening for.
  The thirteen `input:*` cases are **two clauses**, split by whether an ack answers them, and the split is
  load-bearing rather than tidy — the correlator gate belongs on the answered five, and written into the
  shared body it would have dropped every opening and move frame with it.
- **A browser-role command is acted on only from the client the session is bound to** — one client's several sockets are one holder, which is what a browser tab needs and what a socket could not express. The mirror of the
  clipboard rule above, and it was missing until L5c on **every** branch: the relay resolved the session and
  forwarded without asking who was asking, so any authenticated client that knew a session id could drive a
  device another tester was looking at — `clipboard:write` pasting its text into that device,
  `clipboard:read` pressing copy or cut on it with the payload landing on *that* tester's host OS clipboard,
  `session:end` deleting their session. The reply then routed to the session's own browser, never to the
  injector.
  `dispatchTarget` decides it once for all of them — session exists, **this client owns it**, agent
  connected — and each case wraps the prose it returns in the reply type its own waiter reads. The two
  ownership strings are one reason with different prose (`ownershipRefusal`), the treatment #492 settled:
  telling a caller the session is in use when it is idle steers it off a device it could have had.
  **A refusal is answered where a waiter exists and dropped where none does.** `input:*`, `device:boot`,
  `open-url`, `app:*` and `clipboard:*` are answered — `awaitInputAck` reports silence from a session that
  has never acked as *success*, so a silent refusal would report a command that never left the relay as
  having landed. `session:leave` and `session:end` are dropped, because neither has a reply and inventing
  one would grow the wire for a message no consumer reads.
  **A session is owned by a *client*, not by a socket** (#527). The owner is `<userId>:<clientId>`, taken
  from the `?client=` query parameter at the handshake and minted per connection when absent — the
  parameter is wire contract and is specified in protocol's AGENTS.md, *Connection handshake*. There is
  no fallback branch, and a caller that identifies itself gets an identity spanning its sockets while one
  that does not gets the per-socket identity ownership used to have. The dashboard sends one value per
  *document*, deliberately not `sessionStorage`: that store is copied into a tab opened from another, and
  two tabs sharing an identity would silently take each other's devices.
  **`device:shutdown` has its own, weaker gate** — refused when another client holds the session, permitted
  when nobody does. Not "owned by me", because the unmount teardown races its own viewer socket's close on
  a different connection: if the close lands first the session is unheld, and an owns-it gate would refuse
  the very teardown that stops a device costing money. The residual surface — a device between owners — is
  the price, and it is unchanged from before, when this command had no gate at all.
  A session held by a client that identified itself with **nothing** relaxes the gate further, since each
  of that client's connections was granted a separate identity and none of them can pass an ownership
  test — **but only for the same signed-in user**, so a build predating the parameter never becomes a way
  to power off a colleague's device. Whether an identity was *claimed* or *granted* is a field on the
  session: a first version recovered it from the identifier, which the caller supplies, so claiming one
  that looked granted handed the caller its own exemption.
  It is **not** an exception to being answered, and used to be both. `reachableTarget` is `dispatchTarget`
  minus the ownership clause, so the other two refusals — no such session, agent gone — come back as
  `device:shutdown-error` instead of the silence that burned `shutdownDevice`'s 30s deadline with no cause
  (#542). Splitting the resolver rather than inlining two checks is what makes closing #527 a one-line
  move to `dispatchTarget`; the cost, written down rather than waved past, is that a non-owner now learns
  whether a session id exists — small against being able to shut that device down, which it still can.
  The app-command handlers check ownership **after** the session lookup and **before** the build lookup,
  deliberately not through `dispatchTarget`: that resolver also decides agent liveness, and using it there
  would move `agent offline` ahead of `Build not found`, changing which of two simultaneous problems the
  caller is told about.
- **The relay keeps a record of the build on each device, so a viewer coming back does not wipe it** (#1087).
  An install clears the app's data first, and a reconnecting viewer sends one per `device:ready`. An
  `app:install` with `keepIfInstalled` is answered here when `Session.installed` names the same build (id and
  stored path), or joins `Session.pendingInstall` when that build is already on its way. The record is
  dropped wherever the app may have gone without the relay installing over it — a shutdown, a ready that is
  not explicitly warm, a full-erase or run-reset boot, another install starting — and the pending half also
  in `rejectPending`, which every way an agent leaves passes through (a restart that replaces its socket
  skips the hold). Treating an unknown ready as cold has a cost, written down rather than hidden: a device
  that was shut down outside tapflow (Simulator.app, DeviceHub, a crash) and came back with the app's data
  intact is reinstalled anyway. The relay cannot tell that case from iOS's zombie recovery, which erases.
  The opposite direction has a cost too: an app deleted on the device by hand, or a simulator erased and booted
  again outside tapflow before tapflow boots it, stays recorded — the next boot reads as warm — so a
  reconnect answers "installed" and Launch fails, where it used to reinstall. Picking the device again
  installs it. Fixing it needs the agent to report a shutdown it did not perform; no one has hit it.
  `appInstallKeepIfInstalled.test.ts` walks each way the record is dropped.
- **A device remembers the person it is waiting for** (#1087, `Session.waitingOwner`). The owner fields are
  cleared on release, so without it the same person coming back from another browser read as anyone. It is
  tied to the idle countdown the relay already keeps, not a second timer: set where a person's countdown starts
  in `clearBrowser`, kept while an AI client borrows the device (the existing `lastHolderWasAi` /
  `idleResumeOnLeave` rule decides whose countdown it is) and restored in full when it leaves, ended by a
  person's join, the timer, or a shutdown. A person taking it, or shutting it down, leaves `endedBy` for the one
  waited for. **A shutdown counts when it is forwarded to the agent** (`noteShutdown`), so a refused one ends
  nothing, and **the countdown is cancelled when the agent reports the device down** (`settleShutdown`), so a
  shutdown that fails keeps its backstop, and the wait and notice it ended are put back (`undoShutdown`) — unless a boot went out after that shutdown (`bootAfterShutdown`): its
  done then answers a device someone has picked up again, and the wait and countdown on the session are that later
  pick-up's. A waiting device is also not a candidate for a capacity shutdown, as a person's countdown is not one
  for a lease. Nothing here refuses a join: a teammate may take a waiting device, and
  the dashboard asks first. The listing reads all of it per asker *user* (`list(…, askerUser)`), because a person
  is a different client in each browser. `endedBy` is not cleared by being read: every open tab polls. Held by
  `sessionWaitingOwner.test.ts` (rules) and `sessionResumeRelay.test.ts` (wiring, two signed-in users through the
  tunnel port, since loopback sockets are all one anonymous user).
- **A session an AI client holds can be watched, read-only** (`watch:*`). The rules live with the code, and
  the ones that are easy to undo are these:
  - **Watchers are an index in `SessionManager`, never `owner` or `browserSocket`,** each bound to the owner
    key it was admitted under. A *different* client binding the session evicts them (`holder-changed`) —
    otherwise whoever watched the agent would go on watching the person who picked the device up next. The
    same client re-joining keeps them, and `remove()` evicts on every path.
  - **The ownership gate is not the only gate a watcher meets.** `mayShutDown` passes anyone while the session
    is unheld, which is exactly the holder's reconnect grace, so a watching socket is refused `device:shutdown`
    and `session:start` for the session it watches before the usual gates run.
  - **What reaches a watcher is an allowlist**: video frames (not audio), the device's description (chrome,
    device info, postures, booting, ready) and the lifecycle (agent away, rebound, holder left, ended), and what the holder just did (`watch:action`,
    built by the relay from the commands it passed on). Every
    reply to something the holder asked — acks, clipboard, network state — stays the holder's.
  - **One keyframe-aware sender per watcher, and a watcher's drop asks for no IDR.** The sender's drop state
    lives in its closure, so a shared one would let a slow watcher push the holder into drop-to-keyframe; and
    an IDR changes the encoder's output for everyone, so a watcher on a slow link requesting one on every
    drain would cost the holder forced keyframes. A watcher resyncs on the periodic keyframe (plus the one
    throttled request when it starts watching). Frame forwarding is not gated on the holder either: watchers
    keep the picture through the holder's reconnect grace.
  - **A holder cannot watch its own session** — it already receives every frame, and the watcher gates would
    then refuse its own shutdown and re-join.
  - **`watchUrl` follows the invite rule**: sent only when `forTeammates(resolvePublicBaseUrl(…))` gives an
    address; otherwise omitted and the client builds the link from the address it dialled.
  - **An unauthenticated loopback socket may hold a session but never watch** — any browser on the relay's Mac
    reaches loopback without a credential. `mayWatch` is decided once at the handshake.
- JWTs are issued based on team invite links.
- **Every address handed to someone else is decided in `lib/publicUrl.ts`** — invite mail, the link the dashboard copies, CORS, and what `/api/v1/relay/host` reports. Never from the `Host` header (#6). A tunnel's `publicUrl` is for teammates' browsers and `relay.url` is where agents connect, so the endpoint reports them separately. **What a tunnel actually did beats what config says**: config names a tunnel but not whether it came up or at which address (Tailscale's is detected, #794), so an entry point that starts one passes the outcome as the `RelayServer` `tunnel` option, and the CLI starts the tunnel before the relay for that reason. No option means no entry point manages a tunnel, and config is trusted — the standalone `server.ts` case. `scripts/__tests__/teammateUrlsSingleSource.test.mjs` holds that only `publicUrl.ts` and `config.ts` read those two settings.
- Serves the `public/` directory as HTTP static files (dashboard build output).
- The relay does not buffer stream data — it forwards immediately on arrival.
- WebSocket upgrade requests and regular HTTP requests are split on the same port.
- A heartbeat (`runHeartbeat`, every `HEARTBEAT_MS`=30s) pings every socket (agent/browser/stream); a socket that has not answered for 1.5 intervals → `ws.terminate()`, which fires the existing `close` cleanup — detects dead sockets without waiting for TCP timeout.
  **Liveness is a pong timestamp, not a swept flag**, and the difference matters beyond termination. The flag was set `false` for every socket at the start of a sweep and back to `true` when the pong returned, so a healthy socket read as dead for a whole round trip — harmless while it only decided termination, and not once session occupancy and `busy` read it. The window was longest for the holder: video goes out on that socket and the ping is queued behind it. Occupancy and `busy` take the same predicate; two that disagreed would show a device as free while a join for it was refused (#579).

### API Endpoints (builds / apps)

Routes are registered in `RelayServer.ts`; user-facing reference: [`docs/reference/api.md`](../../docs/reference/api.md).

> **Deletion lifecycle (issue #258)**: review status and deletion are orthogonal. `status_label` (incl. `Done`) is a pure review state and never schedules deletion; purge keys off `delete_after` only, which is set by the explicit schedule-deletion action. `completed_at` is informational.

> **A build goes with everything that points at it, on one path.** `deleteBuildsWithDependents` (`lib/buildDeletion.ts`) is used by both the daily purge and app deletion: recordings, run records and their screenshot files, then the build file. App deletion used to delete only the build rows, so an app with a recorded build failed on the recordings foreign key and one without left its build files on disk.

### A device list after registration (`agent:devices`, #1085)

An agent re-reads its simulators or emulators every 30 s and sends the whole list when it changed, to a relay that
announced `'device-updates'` on `agent:registered`. `handleAgentDevices` diffs it against that socket's sessions:

- **A new device gets a session under the identity the socket registered with** (`agentIdentities`), not one read
  off its other sessions — an agent that registered with no devices has none to read, and its first device would
  otherwise come out with no agent name, no capabilities, and no way for the next restart to rebind it.
- **A listed device is refreshed by `refreshDevice`, not `agentFields`.** Name, form factor, and a version the list
  still carries. `deviceServiceTier` comes from `device:ready` and shutdowns, so a list read in between must not move
  it. `REFRESHED_FIELDS` is held against `deviceFields` by a test.
- **Its status is taken from the list only while the relay is not tracking the device itself** (`applyListedStatus`,
  #1410): no boot pending, no ready stream (`readySent`; a stream socket registered before `device:ready` does not
  count), no eviction within its grace, and only `booted` or `shutdown`. Otherwise a
  device started or quit outside tapflow kept the status it registered with, so a quit one's boot was charged warm and
  one started by hand could be leased and reset. A listed `shutdown` clears what `device:shutdown-done` does. The agent
  sends a status change and resends its list every 10 reads, so a status dropped here is offered again. An agent whose
  device went down under a stream has to say so, or the relay keeps counting it as streaming: Android reports the dead stream with an
  uncorrelated `device:boot-error`, iOS closes the socket once simctl lists the simulator shut down (its capture helper
  exits when the device does; before, it sent the last picture for good and nothing ended).
- **A device that left is removed only if nobody holds it.** One in use is marked `deviceGone`, left out of the
  listing and the lease, and removed by the heartbeat (`sweepGoneDevices`) once `goneAndVacant`: an idle shutdown
  sends `device:shutdown` and keeps the session, so no single place sees a session stop being held. Removal goes
  through `removeSession`, which also releases the boot gate.
- **Only the one who was on a gone device may re-join it** (`SessionManager.join`): the same client, or the person a
  dropped session is waiting for. Anyone else holding the id would boot a device that is no longer there and, as its
  holder, keep the session from being swept.
- **Only the socket that registered last takes a list** (`latestAgentSocket`). A re-register evicts the sockets it
  finds through their sessions, so one that registered with no devices lingers until the heartbeat.
- The two-reads-in-a-row rule for a missing device lives in the agent (`DeviceListWatcher`): the agent sends on
  change (and a resend carries the device as last sent), so the relay never hears the second absence.

Device prefs and favourites (`api/devicePrefs.ts`, migration 021) are laid over `agents:listed` by
`withDevicePrefs`, keyed by `SessionInfo.agentKey` (`agentId ?? agentName`) and the device id. **Nothing is removed
from the listing**: an MCP client and the lease read the same one, and a hidden device must stay usable to them.

### App log routing (#153)

`app:log` is accepted only from the session's own agent socket and is sent only to its current holder. It is not
cached or sent through `forwardToWatchers`: app logs belong to the active QA holder, and an unrelated agent must not
be able to address another session's viewer with them. **A chunk is forwarded only for the launch the relay last
sent** (`appLogLaunches`), and only while the holder that sent it still holds the session: an install, a
clear-state, a shutdown or the session's end forgets the launch, and a stream that outlives its holder reaches
nobody. Each `app:log.launchId` is that launch's request id, which the viewer also uses to discard late chunks from
an earlier launch. Above `APP_LOG_BACKPRESSURE_BYTES` buffered on the holder's socket a chunk is dropped, with a
warning at most once a second: the log shares that socket with the video. The watch (`app:logs:watch`) is started
for a person and for an MCP holder, whose failed flow results quote the output around the failure (#1599), and
never for a flow-runner holder, so a CI session streams nothing.

### Flow Capture's record (`capture/`, #1125)

The relay keeps, in memory, every input a person's dashboard sent to the agent — the parse product, stamped with the
relay's clock — so the dashboard can later turn a stretch of it into a flow; its shape is `@tapflowio/protocol/capture`.
It holds **what was typed** (`input:key`, `input:type`, a pasted `clipboard:write`), which the relay otherwise never
keeps: watchers get a character count. Most of what follows exists because of that.

**Beside the inputs, a picture of the screen each step began on** (1b-3b), sent by the person's dashboard over REST after
the input, keyed by the step's first `requestId` (flow-runner's `thumbnailKey`): see the third exception under HOW NOT.
A picture is never ahead of its input (409 until the input is recorded and the reads it waits on are back; the dashboard
asks again every 500 ms for 6 s, as long as one read can be out; a read queued behind another may outlast that and leave
the step without a picture), never replaced,
and goes with the input when a trim cuts it — unless the dialog's snapshot still shows that step. The snapshot lists the
ids it has pictures of; each is read with `GET …/capture/snapshot/thumbnails/:requestId`, `private, no-store`.

- **Recorded after the send, never before.** One `captures.recordInput` call follows each `agentSocket.send` in the
  input, app-command, clipboard and network paths, so a refused input is not recorded. A network switch is settled by the
  position the agent then reports, never by `available`, and that position is kept beside it (`recordNetwork`, #1552),
  through a pause too. A `network:error` records no ack, since the switch may have half landed. `CaptureStore` never throws into that path. The agent's ack is recorded too (`recordAck`), so a refused or failed input reads differently from one that
  landed — except an error that may have landed (`unconfirmed`, or a reason this relay does not know: `mayHaveLanded`),
  which records none, so the step replays rather than being skipped as refused, and so is each chrome change (a turn or fold: points on either side are in different frames) — its geometry
  only: the bezel and button images are emptied (`withoutImages`), keeping `framePng` as a key since it marks iOS chrome.
- **Who is recorded**: a holder that declared `clientKind: 'dashboard'`, whose user is a real user id (not `anon` or
  `unidentified:*` — nobody could read that back with a cookie), and whose own setting is on (`users.flow_capture`,
  migration 023). The setting is read from `FlowCapturePreference`, a memory map the preferences route writes through,
  so the input path never reads the database and turning it back on takes effect at the next input, not the next join.
- **When a capture ends** (`seal`, which for a Manual capture means discarded): any join that is not the same user in a
  dashboard — the person's own `flow run` or MCP client borrowing the device included, since the record would otherwise
  have a hole in it; a `device:shutdown` forwarded to the agent (the dashboard sends one on Back and on unmount, and
  `settleShutdown` then cancels the countdown, so hanging the seal on the countdown alone left it alive for days); a
  cold `device:ready`; `idleShutdown`; a member removed under Settings → Team; `removeSession` — **not** `forgetSessionState`, which `session:leave` also runs, so
  a borrowing MCP client leaving would take the person's record with it. A reload or a dropped socket keeps it.
- **Read back with the browser cookie only** (`api/captures.ts`, `requireAuth`). `requireViewAuth` would take the
  person's own `view` PAT, which is what their MCP server and CI hold, and hand typed passwords to a model. Anyone but the
  owner gets `404`, so the routes do not say whose sessions are being recorded.
- **The replay pause is a lease, not a flag on a socket**: `PUT …/capture/pause` stops recording for 30 s and is renewed
  by calling it again. A Wi-Fi blink in the middle of the dialog's replay keeps it; a tab that dies lets it run out. The
  dialog reads a snapshot (`POST …/capture/snapshot`), a copy, so recording can go on beside it.
- **Bounded per capture and across the relay.** Over budget, moves are thinned first (a drag keeps its start and its
  first and last moves — the dashboard's end carries no point, so the last move is where the finger lifted, and the
  first move's time tells a swipe from a drag after a hold), then whole gestures are
  cut off the head — never `app:launch`, `app:clear-state` or `app:install`, which anchor where a flow
  starts, and never the last chrome before the cut, which says which frame the points after it are in (a capture also
  starts with the chrome the relay holds). Trimmed to three quarters, so the next input does not trim again. Sizes are
  JSON characters, an estimate; a dialog's snapshot shares entries and is not counted, so a capture can hold up to twice
  its budget while one is open.
- **The field typed into is read around each run of typing** (#1135), because the keys alone cannot say what the
  device's IME made of them. At a run's first `input:key`/`input:type`, or its first tap on the soft keyboard, the
  relay asks the session's agent for the focused field (`ui:field:request`), and again `FIELD_IDLE_MS` (250 ms) after
  the run's last key — any key extends the run, any other input ends it. **No input waits for a read**: an input is
  sent as before (only a step's picture waits, `putThumbnail`), and `requestedAt` and `at` on the recorded entry let the reader drop a read that raced one. Only an
  agent naming `field-value` is asked (both platforms do), only for a recorded holder, and the answer is kept only if
  the person is still recorded when it comes. A snapshot first reads a field still being typed in and waits up to
  `SNAPSHOT_READ_WAIT_MS` for reads in flight (`settleReads`).
  `ui:field:response` is consumed here and **never forwarded**: it is the field's whole contents — what the person
  typed, and any text the app or AutoFill put there — which only the capture keeps, and a flow's `assertField` reads
  through `GET /api/v1/sessions/:sessionId/field` (#1486): answered only to the session's holder, and only if the client that asked still holds it when the agent answers (its value can be what
  the screen does not show, a hidden field behind a PIN's boxes), with the identifier, placeholder, `secure` and value
  alone, never logged, and `unsupported` for an agent without `field-value`. A person's session is answered to their
  browser's cookie only, as the capture's reads are, never to their `view` PAT. A tool on the relay's own Mac holds its
  session as `anon` (the loopback handshake reads no PAT), so an `anon` session is answered to a local request that
  is not a browser: no cookie, no Origin, no `Sec-Fetch-Site` (a browser sends no Origin on a same-origin GET). `ui:field:response` is accepted only from the
  session's own agent socket, and a secure field's `value` is dropped here whatever the agent sent. **Neither read,
  nor watching the person, is gated by the Mac's memory.** No agent that names `field-value` or `keyboard-state` starts
  anything on the Mac to answer: iOS reads from inside the app (ios-agent AGENTS.md, "App observer"), Android through a
  server on the device. A gate was drawn for an iOS read through the XCUITest runner (110–360 MB), which never shipped,
  and it left every typed step unread and every touch unobserved on a busy Mac. The boot carries `observed` (the person
  is recorded, or an MCP holder armed it — below; no other check), which the iOS agent turns touch observation and app
  accessibility on by.
- **An MCP client observes its own touches without a capture here** (L6a, `capture:observe`). MCP Flow Capture keeps its
  record in the MCP server, so `CaptureStore`'s rules are untouched: an `mcp` holder arms observation, the relay forwards
  that to an agent naming `capture-observe` (a device picked up running gets no boot), counts it in `observed` on that
  holder's own boots, sends it again when the agent re-registers, and sends `off` when the holder leaves, its socket
  closes, or the session is joined by anyone but that MCP holder (the same person back as a dashboard included), since
  app accessibility stays on the device. An AI holder's `input:touch:end` is forwarded marked `machine` (`RelayedTouchEnd`), added after the parse so no browser can set it: an Android agent observing touches holds such a tap's up until its down was read. It remembers the `requestId`s of the touches that holder sent
  (`Session.observe`, the newest 64) and passes each one's `capture:touched`/`capture:landed` back to it as
  `capture:observation`, and nothing else: a touch another holder sent, or one sent before arming, is passed to nobody.
  An arming ends with its holder's socket: a client that reconnects and joins again must arm again, and until it does
  nothing is passed back. A boot sets observation by the `observed` it was sent, so an MCP holder's word while it runs (an
  `off` from a holder that left or never armed, an `on` sent after it) is put right once at that boot's own `device:ready`
  (`bootArmed`: the boot's `requestId`, what it was sent, and the last `capture:observe` sent since; set where the boot
  goes to the agent, so an earlier boot's late ready or a refused boot cannot stand in for it). A person's boot that waited at the gate and goes out under an MCP holder carries that holder's arming. A person's observation is
  left as their boot decided: judging it at the ready by whether they record would turn it off under a Verify's pause,
  with nothing to turn it back on. A client checks the relay's
  `capture-observe` feature as well as the agent's capability: an older relay drops the request unanswered while still
  passing the capability through. None of it is kept. An observation carries no typed value (an input is named by its identifier only), so this does
  not reopen what the cookie-only capture routes keep from a PAT.
- **Another person taking a device resets its keyboard language** (#1134). A device keeps the language a tester
  switched to, so the next person's keys would type in it. `SessionManager` keeps `lastPersonUser` — a signed-in
  person, never an AI client, `anon` or `unidentified:*`, so coming back from one's own MCP or flow run is not someone
  new — and `join` reports `personChanged`; the relay then owes the session a `device:keyboard-reset` and sends it ahead of
  that person's next `device:boot` to an agent naming `keyboard-reset` — at the join, an agent away for the moment
  would never hear it, and the next join would be the same person. A relay restart forgets the last person, which counts as no change. Same person re-joining (a
  reload, a dropped Wi-Fi) resets nothing.
- **Never on disk and never in a log line.** Not in the database, not in `logger`; a capture lives as long as the device
  stays the person's.

### Flow run records (`/api/v1/runs`)

What `tapflow flow run` did, for the dashboard's runs page (A3). The CLI writes with its `builds:write` token; anyone who may view reads.

- **Only the run's creator writes to it**: the same user, and the same PAT when it was created with one, plus `assertCanWrite`. A run id in a CI log must not let another job rewrite its result.
- **A run is live while its runner's socket is open.** The flow runner does not reconnect, so the close handler ends its running runs (`holder-lost`). The client id is matched in two key forms, `<userId>:<client>` and `anon:<client>`, because the handshake does not read a PAT on loopback and a runner on the relay's own Mac holds its sessions anonymously. A relay restart closes sockets without that handler; reads and the daily purge close what is left after a minute of quiet. No timer exists for it.
- **The watch link opens the session the runner holds now**, never a stored one: session ids outlive runs, so a stored id would open whoever took the device next.
- A run with a build expires with the build; a run with none expires after 7 days.
- **Why a flow has no screenshot is written where the relay refuses one** (`screenshot_note`, migration 024): `too-large`
  (413), `not-image` (415), `storage-full` (507), so the page says it whatever the runner's version; `not-taken` comes
  from the report's `screenshotMissed`. Only while no screenshot is stored, never by the report's upsert (a retried
  report would clear a refusal), and cleared by a stored one. A note call of the runner's own was not used: an older
  relay answers an unknown `/api/` POST with `index.html` and 200.
- **A flow the runner did not replay is a `skipped` row with a `skip_reason`** (`app-mismatch`, `tag-filter`; migration 017), its reason in words in `failure_message`. The table's CHECK ties the two together — a reason only with a skip, and a skip only with one — and a skipped flow takes no screenshot. The list counts it as `flowsSkipped`.

### Flow run videos (`/api/v1/runs/:id/flows/:idx/video`)

A flow's whole recording, as evidence that it passed as much as of how it failed (A4). The runner opens it, sends
chunks of the stream it already receives, and ends it; the dashboard reads the chunk index and fetches byte ranges.
Files live in `run-videos/` beside `uploads/`.

- **`passed` with `retries_json` is a flaky flow** (#1212): its steps, message, screenshot and video are the failed attempt's, so every rule that lets a passed flow's evidence go first (`makeRoom`, `purgeRunVideos`) must ask for `retries_json IS NULL` too. The report's answer says `flaky: true`, which is how the CLI knows this relay keeps it.
- **A video is its own row, not a column of the flow's.** Chunks arrive while the flow runs, before any flow row
  exists, and a runner killed mid-flow never reports one.
- **Chunks are numbered and written at the committed length** (`r+` at `bytes`, never append). A retried chunk is a
  duplicate, a skipped number is a gap the index reports, and a write torn by a crash is overwritten by the next.
  Writes to one video are serialised; `r+` also means a file deleted underneath answers 410 instead of being recreated.
  Seq numbers stop at `MAX_SEQ`: the index lists every missing number up to the last, synchronously.
- **The cap is enforced on the append path, in one synchronous transaction**: settle orphaned runs, make room,
  reserve. Usage counts in-flight reservations, so two videos cannot both pass the check, and a chunk is refused if
  it would bring the disk below `max(1 GB, 10%)` free, whatever the cap says. Only video appends are held to that
  floor; builds, recordings and the database are not. Reservations count against it too, because bytes not yet
  written do not show in free space. No write survives a restart, so `start()` zeroes every reservation.
  Room is made by evicting ended videos of finished runs, passed flows first, oldest first. A running run's video is
  never evicted; when nothing more can go, the writer's own video ends `storage-full` (507). An evicted row stays,
  so the page says "no longer kept" rather than "never recorded".
- **"Ended" is derived here, not only from the end call**, which is lost with the runner: an explicit end, or the
  run finished and `VIDEO_GRACE_SECONDS` passed (`truncated`), or the relay closed the run as `holder-lost`
  (`runner-lost`). The grace exists because the last flow's tail is sent after `finish`; `ownRun` takes it as a
  parameter so only the video routes accept writes to a finished run.
- **Reads never pass the committed length**, and are `no-store` until the video has ended — a cached range of a
  growing file would be stale. Ended videos get `private` plus an ETag of their length.
- The daily purge removes passed flows' videos past `video_pass_retention_days`, sweeps files no live row names,
  and marks rows whose file is missing as evicted so usage stops counting them. A failure's video is kept as long as its run, unless the cap needs the room.

## Environment Variables

전체 목록 및 설명: [`docs/reference/configuration.md`](../../docs/reference/configuration.md)

설치 디렉토리: `lib/dataDir.ts`의 `resolveInstallDir()`이 `TAPFLOW_HOME` → 현재 폴더가 이미 설치 → `~/.tapflow` 순으로 정한다. 설정 파일 안의 상대 경로(`local.dataDir`, `tls.certPath`)는 **그 파일이 있는 폴더 기준**이고, `TAPFLOW_DATA_DIR`만 셸 기준이다. 데이터는 설치 디렉토리 안에서 `.tapflow/data` → `.tapflow-data` → `data`(새 기본값) 순으로 찾는다. `jwt-secret` 하나만 든 데이터 폴더는 설치로 치지 않는다 — 예전 CLI가 실행한 자리마다 남긴 흔적이고, 릴레이는 부팅 때 항상 `tapflow.db`를 만든다. 릴레이는 데이터 폴더를 **새로 만들 때만** `*` 한 줄짜리 `.gitignore`를 함께 둔다(`ensureDataDir`). 레포 안에 생긴 데이터 폴더의 DB와 `jwt-secret`이 커밋되지 않게 하려는 것이다. #1415에서 둘 다 커밋됐다. 이미 있는 폴더에는 쓰지 않는다. 일부러 추적하는 폴더라면 이후 추가되는 파일이 조용히 빠지기 때문이다. 설치 판정에서 이 `.gitignore`는 데이터로 치지 않는다.

JWT 시크릿은 `getJwtSecret()`으로 **처음 쓸 때** 만든다. `RelayServer.start()`가 부팅 때 한 번 호출하므로 로그와 실패 시점은 전과 같고, 릴레이를 띄우지 않는 CLI 명령은 아무 데도 시크릿을 남기지 않는다. `JWT_SECRET` 길이 검증만 import 시점에 그대로 둔다(파일을 만들지 않으므로 부작용이 없다).

비밀 기본 경로: `config.ts`의 `load()`가 dataDir 확정 직후 `<dataDir>/.env`를 로드한 뒤 나머지 `process.env`를 읽는다 → `JWT_SECRET`·`SMTP_*`·DNS/ACME 토큰 등 **모든 비밀이 `.env`를 기본 경로로** 쓴다. 우선순위는 **셸 env > `.env` > config.json**(`process.loadEnvFile`이 기존 값을 안 덮음). 예외는 `TAPFLOW_DATA_DIR` 하나 — `.env` 경로를 결정하는 값이라 `.env`에서 못 읽고 config.json/셸로만 받는다.

로컬 테스트 시 자주 쓰는 값:
- `TAPFLOW_BUILD_TTL_DAYS=0.001` — 빌드 자동 삭제를 즉시 확인할 때
- `TAPFLOW_WS_BACKPRESSURE_BYTES` — 브라우저 소켓 backpressure 임계값 (기본 1 MB)

## HOW NOT

- Do not store or analyze screen data in the relay. **Two exceptions uploaded by a flow runner to its own run** — bound to the run's creator, and deleted with the run:
  - the screenshot (`api/runs.ts`) — at most one image per flow (the screen it failed on, or a passed flow's last screen), PNG or JPEG by its bytes, at most 5 MB, served back as its own type with `nosniff`;
  - the video (`api/runVideos.ts`) — capped per flow, kept by the retention policy and the disk cap below. The relay reads only the open call's JSON, never the frames.

  **And one uploaded by a person's own dashboard to their own capture** (1b-3b): the screen each recorded step began on
  (`api/captures.ts`, `CaptureStore.putThumbnail`) — a JPEG of at most 16 KB (160 px wide, about 5 KB), only for an input
  that capture already holds and only once, in memory under a cap of its own (1.5 MB a capture, counted in the relay's
  total), cookie-only and owner-only (404 to anyone else), gone with the capture's seal, its trim and the person turning
  capturing off, never on disk, in a log or forwarded. **A touch only when the keyboard reads place it off the soft
  keyboard**, the last read asked for before its end that could say and the first one asked for after: that screen shows what was just typed, a password's last
  character included, which is the value #1140 keeps out of the record. No read to say (an agent without `keyboard-state`) is
  no picture, not a guess. A touch the agent says went down on the home screen (`capture:landed` `home`, #1214) is off
  the keyboard before any read is asked: the home screen has none of its own (Spotlight's is another process, `other`; a
  SpringBoard field sits in an alert, `alert`), and both those stay with the reads. Without a landing, two exceptions,
  both decided for a person who turned capturing on (it is off until they
  do) and whose pictures stay in memory, theirs alone: a touch iOS made with the app under test off the screen (the last
  read `shown: null, onHome: true` — the home screen or another app, which the runner cannot read a keyboard on) is kept,
  as a QA Session's recording and screenshots keep that screen unmasked, when the read after it has the keyboard down or the
  app still off the screen (the last read can predate the app coming up, the touch already on a field it focused, and
  iOS answers a bare `shown: null` for an app inactive with its keyboard up); and a touch only unsaying reads came before (an
  app still starting) is off the keyboard when the read after it has the keyboard down, since a key leaves it up. Why a
  picture was refused (`keyboard`, `typed`) goes to the dialog in the snapshot (`thumbnailRefusals`). A key inside a typed run keeps
  none either: its screen shows the run so far. Nor does an input begun within 2 s of a typed character unless every
  field read of that run says the field is not secure: a password field can still show the last character (1.5 s on
  Android).

  A stream the relay is forwarding on its own is still never stored.
- Do not allow session routing without authentication.
- Do not introduce designs that require more than a t3.small instance (cost principle).
- Do not modify files in `public/` directly — they are dashboard build output.
- Do not parse or deserialize binary frames as JSON — if `isBinary === true`, forward immediately.
- Do not start a `RelayServer` in a test without `listenHost: '127.0.0.1'`, or dial it as `localhost`: dial
  `127.0.0.1`. On macOS another local process can bind 127.0.0.1 on a port the relay holds dual-stack, and one bound
  to `::` takes the `::1` that `localhost` tries first. Either takes the test's connections, which showed up as stray
  404s and `not found` bodies in rolesMatrix and teamAccounts on a Mac running other local servers. Only the relay and
  the test both on 127.0.0.1 makes the other bind fail (`relayListenHost.test.ts`).
  Both halves are checked: `vitest.relayLoopback.ts` (root, a setup file every package gets through
  `vitest.shared.ts`) refuses a relay started in a test worker that would bind anything else, at the bind itself
  (a relay a test spawns as a child process, as cli's `smoke.test.ts` does, is out of its reach), and
  `scripts/__tests__/testRelayDialsLoopback.test.mjs` refuses a `localhost` dial written at a call site. The
  second is spelling only. Not caught on CI otherwise: a runner has no other server on the port, so it stays green.

---

## Compound

### Binary Frame Forwarding with Backpressure

**When**: relaying WebSocket binary messages from the Agent to the Browser

**How**: the binary branch of the `ws.on('message')` handler in `RelayServer.ts` — a per-session `createKeyframeAwareSender` (`@tapflowio/agent-core` `utils/stream.ts`) handles backpressure. Core call: `dropper.send(browserSocket, frame, threshold, isKeyframe, onDrop, requestIdr)`. `isKeyframe` comes from `readEnvelopeFlags(frame)` (JPEG, or H.264 IDR).

**Why** (not obvious from the code):
- Omitting `{ binary: true }` makes `ws` send the Buffer as UTF-8 text → `e.data` becomes a string in the browser. The relay must be content-agnostic, with zero parsing cost.
- **drop-to-keyframe**: a dropped H.264 P-frame tears the stream until the next IDR, so once it drops under backpressure it keeps dropping until a keyframe can be sent — the decoder never receives a P referencing a dropped frame. JPEG / no-envelope frames pass `isKeyframe=true`, reproducing drop-to-latest exactly.
- On a drop with no sendable keyframe, `requestIdr` sends a throttled `stream:request-idr` for an on-demand IDR (unsupported agents ignore it) → fast resync instead of waiting for the periodic IDR.
- Threshold default 1 MB (`TAPFLOW_WS_BACKPRESSURE_BYTES`). Per-session dropper / drop-warn (one warn/sec) / IDR-requester must be cleared on `session:end`.
