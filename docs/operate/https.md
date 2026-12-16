---
title: HTTPS
description: "Serve the relay over HTTPS so teammates' browsers can decode the stream in hardware and teammates on the LAN get native resolution: a certificate from your DNS account, a certificate you already have, or HTTPS through Tailscale or a VPS."
---

# HTTPS

Serve the relay over HTTPS and teammates get a smoother stream. On an HTTPS page a browser that supports WebCodecs decodes the stream with it, in hardware where the computer supports it, and the dashboard shows **Smooth** instead of **Standard**. Sessions that a teammate starts from a browser on the LAN also get the device's native resolution instead of a stream capped at 1280 px. The full rules are in [Stream quality](/operate/streaming-quality).

HTTPS is optional. Standard needs no setup, and you can add HTTPS later. When you put the certificate on the relay itself, restart the agents on other computers with a `wss://` address.

## Pick a method {#pick-a-method}

| How teammates reach the relay | Method | What you need |
|---|---|---|
| Directly, on the same LAN | [Certificate from your DNS account](#dns-auto-issue) | A domain whose DNS is on Cloudflare or Vercel, and an API token from that DNS provider |
| Directly, on the same LAN | [A certificate you already have](#import-cert) | The certificate and key files, for example from an internal certificate authority |
| Through Tailscale | [`tailscale serve`](#tailscale) | A tailnet with MagicDNS and HTTPS certificates turned on |
| Through a VPS with rathole | [Caddy on the VPS](/operate/external-access#_1-set-up-caddy-for-https-on-the-vps) | A domain pointing at the VPS, or sslip.io. HTTPS is decrypted on the VPS ([External access](/operate/external-access)) |

With a tunnel, the relay itself needs no `tls` settings.

## Certificate from your DNS account {#dns-auto-issue}

The relay gets a Let's Encrypt certificate for your domain and renews it before it expires. It also points the domain's A record at the relay host's LAN address, so teammates only need the domain, and updates the record when that address changes. If the record must stay as it is, set `tls.publishAddress` to `false` before the first start, and make the domain resolve to the relay host yourself.

1. Run `tapflow init` on the relay host and choose:
   - **Tunnel provider**: None
   - **Streaming performance**: Smooth
   - **Certificate method**: Cloudflare DNS or Vercel DNS
   - **Domain for tapflow**: for example `tap.yourcompany.com`
2. `init` creates `.env` in the data directory with an empty line for the token. On a default install the file is `~/.tapflow/data/.env`. Paste the DNS provider's API token after `TAPFLOW_CLOUDFLARE_TOKEN=` or `TAPFLOW_VERCEL_TOKEN=`. For a domain in a Vercel team, also add `TAPFLOW_VERCEL_TEAM_ID`.
3. Start the relay with `tapflow start`, or with `tapflow relay start` on a relay-only host. The banner shows `Relay  : https://<domain>:4000`.
4. Give teammates that address. Opening the relay by IP address or by `localhost` shows a certificate warning, because the certificate is for the domain only.
5. The relay now answers only HTTPS. On each other computer, restart the agent with `wss://` and the domain in `--relay`; `tapflow relay start` prints that command. On the relay host, an agent started by `tapflow start` needs no change, and one started with `tapflow agent start` needs `--relay wss://localhost:4000`, which works even though the certificate does not name `localhost`.

## A certificate you already have {#import-cert}

Use this for a certificate from an internal certificate authority, or one you bought. tapflow does not renew it: replace the files before it expires, and restart the relay.

1. Run `tapflow init` on the relay host, choose **None**, **Smooth** and **Existing certificate**, and enter the paths to the full-chain certificate and the private key. Or add the `tls` block to `tapflow.config.json` yourself:

   ```json
   {
     "tls": {
       "mode": "import-cert",
       "certPath": "/path/to/fullchain.pem",
       "keyPath": "/path/to/privkey.pem"
     }
   }
   ```

2. Make sure the name on the certificate resolves to the relay host's LAN address, in your DNS or on each teammate's computer. With an internal certificate authority, each teammate's computer must also trust it.
3. Start the relay. The banner shows the first host name on the certificate, such as `tap.yourcompany.com`.
4. On each other computer, restart the agent with `wss://` and a host name the certificate covers in `--relay`, not `localhost`, as for [a certificate from your DNS account](#dns-auto-issue).

If the banner shows `localhost`, the certificate has no single host name for tapflow to show, for example because it names only `*.yourcompany.com` or only IP addresses. The certificate still works: open the relay by a name or address it covers, and give teammates that address.

## Through Tailscale {#tailscale}

<a id="enable-https-for-the-smoother-stream-optional"></a>

`tailscale serve` puts HTTPS in front of the relay on the relay host. Tailscale issues and renews the `*.ts.net` certificate, so you need no domain or DNS token. The default tailnet address gives teammates a stream capped at 1000 px and decoded in software; through `tailscale serve` they get the native resolution, decoded in hardware where their browser supports it.

The relay must have no `tls` block. Set up Tailscale as in [External access](/operate/external-access#tailscale-recommended) first.

1. In the Tailscale admin console, under **DNS**, turn on **MagicDNS** and **HTTPS Certificates**. Tailscale asks you to accept that machine names appear in the public Certificate Transparency log.
2. Find the tunnel port in what `tapflow start` or `tapflow relay start` printed when it started. It is `4001` unless you set `TAPFLOW_TUNNEL_PORT` (or `local.tunnelPort`), or `4002` when the relay itself runs on `4001`. On the relay host, serve that port over HTTPS. For `4001`:

   ```sh
   tailscale serve --bg 4001
   ```

   ::: warning Serve the tunnel port printed at startup, not the relay's own port
   Served on the relay's own port, `4000` by default, any tool or script on the tailnet can use devices without signing in. Browsers still have to sign in. On the tunnel port, it asks every connection to sign in. `tailscale serve reset` clears every serve setting on the host, including any for other services. If an earlier setup serves the relay's own port, run it, then the command above, and set up any other services again. While the old setting is in place, `tapflow start` and `tapflow relay start` warn about it.
   :::

3. Set `publicUrl` in the `tunnel` block to the HTTPS address, so the banner and the links tapflow sends use it, and restart the relay:

   ```json
   {
     "tunnel": {
       "provider": "tailscale",
       "publicUrl": "https://your-hostname.tailnet.ts.net"
     }
   }
   ```

## Check that it worked {#check}

Check from a computer other than the relay host, because a browser on the relay host reads **Smooth** at `localhost` even without HTTPS. Open the dashboard at the HTTPS address and start a QA Session. In a browser that supports WebCodecs, the label beside the frame rate under the device reads **Smooth**. When it reads **Standard**, the page is still on HTTP, or the browser cannot use WebCodecs. The label shows how the browser decodes the stream, not the resolution.

## When teammates cannot connect {#troubleshooting}

- **A certificate warning**: open the relay by a name or address the certificate covers, which for a certificate from your DNS account is the domain. With your own certificate, also check that the teammate's computer trusts the authority that issued it.
- **The domain does not load on the LAN**: some routers block a public domain that points to a private address (DNS rebinding protection). Add an exception on the router, or map the domain to the LAN address in local DNS.
- **No other computer on the Wi-Fi can be reached**: Wi-Fi with client isolation, common on guest networks, blocks traffic between computers. Use a network without it, or a wired connection.
- **A certificate warning after testing with a staging certificate**: a staging certificate (`TAPFLOW_ACME_STAGING=1`) is not trusted. After you switch to production, the browser may keep showing the old error, so check in a private window.

## Related {#related}

- [Stream quality](/operate/streaming-quality): profiles and resolution caps
- [External access](/operate/external-access): Tailscale and VPS + rathole
- [Configuration](/reference/configuration#https-secure-context): every `tls` key
