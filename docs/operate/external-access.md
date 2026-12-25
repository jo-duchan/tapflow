---
title: External access
description: "Let teammates outside the office open the dashboard through a tunnel: Tailscale for members of your tailnet, or rathole through a VPS you run for a public URL. Who can read the traffic on each, and how to set them up."
---

# External access

Teammates outside the office can open the dashboard through a tunnel, and tools such as the [MCP server](/ai-agents/mcp-server) or a CI runner can reach the relay the same way. The relay host opens the connection outward, so the office network needs no port forwarding and no static IP. Keep the tapflow agents connecting to the relay over the LAN ([Deployment options](/operate/deployment)).

Everyone who comes in through a tunnel signs in, and a tool presents a token, as from another computer on the LAN. With Tailscale this holds only in its default TUN mode ([below](#tailscale-recommended)) and when `tailscale serve` does not point at the relay's own port ([HTTPS](/operate/https#tailscale)).

Who else can read the traffic depends on the tunnel. Tailscale encrypts it end to end between the teammate's computer and the relay host. With rathole, Caddy decrypts HTTPS on your VPS. In the setup tapflow creates, rathole then carries the traffic to the office unencrypted, so anyone who can see the traffic between the VPS and the office can read it, sign-ins and your app's screens included. If that traffic must not be readable there, use Tailscale.

| | Tailscale | VPS + rathole |
|---|---|---|
| **Who can open the dashboard** | Members of your tailnet | Anyone with the URL, who then signs in |
| **What you need** | Tailscale on the relay host and on each teammate's computer | A VPS you run, a relay host on macOS, Linux x64 (glibc 2.34+ with OpenSSL 3), or Linux arm64, and a domain or [sslip.io](https://sslip.io) for HTTPS |
| **Cost** | Tailscale's plan. Use at work needs a paid plan ([Pricing](https://tailscale.com/pricing)) | The VPS |
| **HTTPS** | Optional, with `tailscale serve` | Caddy on the VPS |

`tapflow init` writes the `tunnel` block into `tapflow.config.json` when you pick a tunnel ([Configure tapflow](/operate/configure#_1-pick-a-tunnel)). `tapflow start` and `tapflow relay start` start the tunnel from that block when they start, so restart a running relay after you add or change it. If the tunnel fails to start, they print `Tunnel failed to start:` with the reason, and the relay keeps running on the LAN. The Docker image starts no tunnel ([Deploy with Docker](/operate/docker#tunnel-or-proxy)).

## Tailscale (recommended) {#tailscale-recommended}

[Tailscale](https://tailscale.com) joins your computers into a private network called a tailnet. You need no server of your own.

```text
browser (tailnet) ──[encrypted]──► relay host (tailnet)
                                        ↑
                                 Macs that run the devices (LAN)
```

1. Install [Tailscale](https://tailscale.com/download) on the relay host and sign in. Each teammate who needs access installs it too and joins the same tailnet.
2. If you did not pick Tailscale in `tapflow init`, add the `tunnel` block to `tapflow.config.json`:

   ```json
   {
     "tunnel": {
       "provider": "tailscale"
     }
   }
   ```

3. Start the relay with `tapflow start`, or with `tapflow relay start` on a relay-only host. Restart it if it is already running.

::: warning Run tailscaled in TUN mode
In userspace-networking mode (`tailscaled --tun=userspace-networking`, common in containers), anyone on the tailnet reaches the dashboard without signing in. Use the default TUN mode, and check it before you give teammates the address. `tapflow start` and `tapflow relay start` warn when they find userspace networking.
:::

What teammates use:

- **The address.** The banner's `Public :` line shows it, as `http://<tailnet name>:4000`. Teammates open that address, and tools use `ws://<tailnet name>:4000`. To print a different address, set `publicUrl` in the `tunnel` block.
- **A relay with HTTPS.** If the relay has a `tls` block, tapflow does not print the tailnet address, because that relay answers only HTTPS. Serve HTTPS through Tailscale instead ([below](#enable-https-for-the-smoother-stream-optional)).

### Enable HTTPS for the smoother stream (optional) {#enable-https-for-the-smoother-stream-optional}

On the default `http://` tailnet address, teammates get a stream capped at 1000 px, which their browser decodes in software. Serve the relay through `tailscale serve` over HTTPS and they get the native resolution, decoded in hardware where their browser supports it. The steps are in [Through Tailscale](/operate/https#tailscale).

## VPS + rathole {#vps-rathole}

Use this for a public URL that anyone can open, such as for collaborators outside the company or a demo, or when Tailscale is not an option. Browsers reach a VPS you run, and the VPS passes the traffic through the tunnel to the relay host in the office.

```text
browser → VPS (Caddy, HTTPS) → rathole → relay host (office)
                                              ↑
                                       Macs that run the devices (LAN)
```

| Requirement | Notes |
|---|---|
| A VPS | Caddy and the rathole server run there. For tapflow to start the rathole server for you, it needs SSH access with a key. |
| A domain pointing at the VPS | Or `<VPS IP>.sslip.io`, for Caddy's certificate. |
| `TAPFLOW_TUNNEL_TOKEN` | A random secret you choose. The rathole client and server both use it. |
| A relay host on macOS, or Linux x64 (glibc 2.34+, OpenSSL 3) or arm64 | On an Apple silicon Mac, install Rosetta 2: tapflow runs the Intel build of the rathole client. On Linux, `unzip` is needed to extract the client binary on first run. The Linux x64 client is the GNU build, so it requires glibc 2.34 or later and OpenSSL 3 (`libssl.so.3` and `libcrypto.so.3`), and does not run on musl hosts such as Alpine. |

### 1. Set up Caddy for HTTPS on the VPS {#_1-set-up-caddy-for-https-on-the-vps}

Caddy gets and renews the certificate for the VPS's domain, and passes requests to port `4000`, where the rathole server listens.

```sh
sudo apt install -y caddy
```

```caddyfile
# /etc/caddy/Caddyfile
your-vps.com {
    reverse_proxy localhost:4000
}
```

```sh
sudo systemctl reload caddy
```

With no domain, use `<VPS IP>.sslip.io` in place of `your-vps.com`, for example `1.2.3.4.sslip.io`.

On the VPS firewall, open `443` for Caddy and the port in `serverAddr` below (`2333` in the example). Keep `4000` closed: a direct connection to it would skip HTTPS.

### 2. Configure tapflow on the relay host {#_2-configure-tapflow-on-the-relay-mac}

If you picked rathole in `tapflow init`, check the values in its `tunnel` block. Otherwise add the block to `tapflow.config.json`:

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

| Key | Meaning |
|---|---|
| `serverAddr` | The VPS address and port the rathole client connects to. The port is your choice. |
| `publicUrl` | The address teammates open. tapflow prints it on the `Public :` line. |
| `ssh` | Optional. With it, tapflow starts the rathole server on the VPS for you. |

Put the tunnel secret in the data directory's `.env` (`~/.tapflow/data/.env` on a default install):

```ini
TAPFLOW_TUNNEL_TOKEN=your-secret-token
```

Without `ssh`, tapflow does not sign in to the VPS. Run the rathole server there yourself with this configuration. Under `[server]`, `bind_addr` listens on all of the VPS's interfaces at the port in `serverAddr`; put your secret in `token`.

```toml
[server]
bind_addr = "0.0.0.0:2333"

[server.services.tapflow-relay]
token = "your-secret-token"
bind_addr = "0.0.0.0:4000"
```

Then start the relay with `tapflow start`, or with `tapflow relay start` on a relay-only host, and restart it if it is already running. Without the secret, the relay starts with no tunnel and prints a warning. Teammates open the `publicUrl` address, and tools use the same host with `wss://`.

What happens on each side:

- **On the VPS:** with `tunnel.ssh` set on the relay host, every start signs in to the VPS with the SSH key and starts the rathole server. When you stop tapflow with Ctrl+C or `SIGTERM`, it prints `Stopping the tunnel…` and tries to stop the server over SSH, waiting up to 5 seconds before it exits. The server can still be left running, for example when SSH fails, when you press Ctrl+C again while it stops, or when tapflow exits any other way. The next start replaces it.
- **On the relay host:** the rathole client delivers visitors to the relay's tunnel port, not to `4000`. The tunnel port is `4001`, or `4002` when the relay itself runs on `4001`. To use another, set `TAPFLOW_TUNNEL_PORT` or `local.tunnelPort`.

## Related {#related}

- [HTTPS](/operate/https): a smoother stream on the LAN or through a tunnel
- [Deployment options](/operate/deployment): where the relay and the agents run
- [Configuration](/reference/configuration#tunnel): every `tunnel` key
