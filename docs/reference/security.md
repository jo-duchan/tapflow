---
title: Security & Privacy
description: "Where tapflow stores your builds, streams and records, which features send data off the relay host, which connections are encrypted, how tokens and roles limit access, how long data is kept, and how to report a vulnerability."
---

# Security & Privacy

tapflow is self-hosted: the relay keeps builds, recordings, comments and run records on a machine you run, and tapflow runs no cloud service of its own. To check tapflow against your security policy, you need to know which features send data off that machine, which connections are encrypted, what tokens and roles allow, and how long each kind of data is kept.

## Where your data goes {#data-never-leaves-your-network}

The relay keeps what it stores in its data directory on the relay host, the machine the relay runs on: any machine that runs Node.js, such as a Mac or a Linux server, or a Docker container. tapflow sends no telemetry and has no account or service outside your network.

| Data | Where it is |
|---|---|
| Builds (`.app.zip`, `.tar.gz`, `.apk`) | The relay host. The Mac that runs the devices downloads a build from the relay to install it. |
| Device stream | Not stored. Video goes from the agent through the relay to the browser, and touches go the other way. |
| Session recordings, comments and their images, flow run records | The relay host |
| Accounts, team settings, tokens | The SQLite database in the relay's [data directory](/reference/configuration#data-directory) |
| Logs | The relay host and each Mac that runs the devices. The relay keeps its last 500 lines about connections and agents in memory. Everything it prints is kept wherever your service manager or Docker stores output. |

Data also leaves the relay host whenever a signed-in teammate's browser loads it, for example when someone downloads a session recording. The features below send data elsewhere, and each one does so only after you configure it.

| Feature | What leaves, and where to |
|---|---|
| [Webhooks](/operate/webhooks) | A build-status event (build ID, platform, app version, review status) to each URL you register, including public services such as Slack |
| [SMTP](/reference/configuration#smtp) | Invitation and password reset emails, through your mail server |
| [HTTPS with `byo-api-token`](/reference/configuration#auto-issue-with-your-own-dns-account-byo-api-token) | Certificate requests to Let's Encrypt and record updates to your DNS provider. By default it also publishes the relay's LAN IP address as a public DNS record. |
| [VPS + rathole](/operate/external-access#vps-rathole) | All traffic between browsers and the relay passes through your VPS. |

## Network paths {#lan-first-architecture}

Two kinds of connection reach the relay. Neither is encrypted unless you set up TLS (Transport Layer Security): on the relay itself with its [`tls` setting](/reference/configuration#https-secure-context), or, for browsers, on a proxy or tunnel in front of it.

```text
browser ──▶ relay ◀── agent (on the Mac that runs the devices)
              │
              └── SQLite database, builds, recordings
```

- **Browser to relay.** Sign-in cookies and the device stream cross this connection. Turn on TLS on any network you do not fully trust, including a shared office LAN. A proxy or tunnel set up as in [External access](/operate/external-access) can encrypt the browser's side instead. Whether the rest of the way to the relay is encrypted depends on the setup.
- **Agent to relay.** An agent connects with `ws://`, which is unencrypted, unless the relay serves TLS. An agent on another host signs in with an Agent-type token (scope `agent`) and can connect from any network that reaches the relay, not only your LAN.

With [VPS + rathole](/operate/external-access#vps-rathole), Caddy decrypts browser traffic on the VPS, and in the setup tapflow creates, rathole carries it to the relay host unencrypted. Anyone who can see the traffic between the VPS and the relay host can read it, sign-ins included. If that must not happen, use Tailscale, which encrypts traffic over the tailnet from the teammate's computer to the relay host.

A client that connects over loopback, from the relay host itself, can use the device WebSocket without signing in. A browser is not such a client: a web page open on the relay host could come from any site, so the dashboard signs in on loopback as well, and the relay refuses a socket from a page on another site. Two HTTP endpoints work only over loopback, without sign-in: first-account setup (`POST /api/v1/auth/init`) and the relay logs (`GET /api/v1/logs`). They also need the request addressed to `localhost`, `127.0.0.1` or `::1`, and refuse a request from a page on another site. From another host they are refused even after sign-in. Every other HTTP endpoint requires sign-in over loopback too, except the few that need none anywhere (see [Authentication](#pat-based-authentication)).

::: warning A proxy on the relay host
A reverse proxy or tunnel client on the relay host also connects over loopback. Pointed at the relay port, it makes every client it forwards count as local, so a tool or script it forwards can use devices without signing in. A browser still has to sign in. Point it at the tunnel port, a separate port where every connection counts as remote, as [Proxies and tunnels on the relay host](/reference/configuration#proxies-and-tunnels) describes. A proxy that stays on the relay port must be listed in `TAPFLOW_TRUSTED_PROXIES` and send `X-Forwarded-For`. List only proxies you run: the relay believes `X-Forwarded-For` from any address in that list.
:::

## Authentication {#pat-based-authentication}

People sign in to the dashboard with an email and password, and scripts use a personal access token (PAT). The relay stores neither in plain text: passwords are salted and hashed with PBKDF2 (SHA-512, 100,000 iterations), and PATs as SHA-256 hashes.

A PAT belongs to one member and acts with that member's current role, within its scopes:

| Scope | Allows |
|---|---|
| `view` | Reading apps, uploaded files, session screenshots and UI trees, and flow run records, and setting favourite devices. Also needed to open a device session over WebSocket from another host. |
| `builds:write` | Listing and uploading builds, posting comments, managing webhooks, and writing flow run records |
| `agent` | Connecting an agent on another host. Only an Admin can create one, and it works only while that member is still an Admin. |

The dashboard creates two types of token: API-type (`view, builds:write`) and Agent-type (`agent`). Removing a member revokes their tokens, and so does a password reset once the member sets a new password with the link. Changing your own password keeps your tokens. Which credential each endpoint accepts, and the endpoints that need no sign-in anywhere (sign-in status, login, invitation and password reset links), are in the [REST API reference](/reference/api#authentication).

## Who can do what {#access-control-boundaries}

Roles decide what a member can change. The relay reads the role from the database on every request, so a role change applies at once, to cookies and tokens alike.

- **Admin** manages the team, settings and Agent-type tokens, plus everything below.
- **Developer** and **QA** upload builds, change review status, manage apps and webhooks, and record flow runs.
- **Viewer** cannot do any of those, but can test builds on devices, post and delete their own comments, upload session recordings, set favourite devices, and create API-type tokens through the [REST API](/reference/api#post-api-v1-tokens). A token owned by a Viewer cannot upload builds, record flow runs or manage webhooks, whatever its scope.

The full list per role is in [Team, roles & tokens](/operate/team-and-roles#roles).

Changes to access also reach open device sessions. Removing a member closes the connections opened with their sign-in or their tokens. Revoking a token closes the connections opened with that token. Demoting an Admin closes the agent connections that use the Agent-type tokens they created. All of these happen at once. A connection whose token or sign-in expires closes within 30 seconds. A connection over loopback is checked the same way when it signed in, as the dashboard does; a tool there carries no credential and is not checked.

Webhook destinations may be private LAN addresses by design, so anyone who can manage webhooks can make the relay send a fixed build-status event to a host on your LAN. The response is not shown to them. Give the Developer and QA roles with that in mind.

One relay serves one team. Run a separate relay for each team whose builds and streams must stay apart.

## What is stored, and for how long {#retention}

The relay deletes some data on a schedule and keeps the rest until someone deletes it. Scheduled deletions run once a day, so data can stay up to a day past the times below.

| Data | Kept until |
|---|---|
| Builds | Someone deletes the app, or schedules the build's deletion, which takes effect 7 days later by default (`TAPFLOW_BUILD_TTL_DAYS`). Deleting a build also deletes its recordings, comments and flow run records. |
| Comments | The comment or its build is deleted, and its attached image file is removed from disk with it, so its `/uploads/` URL stops answering ([#1370](https://github.com/jo-duchan/tapflow/issues/1370)). |
| Session recordings | 72 hours after upload. Every signed-in member can download one until then. A download attempt after expiry deletes the file at once. |
| Flow run records without a build | 7 days after the run started. A run's screenshots go with its record. |
| Flow run videos | A passed flow's video: 3 days by default. A failed flow's video: until its run is deleted. When videos reach the storage cap or the disk runs low, the relay deletes passed flows' videos first, oldest first, then the others. Admins set the period and the cap in **Settings**. |
| Flow Capture steps | The device shuts down or restarts, someone else uses it, the person turns capture off or leaves the team, or the relay restarts ([Limits](/testing/flow-capture#limits)). Steps are held in the relay's memory, never on disk. |

::: warning Typed text in Flow Capture
Captured steps include the text that was typed, secure text fields included, in the relay's memory. Only the person who captured them can read them, from their own signed-in browser, not with a token. In an exported flow, text is written as typed only when it went into a field confirmed as a regular (non-secure) text field. Any other typed text becomes a [secret](/testing/flow-capture#secrets), whose value is not in the file. A regular field can still hold personal data or a code, so read an exported flow before you share it.
:::

tapflow does not encrypt its database or files itself, and has no backup command. To encrypt them at rest, turn on the relay host's disk encryption, such as FileVault on a Mac. Protecting the relay host is up to you: keep its OS up to date, limit who can reach the relay port with a firewall or VPN, limit who can read the data directory, keep `JWT_SECRET` and the rest of the relay's environment private, and back the directory up with your own tools.

## Reporting a vulnerability

If you find a security issue in tapflow's code, report it privately rather than opening a public issue. See [SECURITY.md](https://github.com/jo-duchan/tapflow/blob/main/SECURITY.md) for the disclosure process.

## Related {#related}

- [Team, roles & tokens](/operate/team-and-roles): roles and personal access tokens in practice
- [External access](/operate/external-access): exposing the relay beyond the LAN
- [REST API](/reference/api): which endpoints accept which credentials
