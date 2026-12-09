---
title: Configure tapflow
description: "Set up this machine's tapflow with tapflow init: the tunnel, the LAN streaming profile and certificate, Lean mode, where secrets go, and which install directory each command uses."
---

# Configuring tapflow

`tapflow init` sets up tapflow on this machine. It asks how teammates reach the relay, how the LAN stream is served and whether devices run lighter, and writes the answers to `tapflow.config.json`. If the defaults suit you (no tunnel, plain HTTP, Lean mode off), skip it and run `tapflow start`.

## Run tapflow init {#run-tapflow-init}

```sh
tapflow init
```

Run it from any directory. tapflow keeps its install in `~/.tapflow` unless you choose another place ([Which install a command uses](#which-install-a-command-uses)), and everything `init` writes goes inside the install directory, apart from one older layout ([below](#which-install-a-command-uses)).

| File | Contents |
|------|----------|
| `tapflow.config.json` | This install's configuration: the port, the tunnel, HTTPS, the data directory, and Lean mode for the agent. |
| `AGENTS.md` | A tapflow section for coding agents, between `<!-- tapflow:begin -->` and `<!-- tapflow:end -->` ([below](#asking-a-coding-agent-about-tapflow)). |
| `CLAUDE.md` | The line `@AGENTS.md`, for Claude Code. Written only when the install directory is tapflow's own, not a directory that is also something else, such as an app repository. |
| `<data directory>/.env` | Your DNS provider's token, when you choose a DNS provider for the certificate ([below](#secrets-env)). |
| `.gitignore` entries | When the install directory is inside a git repository: the data directory and `/.tapflow/artifacts/`, to keep runtime data and tokens out of commits. |

Running `init` again keeps your configuration and refreshes the tapflow section of `AGENTS.md`. To write a new configuration, pass `--force`.

The questions come in this order. The streaming and certificate questions appear only for a LAN setup with no tunnel, and the Lean mode question only on a Mac or where `adb` is installed.

```text
1. Tunnel              None · Tailscale · rathole
2. Streaming           Only with no tunnel — Standard (HTTP) · Smooth (HTTPS)
3. Certificate         Only with Smooth — Cloudflare DNS · Vercel DNS · Existing certificate
4. Lean mode           Off · On
```

## 1. Pick a tunnel {#_1-pick-a-tunnel}

The tunnel decides how teammates reach the relay.

| Choice | Meaning |
|--------|---------|
| **None** | Reachable on the same LAN only. The default. |
| **Tailscale** | Access from outside over an encrypted network, with no server of your own. |
| **rathole** | A public address through a VPS you run. `init` asks for the VPS address, the public URL and, optionally, SSH details. |

How to set up each tunnel is in [External access](/operate/external-access).

::: tip Without prompts (CI)
`tapflow init --tunnel tailscale` or `tapflow init --tunnel rathole` sets the tunnel without asking anything else, Lean mode included. On an install that already has a configuration, `--tunnel` stops rather than doing nothing; add `--force` to replace the configuration. `--tunnel rathole` leaves `tunnel.serverAddr` and `tunnel.publicUrl` empty, and every `tapflow` command refuses to run until you fill both in `tapflow.config.json`.
:::

## 2. Streaming performance (LAN only) {#_2-streaming-performance-lan-only}

With no tunnel, this sets how teammates on the same LAN receive the stream.

| Choice | Meaning |
|--------|---------|
| **Standard** | Plain HTTP. Works at once and needs no domain; the browser decodes the stream in software. |
| **Smooth** | HTTPS, which lets the browser decode the stream with WebCodecs, in hardware where the browser and computer support it. Smoother, but needs a certificate: one tapflow gets for your domain, or one you already have. |

Browsers allow WebCodecs only in a secure context: an HTTPS page, or `localhost`. How each profile maps to a resolution and a decoder is in [Stream quality](/operate/streaming-quality).

::: info With a tunnel, this step is skipped
With a tunnel, HTTPS is set up at the tunnel rather than on the relay: through Caddy on the VPS for rathole, and optionally through `tailscale serve` for Tailscale. The relay needs no `tls` configuration either way. See [External access](/operate/external-access).
:::

## 3. Certificate method (when Smooth is chosen) {#_3-certificate-method-when-smooth-is-chosen}

For **Smooth**, choose where the HTTPS certificate comes from.

| Choice | Meaning |
|--------|---------|
| **Cloudflare DNS** / **Vercel DNS** | tapflow issues and renews a Let's Encrypt certificate through your DNS provider's API token. You enter a domain; the relay points its A record at the relay host's LAN address and keeps it up to date. |
| **Existing certificate** | You give the paths of a certificate and key you already have, such as one from an internal certificate authority, and renew it yourself. |

With a DNS provider, `init` creates `<data directory>/.env` with an empty line for that provider's token, `TAPFLOW_CLOUDFLARE_TOKEN` or `TAPFLOW_VERCEL_TOKEN`. Paste the token there. For a Vercel team account, also add `TAPFLOW_VERCEL_TEAM_ID`. If the install still has a `.tapflow-data/` directory from an older tapflow, `init` creates no `.env`: run `tapflow migrate data-dir` first, then add the token to `.tapflow/data/.env` in the install directory. Every HTTPS mode and key is in [HTTPS (secure context)](/reference/configuration#https-secure-context).

## 4. Lean mode {#_4-lean-mode}

Lean mode makes the simulators and emulators this machine's agent starts use less memory.

| Choice | Meaning |
|--------|---------|
| **Off** | Devices run every background service. The default. |
| **On** | On iOS 18.5 and later, a fixed list of background services is turned off on simulators the agent boots, about a quarter less memory per simulator. On Android, four bundled Google apps are kept disabled, a little under a fifth less memory per emulator (measured on API 34). |

The answer is saved as `agent.lean` in `tapflow.config.json`. Change it there, or override it for one run with `TAPFLOW_LEAN=on` or `TAPFLOW_LEAN=off`. What turns off and what stays on is in [Lean mode (agent)](/reference/configuration#lean-mode-agent).

## Keep secrets in the data directory's .env {#the-data-directory-s-env-—-holding-secrets}

<a id="secrets-env"></a>

`<data directory>/.env` (`~/.tapflow/data/.env` on a default install) is where every relay secret goes: DNS provider tokens, `JWT_SECRET`, the SMTP password and any other secret, one per line. Keeping them here keeps them out of `tapflow.config.json`.

```ini
TAPFLOW_CLOUDFLARE_TOKEN=
JWT_SECRET=
SMTP_PASS=
```

- **When it is read**: every `tapflow` command reads it as it loads the configuration, after it has found the install directory and the data directory. A relay under PM2 or launchd therefore gets the secrets without anything exported.
- **Which value wins**: a variable set in the shell, then `.env`, then `tapflow.config.json`.
- **Permissions**: `init` creates the file readable only by you (`0600`). If you create it yourself, run `chmod 600` on it. If anyone else has access to it, every `tapflow` command warns and reads it anyway.
- **With `TAPFLOW_DATA_DIR` set**: commands read `.env` from that directory, not from the data directory `init` created, so put the secrets there.
- **What it cannot set**: `TAPFLOW_HOME` and `TAPFLOW_DATA_DIR`, because they decide where `.env` is, and `IDLE_TIMEOUT_MS`, which the relay reads before it loads the file. Set them in the shell or the service's environment. The data directory can also be set as `local.dataDir` in `tapflow.config.json`.

<a id="what-gets-created"></a>

## What lives where {#what-lives-where}

The install holds this machine's tapflow. Flow files are not part of it: they belong in your app repository, next to the code they test.

```text
~/.tapflow/              ← this machine's install
  tapflow.config.json
  AGENTS.md
  CLAUDE.md
  data/                  ← database, uploaded builds, secrets; filled when the relay first starts
    .env                 ← created by init only when a DNS provider is chosen

your-app/                ← your repository: reviewed, committed, run in CI
  .tapflow/
    flows/               ← the flow YAML you commit
    artifacts/           ← failure screenshots from `tapflow flow run`; add it to .gitignore
```

Flows committed to the app repository come back with `git clone`, and CI gets them when it checks out the repository. The relay's database, uploaded builds and JWT secret are not in the repository, so to restore them you need a backup ([Backups & uptime](/operate/relay-operations)). To put the install somewhere else, such as `/var/lib/tapflow` on a server, set `TAPFLOW_HOME` ([systemd example](/operate/relay-operations#systemd-linux-relay-server)).

## Which install a command uses {#which-install-a-command-uses}

Every command decides the install directory the same way, in this order:

| | Install directory |
|---|---|
| `TAPFLOW_HOME` is set | That directory |
| The current directory is already an install: it has a `tapflow.config.json`, or a `.tapflow/data` or `.tapflow-data` with data in it | The current directory |
| Otherwise | `~/.tapflow` |

The second rule keeps an install made before tapflow had a home directory working where it is. For the same reason, when the install directory is `~/.tapflow` (the last row) and it has no `tapflow.config.json` but `~/tapflow.config.json` exists, commands read that file, and `init --force` overwrites it. `tapflow start` and `tapflow relay start` print the install directory, the configuration file and the data directory they found.

`TAPFLOW_HOME=/var/lib/tapflow tapflow init` creates that directory, and every later command run with the same variable uses it. If `TAPFLOW_HOME` names a directory that does not exist, `tapflow start`, `relay start`, `agent start`, `status`, `logs` and `admin init` stop with an error rather than start an empty install elsewhere.

A new install in tapflow's own directory keeps its data in `<install>/data`; one in a directory that is also something else, such as an app repository, uses `.tapflow/data`. An install that already has `.tapflow/data` or `.tapflow-data` keeps using it, and `init` records it in `local.dataDir` so the layout does not change later.

Every key of `tapflow.config.json` and the environment variable for each is in [Configuration](/reference/configuration).

## Asking a coding agent about tapflow {#asking-a-coding-agent-about-tapflow}

The tapflow section `init` writes into `AGENTS.md` tells a coding agent to answer from [the documentation index](https://www.tapflow.dev/llms.txt) rather than from memory, how to read any page as Markdown, which files hold this install's secrets, and to compare `tapflow --version` with the changelog. Open your coding agent in the install directory (`cd ~/.tapflow`), and it can also read the configuration and run `tapflow doctor`, `tapflow status` and `tapflow logs`.

`init` replaces only what is between the markers, so keep your own notes outside them. If the install directory already has a `CLAUDE.md` without `@AGENTS.md`, `init` tells you to add that line rather than editing your file.

## Deployment configuration {#deployment-configuration}

### JWT_SECRET {#jwt-secret}

If `JWT_SECRET` is not set, the relay generates a random secret the first time it starts and keeps it in the data directory (`jwt-secret`, readable only by you). A single relay needs nothing more.

Set it only when you need a fixed value, for example to share one secret between relay instances. It must be at least 32 characters; a shorter value stops every `tapflow` command. Generate one with:

```sh
openssl rand -hex 32
```

Add it as a `JWT_SECRET=` line in [the data directory's `.env`](#secrets-env). Changing it later signs every member out at once, so change it only if it leaks or you want to sign everyone out.

### tapflow.config.json {#tapflow-config-json}

The relay reads `tapflow.config.json` from the install directory. On a server, set `TAPFLOW_HOME` both in the service's environment and in the shell you run `tapflow` commands from, so that they use the same install.

## Next step {#next-step}

Start the relay and the agent:

```sh
tapflow start
```

How to run the relay on one Mac, on a separate host or in Docker is in [Deployment options](/operate/deployment), and how teammates reach it from outside the office is in [External access](/operate/external-access).
