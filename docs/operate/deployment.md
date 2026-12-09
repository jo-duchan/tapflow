---
title: Deployment options
description: "Choose where the relay runs and which Macs run the devices: one Mac for both, a relay on its own host with an agent on each Mac, or the relay in Docker. Creating the first Admin account, and how teammates on the same network open the dashboard."
---

<a id="self-hosting-the-relay"></a>

# Deployment options

Choose where the relay runs and which Macs run the devices. The simplest setup is one Mac that runs both, started with one command.

Whichever setup you choose, keep the relay on the same LAN as the Macs that run the devices. Otherwise taps, swipes and the stream can lag when teammates use the simulators and emulators. tapflow does not support a relay on a cloud service such as fly.io or Railway.

## Choose a setup {#choose-a-setup}

<a id="deployment-scenarios"></a>

| Setup | When to choose it | Start with |
|---|---|---|
| [Single Mac](#local-single-mac) | The Mac that runs the devices can also run the relay | `tapflow start` |
| [Separate relay](#team-separate-relay-server) | Several Macs run devices, or the relay should run on an always-on Mac or Linux host | `tapflow relay start`, then `tapflow agent start` on each Mac |
| [Relay in Docker](#relay-in-docker) | The relay should run in a container on a Linux server or NAS | `docker compose up -d` |

Two limits matter when you choose: a rathole tunnel for teammates outside the office needs a relay host that is a Mac ([External access](/operate/external-access)), and the Docker image starts no tunnel or proxy, so you run one next to the container ([Deploy with Docker](/operate/docker#tunnel-or-proxy)). Any setup can serve the dashboard over [HTTPS](/operate/https) for a smoother stream.

## Single Mac {#local-single-mac}

The relay and the agent run on the same Mac:

```sh
tapflow start
```

The banner shows the relay at `http://localhost:4000`. Create the first Admin account on this Mac ([below](#first-account)), then invite teammates ([below](#internal-access-same-network)). [Quick Start](/get-started/quick-start) walks through this setup from install to the first tap on a device.

## Separate relay {#team-separate-relay-server}

The relay runs on one always-on host, and an agent runs on each Mac that runs devices.

1. On the relay host, start the relay:

   ```sh
   tapflow relay start
   ```

   The banner prints the command for step 4, with `<host>` in place of the relay host's address. When the relay serves HTTPS, it prints `wss://` and the certificate's host name instead.

2. Create the first Admin account on the relay host ([below](#first-account)).
3. As an Admin, open **Settings → Tokens** in the dashboard and create an Agent-type token (scope `agent`). The relay accepts it only while its owner is an Admin.
4. On each other Mac that runs devices, run the agent command that the banner printed in step 1. Put the relay host's LAN address in place of `<host>`, and the token in place of `<agent-PAT>`. If the relay serves HTTPS, the command already has the host name, so keep it. If `<host>` is still there, put a host name the certificate covers in its place.

   ```sh
   tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
   ```

5. `relay start` starts the relay only, so if the relay host also runs devices, start an agent there with `tapflow agent start`. It connects to `ws://localhost` at the port in `tapflow.config.json`, where it needs no token. If `relay.url` is set, it connects there instead. In that case, or if the relay runs on a port other than the one in `tapflow.config.json` (set with `--port` or `TAPFLOW_PORT`), add `--relay ws://localhost:4000` with the port the relay runs on. When the relay serves HTTPS, add `--relay wss://localhost:4000` even without `relay.url`. That works even though the certificate does not name `localhost`.

More on tokens is in [Connect to a relay on another host](/operate/agents#remote-relay-authentication).

## Relay in Docker {#relay-in-docker}

The official image contains the relay only, with no CLI and no agent. The agents run on the Macs as with a separate relay, and connect to the Docker host's address. The Compose file, the data volume and the first account are in [Deploy with Docker](/operate/docker).

## Create the first Admin account {#first-account}

A new relay has no accounts. Create the first Admin account on the relay host, in a browser at `http://localhost:4000` (with your relay's port, if not `4000`) or with `tapflow admin init` in a terminal. A browser on another computer cannot create it.

- **A relay with a `tls` block** answers only HTTPS. Open `https://localhost:4000` and accept the certificate warning, which appears because the certificate names your domain, not `localhost`. On a host with no browser, `tapflow admin init` works before or after you add the certificate, because it does not check the certificate over a loopback address.
- **`tapflow admin init`** asks for an email and a password, so it cannot run from a provisioning script. If `relay.url` is set, or the relay uses another port, add `--relay https://localhost:<port>` for a relay with a `tls` block, and `--relay http://localhost:<port>` otherwise.
- **In Docker**, environment variables create the account instead ([Deploy with Docker](/operate/docker#start-the-relay)).

## Teammates on the same network {#internal-access-same-network}

Teammates open `http://<relay LAN address>:4000` in a browser, with nothing to install, or the `https://` address on the banner when the relay serves HTTPS. The banner does not print that address, but an invite link created under **Settings → Team** starts with the first of these that applies ([Quick Start](/get-started/quick-start#invite-a-teammate)):

1. The tunnel's public address, when there is one.
2. `relay.url` (`TAPFLOW_RELAY_URL`), when it is set to an address other than a loopback one (`localhost`, `127.x`, `::1`).
3. The relay host's LAN address, when you opened the dashboard at `localhost` on the relay host.
4. Otherwise, the address you opened the dashboard at.

When the relay serves HTTPS with no tunnel, and `relay.url` is unset or a loopback address, a link created from a dashboard opened at `localhost` gets the LAN address (case 3), which a certificate for a domain name usually does not cover. Open the dashboard at the certificate's domain instead, and the link uses that domain (case 4), or set `relay.url` to the domain and restart the relay. An invitation sent by email uses the tunnel's address, or with no tunnel, the address in `relay.url`, even a loopback one (`ws://` and `wss://` become `http://` and `https://`), and `localhost` when neither is set. When the relay serves HTTPS, a tunnel address that starts with `http://`, such as one detected from Tailscale, is not used, so the email falls back to `relay.url` or `localhost`.

To find the LAN address yourself, look on the relay host, in **System Settings → Network** on a Mac.

The port is `local.port` in `tapflow.config.json`, `TAPFLOW_PORT`, or `--port` on `tapflow relay start`, and `4000` by default. In Docker, change the host side of `ports` in the Compose file instead.

## Related {#related}

- [Agents](/operate/agents): starting an agent and connecting it with a token
- [External access](/operate/external-access): reaching the relay from outside the office
- [Backups & uptime](/operate/relay-operations): backups, upgrades, and running the relay under PM2 or systemd

<!-- Old ids of sections that moved to other pages. Not shown; a visit to one is sent on to its
     data-moved-to (theme/MovedAnchors.vue), and docsMoves checks every target exists. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="docker-compose-lan-server" data-moved-to="/operate/docker#docker-compose-lan-server"></a>
<a id="deployment-configuration" data-moved-to="/operate/configure#deployment-configuration"></a>
<a id="jwt-secret" data-moved-to="/operate/configure#jwt-secret"></a>
<a id="tapflow-config-json" data-moved-to="/operate/configure#tapflow-config-json"></a>
<a id="external-access" data-moved-to="/operate/external-access#external-access"></a>
<a id="tailscale-recommended" data-moved-to="/operate/external-access#tailscale-recommended"></a>
<a id="vps-rathole" data-moved-to="/operate/external-access#vps-rathole"></a>
<a id="_1-set-up-caddy-for-https-on-the-vps" data-moved-to="/operate/external-access#_1-set-up-caddy-for-https-on-the-vps"></a>
<a id="_2-configure-tapflow-on-the-relay-mac" data-moved-to="/operate/external-access#_2-configure-tapflow-on-the-relay-mac"></a>
<a id="enable-https-for-the-smoother-stream-optional" data-moved-to="/operate/https#enable-https-for-the-smoother-stream-optional"></a>
<a id="backup" data-moved-to="/operate/relay-operations#backup"></a>
<a id="recommended-litestream-for-sqlite" data-moved-to="/operate/relay-operations#recommended-litestream-for-sqlite"></a>
<a id="pm2-keeping-the-relay-mac-always-on" data-moved-to="/operate/relay-operations#pm2-keeping-the-relay-mac-always-on"></a>
<a id="systemd-linux-relay-server" data-moved-to="/operate/relay-operations#systemd-linux-relay-server"></a>
</div>
