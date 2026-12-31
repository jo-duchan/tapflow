---
title: Configuration
description: "The tapflow.config.json keys and the environment variables the relay, the commands and the agent read: relay, tunnel, TLS, data directory, SMTP, webhooks, launch defaults, streaming and Lean mode."
---

# Configuration

Every key of `tapflow.config.json` and every environment variable tapflow reads, with defaults. Setting up a first install step by step is in [Configure tapflow](/operate/configure).

Every `tapflow` command reads `tapflow.config.json` from this machine's install directory: `~/.tapflow` unless `TAPFLOW_HOME` or an install in the current directory says otherwise ([Which install a command uses](/operate/configure#which-install-a-command-uses)). `tapflow init` creates it. A command reads the file once when it starts, so after changing a key, restart what reads it: the relay for most keys, the agent for `agent.lean`. The Docker image has no `tapflow.config.json`, so set its options with environment variables.

Paths inside the file are relative to the file itself: `"dataDir": "data"` in `~/.tapflow/tapflow.config.json` means `~/.tapflow/data`, wherever you run the command from.

## Example

```json
{
  "local": {
    "port": 4000,
    "dataDir": "data"
  },
  "relay": {
    "url": "wss://your-relay-url"
  },
  "smtp": {
    "host": "smtp.example.com",
    "port": 587,
    "secure": false,
    "user": "relay@example.com"
  },
  "webhooks": [
    { "url": "https://ci.internal/hooks/tapflow", "secretEnv": "TAPFLOW_WEBHOOK_SECRET_CI" }
  ]
}
```

| Key | Default | Description |
|-----|---------|-------------|
| `local.port` | `4000` | Port the relay listens on. |
| `local.dataDir` | depends on the install, see [Data directory](#data-directory) | Database and uploads directory, relative to this file. |
| `local.tunnelPort` | `4001` (`4002` when the relay uses `4001`) when a command starts a tunnel, otherwise off | Loopback-only port for tunnels and proxies on the relay's machine. See `TAPFLOW_TUNNEL_PORT`. |
| `relay.url` | empty | The relay's address. The relay uses it as its public address in emailed links, and some commands use it as their default ([which ones](/reference/cli#relay-address)). The relay accepts `http(s)://` or `ws(s)://`; `tapflow agent start` stops unless it is `ws://` or `wss://`. |
| `tunnel` | none | The tunnel `tapflow start` and `tapflow relay start` bring up. See [Tunnel](#tunnel). |
| `tls` | none | HTTPS on the LAN. See [HTTPS](#https-secure-context). |
| `smtp.host`, `smtp.port`, `smtp.secure`, `smtp.user`, `smtp.pass` | empty, `587`, `false`, empty, empty | The mail server for invitation and password reset emails. Keep the password in `SMTP_PASS` in the data directory's `.env` rather than here. See [SMTP](#smtp). |
| `smtp.from` | `tapflow <smtp.user>`, or `tapflow <noreply@tapflow.local>` without `smtp.user` | Sender address. |
| `webhooks` | none | Endpoints notified when a build's review status changes to `Done` or `Rejected`. See [Webhooks](#webhooks). |
| `launch` | none | Launch arguments every launch of an app gets. See [Launch defaults](#launch-defaults). |
| `agent.lean` | `false` | Lean mode for the devices this machine's agent boots. Read by the agent, not the relay. See [Lean mode](#lean-mode-agent). |

## Environment variable overrides

An environment variable takes precedence over the config file. Every `tapflow` command, relay and agent included, also reads the data directory's `.env` (`~/.tapflow/data/.env` on a default install) as it starts; the MCP server does not. The order is **command-line option > shell > `.env` > config file**. A variable set to an empty value in the shell still counts as set, so the `.env` value is not used; what the empty value then means depends on the variable (see each row). How the file is created and protected is in [Keep secrets in the data directory's .env](/operate/configure#secrets-env).

Three variables cannot come from `.env`. Set them in the shell or the service's environment:

- `TAPFLOW_HOME` and `TAPFLOW_DATA_DIR`, because they decide where `.env` is.
- `IDLE_TIMEOUT_MS`, which the relay reads before it loads `.env`.

### Relay {#relay-variables}

Byte sizes in these tables are binary: 1 MB is 1,048,576 bytes, and 1 GB is 1,024 MB.

| Variable | Config key | Default | Description |
|----------|------------|---------|-------------|
| `TAPFLOW_PORT` | `local.port` | `4000` | Server port |
| `TAPFLOW_TUNNEL_PORT` | `local.tunnelPort` | `4001` (`4002` when the relay uses `4001`) when `tapflow start` or `tapflow relay start` has a `tunnel` to start, otherwise off | Loopback-only port where every connection counts as remote. The Docker image opens it only when this variable names a port. A value equal to the relay port stops the relay. When to use it is in [Proxies and tunnels on the relay host](#proxies-and-tunnels). |
| `JWT_SECRET` | — | generated on first start | Secret key that signs login sessions. When unset, the relay generates one and keeps it in the data directory (`jwt-secret`). A value you set must be at least 32 characters; a shorter one, an empty `JWT_SECRET=` line included, stops every `tapflow` command. When to set it is in [JWT_SECRET](/operate/configure#jwt-secret). |
| `TAPFLOW_TRUSTED_PROXIES` | — | empty | Comma-separated IPs of trusted reverse proxies (e.g. `127.0.0.1,::1`). Set it when the relay runs behind a same-host reverse proxy, so it reads the real client IP from `X-Forwarded-For` instead of the proxy's address. Empty turns forwarded-header parsing off. |
| `TAPFLOW_BUILD_TTL_DAYS` | — | `7` | Days a build is kept after its deletion is scheduled, before its files and record are purged. Deletion is scheduled by hand; marking a build **Done** does not delete it. |
| `TAPFLOW_MAX_BUILD_BYTES` | — | `524288000` (500 MB) | Maximum build upload size (bytes). |
| `TAPFLOW_MAX_UNPACKED_BYTES` | — | 4× the upload limit | Maximum unpacked size of an iOS build (bytes). A `.tar.gz` is measured as it unpacks; an `.app.zip` is judged by the sizes its entries declare. |
| `TAPFLOW_MAX_COMMENT_BYTES` | — | `5242880` (5 MB) | Maximum size of a comment's image attachment (bytes). |
| `TAPFLOW_MAX_RECORDING_BYTES` | — | `2147483648` (2 GB) | Maximum size of a session recording file (bytes). A recording whose file is larger is not kept. The dashboard records a session into one file, roughly 1 GB an hour. |
| `TAPFLOW_MIN_FREE_DISK_BYTES` | — | `1073741824` (1 GB) | Minimum free space an upload must leave on the disk (bytes). A build, recording, comment attachment, profile or team image, or flow run screenshot that would take the disk below this is refused with `507`, and what was written is removed. By default the database is on the same disk, so uploads that filled it would stop sign-in and writes too. `0` turns the check off. |
| `IDLE_TIMEOUT_MS` | — | `300000` (5 min) | Milliseconds a session waits for its browser to reconnect after the tab closes or the connection drops, before the device shuts down. Leaving the device screen in the dashboard ends the session at once. Set it in the shell or the service's environment, not in `.env`, as plain digits ([The device shut down](/troubleshooting/streaming#session-ends-automatically)). |
| `TAPFLOW_RESOURCE_THRESHOLD_PERCENT` | — | `80` | Limit for both CPU use and memory use on a Mac that runs the devices. Above it, new session joins are refused, with one exception each. **CPU**: joins are let in while a device is booting on that Mac, because booting raises CPU use for a while. **Memory**: a person joining a device tapflow has already brought up is let in, so a tester whose connection drops can get back to their device. AI agents are not. |
| `TAPFLOW_MAX_AUTOMATED_DEVICES` | — | half the Mac's memory in GB, 1 to 8, once an agent on that Mac has reported it | How many devices flow runs and AI agents may keep running on one Mac. An Android emulator counts as two. When a run needs a new one past this, the relay shuts down the longest-running device that automation started and nobody is using; if every one is in use, the run waits. While the Mac's memory is critically short, each run turned away for it also shuts down one such idle device. Devices a person started are never counted or shut down. |
| `TAPFLOW_WS_BACKPRESSURE_BYTES` | — | `1048576` (1 MB) | Buffered bytes past which a socket's video frames are dropped. The relay applies it to each browser socket, and the agent to its own stream socket. |
| `TAPFLOW_AGENT_GRACE_MS` | — | `15000` (15 s) | Milliseconds a session stays alive after its agent's connection drops, waiting for the agent to reconnect. Meanwhile the open tab says it is waiting, and the device is not offered to anyone else. `0` ends the session the moment the agent's socket closes. An empty value uses the default; a non-numeric or negative one uses it and logs a warning at startup. |
| `TAPFLOW_CLOUDFLARE_TOKEN` | — | empty | Cloudflare API token for certificates when `tls.dnsProvider` is `cloudflare`. |
| `TAPFLOW_VERCEL_TOKEN` | — | empty | Vercel API token for certificates when `tls.dnsProvider` is `vercel`. |
| `TAPFLOW_VERCEL_TEAM_ID` | — | empty | Vercel team ID, required when the domain belongs to a team. |
| `TAPFLOW_ACME_EMAIL` | — | empty | Optional contact email for the Let's Encrypt account. |
| `TAPFLOW_ACME_STAGING` | — | empty | `1` issues from the Let's Encrypt staging environment. For testing; browsers do not trust the certificate it produces. |
| `TAPFLOW_ADMIN_EMAIL`, `TAPFLOW_ADMIN_PASSWORD` | — | empty | The first Admin account, created by the Docker image's relay as it starts. See [Create the first Admin account in a Docker container](#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email). |
| `TAPFLOW_TUNNEL_TOKEN` | — | empty | Shared secret that authenticates the rathole tunnel. Without it, a `rathole` tunnel does not start, and the relay warns and runs without one. |
| `TAPFLOW_OIDC_ISSUER` | - | empty | Issuer URL of the OIDC provider, for example `https://accounts.google.com`. Set it with the three variables below to turn on SSO. See [OIDC single sign-on](#oidc-single-sign-on). |
| `TAPFLOW_OIDC_CLIENT_ID` | - | empty | Client ID registered with the provider. |
| `TAPFLOW_OIDC_CLIENT_SECRET` | - | empty | Client secret registered with the provider. Keep it in the data directory's `.env` or the service environment. |
| `TAPFLOW_OIDC_REDIRECT_URI` | - | empty | The exact redirect URI registered with the provider. It must end in `/api/v1/auth/oidc/callback`. |
| `TAPFLOW_OIDC_PROVIDER_NAME` | - | `SSO` | Label on the login button: "Continue with" followed by this name. |
| `TAPFLOW_OIDC_DEFAULT_ROLE` | - | `Viewer` | Role a new SSO account starts with: `Viewer`, `QA` or `Developer`. |
| `TAPFLOW_OIDC_ALLOWED_EMAIL_DOMAINS` | - | empty | Comma-separated email domains allowed to sign in with SSO, for example `example.com,corp.example.com`. Empty allows every domain the provider verifies. |
| `SMTP_HOST` | `smtp.host` | empty | SMTP host |
| `SMTP_PORT` | `smtp.port` | `587` | SMTP port |
| `SMTP_SECURE` | `smtp.secure` | `false` | `true` connects with TLS from the start (usually port 465). With `false`, the connection still switches to TLS with STARTTLS when the server offers it. Any other non-empty value is `false`; an empty value leaves `smtp.secure` in effect. |
| `SMTP_USER` | `smtp.user` | empty | SMTP username |
| `SMTP_PASS` | `smtp.pass` | empty | SMTP password |
| `SMTP_FROM` | `smtp.from` | `tapflow <smtp.user>` (`tapflow <noreply@tapflow.local>` without `smtp.user`) | Sender address |
| `LOG_LEVEL` | — | `info` | `debug`, `info`, `warn` or `error`. Read by the relay and the agents. Some of the relay's own loggers are set up before `.env` is read and keep the shell's level, so set it in the shell or the service to change every message. |

### Proxies and tunnels on the relay host {#proxies-and-tunnels}

::: warning
Point a proxy or tunnel that runs beside the relay at the tunnel port, not the relay port. The relay does not ask connections that reach it over loopback to sign in. A reverse proxy (nginx, Caddy), `cloudflared` or `tailscale serve` connects over loopback when it runs beside the relay: on the same machine for a native install, or in the relay's own network namespace for a container. Pointed at the relay port, it makes **every client it forwards look local**. Point it at the tunnel port instead. `tapflow start` and `tapflow relay start` open it at `127.0.0.1:4001` (`4002` when the relay itself uses `4001`) only when the config has a `tunnel` section; otherwise set `TAPFLOW_TUNNEL_PORT` or `local.tunnelPort` first, and in Docker `TAPFLOW_TUNNEL_PORT`. Every connection there counts as remote, with or without forwarded headers. A proxy on another host is remote already and needs no change, and that includes one reaching a container over Docker's bridge.

To log and rate-limit by the real client address, also set `TAPFLOW_TRUSTED_PROXIES` to the proxy's address (e.g. `127.0.0.1,::1`) and have the proxy forward `X-Forwarded-For`. A proxy that stays on the relay port needs this setting for its clients to count as remote, and the header is required there: a request from a listed address without it counts as coming from that address, so a proxy on the same machine that omits it makes its clients local again. The relay warns when a listed proxy sends `X-Real-IP` or `X-Forwarded-Proto` but no `X-Forwarded-For`. A tunnel that forwards raw TCP, like rathole, adds no header, so only the tunnel port helps there.

For proxied or tunneled deployments, also set a public URL (`tunnel.publicUrl` or `relay.url`). Otherwise the CORS/CSRF allowlist is loopback-only and the dashboard's cross-origin requests can be blocked.
:::

### Commands and the MCP server {#command-variables}

| Variable | Config key | Default | Description |
|----------|------------|---------|-------------|
| `TAPFLOW_HOME` | — | `~/.tapflow` | The install directory: where `tapflow.config.json` and, by default, the data directory live. Every command reads it. A relative value is taken from the current directory; an empty one counts as unset. `start`, `relay start`, `agent start`, `status`, `logs` and `admin init` stop when it names a directory that does not exist; `tapflow init` creates it instead. |
| `TAPFLOW_DATA_DIR` | `local.dataDir` | see [Data directory](#data-directory) | Database and uploads directory, relative to the current directory. |
| `TAPFLOW_RELAY_URL` | `relay.url` | empty | Overrides `relay.url`. The MCP server and `tapflow token` read it directly and use `ws://localhost:4000` when it is unset; `tapflow flow run` and `tapflow build` do not read it. |
| `TAPFLOW_AGENT_TOKEN` | — | empty | Agent-type token (scope `agent`) that `tapflow agent start` uses for a remote relay. `--token` wins over it. See [Connect to a relay on another host](/operate/agents#remote-relay-authentication). |
| `TAPFLOW_TOKEN` | — | empty | Personal access token (PAT) that `tapflow flow run` and the MCP server use for a remote relay. `view` is enough to run flows; recording runs also needs `builds:write`, which an API-type token (`view, builds:write`) has. `tapflow build` uses it too, and needs `builds:write` even for a relay on the same machine. For `flow run` and `build`, `--token` wins over it. When empty, all of them read the [token file](/ai-agents/mcp-server#token-file). For the MCP server, set it in the AI agent's MCP configuration, not in `.env`. |
| `TAPFLOW_TOKEN_FILE` | — | `~/.config/tapflow/credentials.json` | Path of the token file `tapflow flow run`, `tapflow build` and the MCP server read. With `XDG_CONFIG_HOME` set, the default is `tapflow/credentials.json` under it. |

### Agent {#agent-variables}

Set these on the machine that runs the agent (`tapflow agent start` or `tapflow start`). The agent reads the data directory's `.env` too. The streaming variables are under [Streaming tuning](#streaming-tuning-agent).

| Variable | Config key | Default | Description |
|----------|------------|---------|-------------|
| `TAPFLOW_LEAN` | `agent.lean` | `off` | `on` or `off`. Any other value is ignored with a warning, and the config file's value is used. |
| `ANDROID_HOME`, `ANDROID_SDK_ROOT` | — | `~/Library/Android/sdk`, then `~/Android/Sdk`; `%LOCALAPPDATA%\Android\Sdk` on Windows | Where the Android SDK is, checked in this order. `tapflow doctor` and the relay's APK reader use them too. |
| `ADB_PATH` | — | `adb` in the SDK, else on `PATH` | Path of the `adb` to use. |
| `ANDROID_AVD_HOME` | — | `~/.android/avd` | Where the AVDs are. |


## Create the first Admin account in a Docker container (`TAPFLOW_ADMIN_EMAIL`) {#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email}

The Docker image's relay creates the first Admin account from `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD` as it starts. A container leaves no other way: the image has no CLI for `tapflow admin init`, and the `/setup` page answers only requests from the relay host itself, while a browser reaches a container through Docker's bridge. `tapflow start` and `tapflow relay start` do not read these variables.

- **On an install that already has an account**, the relay ignores both, on every start. Your account is never replaced.
- **With no account**, set both or neither. One without the other, or a password shorter than 8 characters, stops the relay with a message naming the problem. So does an account that cannot be created, because a relay with no account could be claimed by anything that reaches it over loopback.
- **With neither set**, the relay starts with no account.

<a id="in-your-compose-file"></a>
<a id="in-the-relay-s-own-env"></a>

How to pass them, in the Compose file or in the relay's own `.env`, is in [Deploy with Docker](/operate/docker#start-the-relay) and [Keep the password in the relay's own .env](/operate/docker#admin-password-env).

## OIDC single sign-on {#oidc-single-sign-on}

An Admin can let the team sign in with an OpenID Connect provider (Google Workspace, Okta, Keycloak, Authentik, and similar) instead of a tapflow password. Password sign-in stays available either way, and an SSO sign-in ends in the same session as a password sign-in.

Create the first Admin account first, with `/setup` or `tapflow admin init`. SSO never creates the first account, so a new install cannot be claimed through the provider before its owner exists.

To turn it on:

1. Register a web application (a confidential client) with your provider. Set its token endpoint authentication method to `client_secret_post`: the relay sends the client ID and client secret in the token request body and does not negotiate another method.
2. Register the redirect URI exactly, for example `https://tapflow.example.com/api/v1/auth/oidc/callback`. Use the address your team opens tapflow at. The relay never guesses this address from a request, so it has to match what the provider has, character for character.
3. Allow the `openid`, `email` and `profile` scopes. The provider must return a verified email address: the `email` claim with `email_verified` set to true, in the ID token or from the userinfo endpoint. A provider that does not assert `email_verified` cannot be used for SSO sign-in.
4. Set the variables, in the data directory's `.env` or the service environment, and restart the relay:

```bash
TAPFLOW_OIDC_ISSUER=https://accounts.google.com
TAPFLOW_OIDC_CLIENT_ID=your-client-id
TAPFLOW_OIDC_CLIENT_SECRET=your-client-secret
TAPFLOW_OIDC_REDIRECT_URI=https://tapflow.example.com/api/v1/auth/oidc/callback
TAPFLOW_OIDC_PROVIDER_NAME=Google
TAPFLOW_OIDC_ALLOWED_EMAIL_DOMAINS=example.com
```

The issuer is the provider's base URL, the one whose `/.well-known/openid-configuration` document the relay reads. Common values: `https://accounts.google.com` for Google, `https://<your-domain>.okta.com` for Okta, and `https://<host>/realms/<realm>` for Keycloak. All four required variables must be set, or SSO stays off and the relay logs which ones are missing. Issuer and redirect URI must be https, except on loopback for a local test provider.

How accounts are matched:

- A person whose verified email matches an existing tapflow account signs in to that account. Its role and password do not change, and the provider identity is linked to it.
- A person with no account gets one, with the role in `TAPFLOW_OIDC_DEFAULT_ROLE` (`Viewer` unless you choose `QA` or `Developer`) and no password. An Admin can change the role afterwards on the Team page. `Admin` is not an allowed default.
- After the first sign-in, the provider identity (issuer and subject) is what signs the person in, so an email change at the provider keeps landing on the same account.
- An email the provider has not verified is refused. Matching an account on an unverified address would let whoever registers that address at the provider take the account over.
- With `TAPFLOW_OIDC_ALLOWED_EMAIL_DOMAINS` set, only those domains may sign in. Set it when the provider is a public one such as Google, where anyone can hold a verified address: without it, any verified address can create an account with the configured default role (`Viewer` by default). A provider restricted to your own organization, such as a private Keycloak realm, already limits who can sign in.

Security notes:

- The flow is the authorization code flow with PKCE (S256), a state value bound to the browser by a cookie, and a nonce checked against the ID token. ID tokens are verified against the provider's published keys, with issuer, audience and expiry checked.
- The client secret is a relay secret like `JWT_SECRET`: keep it in `.env` or the service environment, never in `tapflow.config.json`, and rotate it at the provider if it leaks.
- Removing a member removes their linked provider identity with the account. Disabling a person at the provider stops new SSO sign-ins, but a session they already hold lasts until it expires or an Admin removes the member, the same as with password sign-in.

## Streaming tuning (agent)

These variables are set on the **agent** (`tapflow agent start` or `tapflow start`), not the relay. They trade the stream's LAN bandwidth against picture quality. The flags for *measuring* the stream (`TAPFLOW_STREAM_METRICS`, the `?perf=1` panel) are a contributor tool: see [measurement.md](https://github.com/jo-duchan/tapflow/blob/main/contributing/measurement.md).

| Variable | Default | Description |
|----------|---------|-------------|
| `TAPFLOW_IOS_CODEC` | `h264` | iOS stream codec, `h264` or `jpeg`. Any other value is `h264`. A browser that cannot decode H.264 falls back to JPEG on its own. |
| `TAPFLOW_IOS_H264_BITRATE` | `8000000` | iOS H.264 target bitrate (bits/s, a soft cap). Lower means fewer LAN drops and more blockiness in motion. |
| `TAPFLOW_ANDROID_H264_BITRATE` | `8000000` | The same for an Android emulator streaming over gRPC. |
| `TAPFLOW_JPEG_QUALITY` | `0.8` | iOS JPEG quality, above 0 and at most 1. JPEG only. Lower means fewer drops and more artifacts. |
| `TAPFLOW_MAX_SIZE` | per connection | Cap on the longest side (px), both platforms. Lower means less bandwidth and decoding in the browser, and a less sharp picture. When unset, the connection of the person who starts the session decides: native on localhost and LAN HTTPS, `TAPFLOW_MAX_SIZE_LAN` on LAN HTTP, `TAPFLOW_MAX_SIZE_EXTERNAL` on an external connection. `0` means native on every connection. |
| `TAPFLOW_MAX_SIZE_LAN` | `1280` | Cap (px) for LAN HTTP connections when `TAPFLOW_MAX_SIZE` is unset. |
| `TAPFLOW_MAX_SIZE_EXTERNAL` | `1000` | Cap (px) for external connections when `TAPFLOW_MAX_SIZE` is unset. |
| `TAPFLOW_IOS_MAX_SIZE` / `TAPFLOW_ANDROID_MAX_SIZE` | per connection | Per-platform override of `TAPFLOW_MAX_SIZE`. |
| `TAPFLOW_ANDROID_FPS` | `30` | Android emulator capture frame rate (gRPC). |
| `TAPFLOW_ANDROID_MMAP` | on | On Android Emulator 37.2.12 or later, the emulator writes its frames to a file the encoder reads, so they do not pass through the agent's process. `0` sends them through the agent on every emulator, as older emulators always do. |
| `TAPFLOW_ANDROID_BACKEND` | by device | `grpc` or `scrcpy` (the fallback). When unset, emulators use gRPC. |
| `TAPFLOW_ANDROID_GRPC_PORT` | `8554` | First port tried for the gRPC port of an emulator tapflow boots. The first free port from here, stepping by 2, is used. |
| `TAPFLOW_AUDIO` | on | `off` turns device audio streaming off. See [Audio](/testing/audio). |
| `TAPFLOW_ALLOW_DISPLAY_SLEEP` | empty | Any non-empty value, such as `1`, lets the display of the Mac that runs the devices sleep while the agent runs. System sleep is still prevented. See [Agents](/operate/agents#host-display-and-sleep). |

## Lean mode (agent)

With `agent.lean` set to `true`, the agent turns off a fixed list of background services on every iOS 18.5 or later simulator it boots, and a few bundled apps on Android emulators (see below). In tapflow's measurement a simulator then used about a quarter less memory, so a Mac holds more simulators before it starts swapping.

```json
{ "agent": { "lean": true } }
```

### iOS simulators {#lean-mode-ios}

Lean mode applies to iOS 18.5 and later runtimes; other runtimes, tvOS and watchOS simulators are left alone.

**What turns off:** Siri and Apple Intelligence background work, iCloud Keychain and backup, the Health app, fitness and HomeKit, photo analysis, Family Sharing and Screen Time, News, Maps sync and Tips, iMessage and FaceTime, AirDrop, Continuity, CarPlay, Watch and Find My, Safari bookmark sync, and telemetry.

**What stays on:** the services apps commonly rely on and what a tester sees on screen. That covers the wallpaper and widgets, dictation, speech and keyboard suggestions, Sign in with Apple, CloudKit and iCloud Drive, StoreKit, push and Wallet, HealthKit, the photo picker, Contacts and Calendar, Spotlight and Settings search, universal links, WeatherKit, MapKit, Game Center and CallKit. The list is fixed rather than worked out from your app, so if an app under test needs a service from the list above, turn Lean mode off. tapflow's own features, including streaming, input, the UI tree, the clipboard, audio, installs, deep links and the network control, were checked on a lean simulator.

It applies to simulators the agent boots:

- The agent writes the setting just before it boots a simulator that is shut down, and removes it when it shuts the simulator down. Booting that simulator later from Xcode or Simulator.app starts it with every service running.
- A simulator that is already running when a session asks for it is used as it is. Lean mode applies from its next boot through tapflow.
- If the agent stops without shutting a simulator down, that simulator stays lean while it keeps running, whoever opens it. Once it is shut down, the next agent to connect removes the setting.
- `tapflow boot` starts a simulator without going through the agent, so it boots it as it is.

`tapflow doctor ios` shows whether Lean mode is on and how many simulators are lean right now.

### Android emulators

On Android the agent disables four bundled Google apps: the Google app, YouTube, YouTube Music and Digital Wellbeing. They start on their own at boot. Measured on an API 34 emulator, the emulator then takes about 350 MB less of the Mac's memory, just under a fifth.

An emulator gives memory back to the Mac only when it exits, so the agent keeps the apps disabled for as long as Lean mode is on, ready for the next boot. Unlike on iOS, the saving starts from an emulator's second boot through tapflow.

- The home screen loses the Google search bar, and the assistant is gone. An app that sends `ACTION_WEB_SEARCH` finds nothing to handle it. Voice input keeps working, because other apps provide it.
- Photos, Messages, Gmail and Maps stay on, because apps open images, texts, mail and maps through them.
- An emulator that is already running when a session asks for it is not made lean until its next boot through tapflow.
- The apps are disabled in the emulator itself, so they stay disabled when you open it from Android Studio. While Lean mode is on, an app you re-enable by hand is disabled again the next time tapflow boots the emulator.
- When Lean mode is turned off, the apps come back the next time tapflow boots that emulator. To restore them without tapflow, run `adb shell pm enable <package>` (with `-s <serial>` when several devices are connected) for each of `com.google.android.googlequicksearchbox`, `com.google.android.youtube`, `com.google.android.apps.youtube.music` and `com.google.android.apps.wellbeing`, then `adb shell rm /data/local/tmp/tapflow-lean.json`.
- `tapflow doctor android` shows whether Lean mode is on. Which emulators are lean is recorded inside each emulator, so doctor cannot count them.

In a setup with several Macs, each Mac's `tapflow.config.json` decides for the agent on that Mac.

## Tunnel

With `tunnel` set, `tapflow start` and `tapflow relay start` bring up a tunnel alongside the relay. The full setup is in [External access](/operate/external-access).

```json
{ "tunnel": { "provider": "tailscale" } }
```

```json
{
  "tunnel": {
    "provider": "rathole",
    "serverAddr": "your-vps.com:2333",
    "publicUrl": "https://your-vps.com",
    "ssh": {
      "host": "your-vps.com",
      "user": "ubuntu",
      "keyPath": "~/.ssh/id_ed25519"
    }
  }
}
```

| Key | Description |
|-----|-------------|
| `tunnel.provider` | `tailscale` or `rathole` (required) |
| `tunnel.publicUrl` | Public URL your team opens. Required for rathole. For Tailscale, `http://<MagicDNS hostname>:<port>` is used when it is omitted. |
| `tunnel.serverAddr` | rathole server address (`host:port`). rathole only, required. |
| `tunnel.ssh.host` / `tunnel.ssh.user` | Host and user tapflow uses to manage the rathole server over SSH: it installs the server on the VPS when it is missing there, and restarts it every time the relay starts. Without `ssh`, tapflow assumes the server is already running. |
| `tunnel.ssh.keyPath` | Path to the SSH private key (optional). |

rathole also needs `TAPFLOW_TUNNEL_TOKEN`; without it the relay runs with no tunnel.

## HTTPS (secure context) {#https-secure-context}

Browsers make WebCodecs, which can decode the stream in hardware, available only in a secure context: an HTTPS page, or `localhost`. Teammates who open the dashboard over plain HTTP on the LAN get software decoding, so serve the relay over HTTPS to let their browsers use WebCodecs. With `tls` set, the relay serves HTTPS and WSS on the same port. There are two ways to get a certificate.

### Auto-issue with your own DNS account (`byo-api-token`)

With your own domain and a DNS provider API token, the relay issues and renews a Let's Encrypt certificate over DNS-01.

```json
{
  "local": { "port": 4000 },
  "tls": {
    "mode": "byo-api-token",
    "domain": "tap.yourcompany.com",
    "dnsProvider": "cloudflare"
  }
}
```

| Key | Description |
|-----|-------------|
| `tls.mode` | `byo-api-token` (Let's Encrypt over DNS-01) or `import-cert` (your own files). |
| `tls.domain` | Domain the certificate is issued for. Teammates open `https://[domain]:[port]`. |
| `tls.dnsProvider` | `cloudflare` or `vercel`. The matching API token is read from the environment. |
| `tls.publishAddress` | Publish the relay host's LAN IP to the domain's A record. Default `true`; set `false` to manage DNS yourself. |
| `tls.address` | IP to publish instead of the detected LAN IP, for a machine with several network interfaces or a VPN. |

API tokens go in the data directory's `.env` (`~/.tapflow/data/.env` by default), not in the config file: `TAPFLOW_CLOUDFLARE_TOKEN` for Cloudflare, `TAPFLOW_VERCEL_TOKEN` for Vercel, plus `TAPFLOW_VERCEL_TEAM_ID` for a team domain. When you choose a DNS provider, `tapflow init` creates the file with an empty line for the token. When the install directory is inside a git repository, `tapflow init` adds the data directory to `.gitignore`; if you move the data directory, make sure the new path is ignored too.

With `publishAddress` on, the relay publishes its LAN IP to the domain's A record when it starts and keeps it up to date, so teammates open the domain without touching DNS.

### Bring your own certificate (`import-cert`)

To use a certificate from an internal certificate authority, or a wildcard certificate you already hold, point to the files. You renew it yourself.

```json
{
  "tls": {
    "mode": "import-cert",
    "certPath": "/path/to/fullchain.pem",
    "keyPath": "/path/to/privkey.pem"
  }
}
```

| Key | Description |
|-----|-------------|
| `tls.certPath` | Path to the full-chain certificate PEM. |
| `tls.keyPath` | Path to the private key PEM. |

At startup, tapflow picks the address it gives teammates from the certificate: the first DNS name in the SAN that is neither `localhost` nor a wildcard, or, when the certificate has no SAN extension, a subject CN that is not a wildcard. If DNS SANs are present but none is usable, for example a wildcard-only certificate, it advertises `localhost` and prints a warning. IP-only SANs and malformed certificates also fall back to `localhost`, without that warning. That name must resolve to the relay's LAN address for teammates to use it.

::: tip Access and known limits
- Open the relay by a name the certificate holds, such as `https://[domain]:[port]`. An address the certificate does not name, such as `localhost` or an IP, raises a name-mismatch warning.
- Some routers block answers where a public domain points to a private IP (DNS rebinding protection). Add a router exception, or map the domain to the LAN IP in local DNS.
- On a network with Wi-Fi client isolation, devices cannot reach each other, so LAN access does not work. Use a normal home or office LAN.
- A staging certificate (`TAPFLOW_ACME_STAGING=1`) is untrusted, so browsers warn. Right after switching the same domain from staging to production, the browser may keep the old certificate error; check again in a private window or after clearing history.
:::

## Data directory

The install directory is laid out as follows. `tapflow init` writes `tapflow.config.json` and `AGENTS.md`, `CLAUDE.md` when the directory is tapflow's own, and `data/.env` when you choose a DNS provider for the certificate. The relay creates the rest of `data/` as it runs.

```text
~/.tapflow/
  tapflow.config.json   ← configuration (tapflow init creates it)
  AGENTS.md             ← tapflow section for coding agents
  CLAUDE.md             ← @AGENTS.md
  data/                 ← the relay's runtime state
    tapflow.db          ← SQLite database
    jwt-secret          ← signing key for this install
    .env                ← secrets
    uploads/
      builds/           ← .app.zip, .tar.gz and .apk files
      avatars/
      comments/
      team/             ← team logo
    recordings/         ← session recordings (expire after 72 hours)
    run-screenshots/    ← screenshots kept with flow run records
    run-videos/         ← flow run videos (deleted by the retention policy)
    tls/                ← certificates and the Let's Encrypt account key (byo-api-token)
```

Where the data directory is, when you have not set it:

- An install that already has `.tapflow/data` or `.tapflow-data` keeps using it.
- A new install in tapflow's own directory (`~/.tapflow`, or `TAPFLOW_HOME`) uses `<install>/data`.
- A new install in a directory that is also something else, such as an app repository, uses `.tapflow/data`.

To put it elsewhere, set `local.dataDir` (relative to the config file) or `TAPFLOW_DATA_DIR` (relative to the current directory). Back up the data directory to keep everything the relay holds, and also `tapflow.config.json` and any certificate files kept outside it ([Backups & uptime](/operate/relay-operations)).

Flow files are not part of the install: keep them in your app repository under `.tapflow/flows/`, where failure screenshots land in `.tapflow/artifacts/`.

An install from an older version that kept its data in `.tapflow-data/` keeps working where it is. To move to the current layout, stop the relay and run [`tapflow migrate data-dir`](/reference/cli#tapflow-migrate-data-dir) once.

## SMTP

Without SMTP, no invitation or password reset email is sent. Admins then copy the invite link or the password reset link from the dialog and share it themselves.

To send them, set `smtp.host` and `smtp.user`, and the password in `SMTP_PASS` in the data directory's `.env`. `smtp.secure` chooses TLS from the start; `smtp.from` sets the sender.

## Webhooks

tapflow POSTs to registered URLs when a build's review status changes to `Done` or `Rejected`. Declare endpoints in the `webhooks` array; the REST API can register more while the relay runs. The payload, signature verification and when they fire are in [Review webhooks](/operate/webhooks).

| Key | Description |
|-----|-------------|
| `webhooks[].url` | Destination that receives the POST (required). |
| `webhooks[].secretEnv` | Name of the environment variable that holds the HMAC signing secret. The secret itself never goes in the config file. When that variable is empty, the relay warns and sends without a signature. |
| `webhooks[].enabled` | Whether the endpoint is active. Default `true`. |

An entry with no valid `url` is dropped with a warning. Changes to `webhooks` take effect after a relay restart.

## Launch defaults {#launch-defaults}

`launch` gives an app [launch arguments](/automation/flows#launch-arguments) that every launch of it gets, from the dashboard's Launch button, an MCP `launch_app` or a flow's `launchApp`. Use it for a flag every tester needs, such as a staging server address, without writing it into each flow.

```json
{
  "launch": {
    "com.example.app": {
      "arguments": { "apiHost": "staging.example.com", "FIRDebugEnabled": true },
      "env": { "LOG_LEVEL": "debug" },
      "envFrom": { "API_TOKEN": "STAGING_API_TOKEN" }
    }
  }
}
```

| Key | Description |
|-----|-------------|
| `launch.<bundle id>` | The app's bundle ID or package name, exactly as its builds were uploaded with. |
| `.arguments` | Launch arguments, with the same values and rules as in a flow. |
| `.env` | Environment variables with their values written here. Use it for values that are not secret. |
| `.envFrom` | Environment variables whose value is read from another variable, by name: `"API_TOKEN": "STAGING_API_TOKEN"` gives the app `API_TOKEN` with the value of `STAGING_API_TOKEN` in the relay's `.env` or its environment. Only the variable's name is written here. See the warning below. |

- A launch that passes its own arguments or env gets the defaults as well. When both set the same key, the launch's own value is used.
- Because defaults count as launch arguments, a running app that has defaults is restarted on every launch, the dashboard's Launch button included. To get back to the screen you were on, open the app from the device's home screen instead.
- Some launches cannot take a default. The relay logs a warning, and a run record names the defaults a launch applied, so a missing one shows there:
  - `env` defaults on Android, which has no way to set an app's environment: the app launches without them.
  - Every default on a device whose agent is too old to pass them: the app launches without them.
  - An Android app with more than one launcher activity: launched with no arguments of its own, it launches without its defaults; launched with its own arguments, the launch fails, as it would without defaults.
- Run records and the MCP result name a default's key only, not its value. The launched app receives the value.
- The relay refuses to start when an entry is invalid, when `envFrom` names a variable that is not set, or when it names one of the relay's own secrets (`JWT_SECRET`, `SMTP_*`, `TAPFLOW_*` and webhook secrets). Any other variable in the relay's environment can be named. The relay logs a warning for a bundle ID no uploaded build has, which usually means a typo or a difference in case.

::: warning Every uploader can receive envFrom values
Anyone who can upload a build can upload one under the same bundle ID and have the app receive the `envFrom` values. Use `envFrom` only for values every uploader may have, such as a staging token.
:::

Changes to `launch` take effect after a relay restart.

## Related {#related}

- [Configure tapflow](/operate/configure): setting up a first install step by step
- [External access](/operate/external-access): tunnels and `relay.url` for teammates outside the LAN
- [CLI Reference](/reference/cli): the commands that read this file

