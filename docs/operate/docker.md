---
title: Deploy with Docker
description: "Run the relay from the official Docker image on an always-on Linux server or NAS in your office: the Compose file, the data volume, the address for emailed links, the first account, connecting the agents, and image tags."
---

# Deploy with Docker {#docker-compose-lan-server}

You can run the relay from the official Docker image on an always-on Linux server or NAS, with no Node.js or tapflow to install on it. The image holds the relay and the dashboard only, so the agents keep running on the Macs that run the devices.

Run the container in your office, on the same LAN as those Macs. tapflow does not support running it on a cloud service such as fly.io or Railway ([Deployment options](/operate/deployment)).

## Prerequisites {#prerequisites}

| Requirement | Notes |
|---|---|
| A Linux server or NAS with Docker Compose | On the same LAN as the Macs that run the devices, and on whenever teammates test. |
| The Docker host's LAN address | Teammates open the dashboard at this address, and the agents connect to it. Use it in place of `192.168.x.x` below. |
| An email and a password | For the first Admin account. The password needs at least 8 characters. |
| tapflow on each Mac that runs devices | The agents run there ([Agents](/operate/agents)). |

## Start the relay {#start-the-relay}

Create a `docker-compose.yml`:

```yaml
services:
  relay:
    image: tapflow/tapflow:latest
    ports:
      - "4000:4000"
    environment:
      - TAPFLOW_RELAY_URL=http://192.168.x.x:4000
      - TAPFLOW_ADMIN_EMAIL=admin@yourteam.com
      - TAPFLOW_ADMIN_PASSWORD=${TAPFLOW_ADMIN_PASSWORD:-}
    volumes:
      - tapflow-data:/app/.tapflow/data
    restart: unless-stopped

volumes:
  tapflow-data:
    name: tapflow-data
```

Replace `192.168.x.x` with the host's LAN address and `admin@yourteam.com` with your email, and export `TAPFLOW_ADMIN_PASSWORD` in your shell with a password of at least 8 characters. To keep the relay on the same version as tapflow on the Macs, use a version tag instead of `latest` ([Image and tags](#get-the-image)). Then start the container:

```sh
docker compose up -d
```

Open `http://192.168.x.x:4000` and sign in with that email and password. If the page does not open, read `docker compose logs relay`. On a new install without the password, the relay stops with a message naming the missing variable, and Docker keeps restarting it. Then [connect the agents](#connect-agents).

What the Compose file sets:

- **The volume.** The relay keeps its database (accounts, tokens, apps, builds), uploaded files, the key that signs logins and an optional `.env` in `/app/.tapflow/data`. The `tapflow-data` volume keeps them when the container is replaced, for example by `docker compose down` and `up`, or by an image update. With neither a named volume nor a host directory such as `./data` mounted there, the relay starts with no builds, accounts or tokens after `docker compose down` and `up`.
- **`TAPFLOW_RELAY_URL`.** The relay's own address (`relay.url`), here the `http://` address teammates type in the browser. The relay puts it in the links it emails, such as invitations and password resets. Without it those links point to `http://localhost:4000`, which opens the recipient's own computer. Set it as an environment variable: a `tapflow.config.json` in the volume is not read.
- **`TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD`.** In a container, the browser cannot create the first Admin account, so the relay creates it from these variables as it starts, on an install with no Admin yet. Once the account exists, the relay ignores both, so you can unset the password in your shell or remove both lines. Do not write the password itself into the Compose file, where anyone who can read the file has it.

Docker reads the environment variables when it creates the container. After changing a variable, run `docker compose up -d`, because `docker restart` keeps the old values. Compose also takes `TAPFLOW_ADMIN_PASSWORD` from a `.env` file beside `docker-compose.yml`. How the relay treats the two variables is in [Configuration](/reference/configuration#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email).

### Keep the password in the relay's own .env {#admin-password-env}

To keep the password out of your shell and the Compose file, put both variables in the `.env` the relay reads from its data volume (`/app/.tapflow/data/.env` in the container).

1. Remove the `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD` lines from `environment:`, then run `docker compose up -d`. A variable Compose sets, even to an empty value, wins over the file. With neither variable, the relay starts with no account. If an earlier attempt left `TAPFLOW_ADMIN_*` lines in the volume's `.env`, the relay creates that account in this step and ignores the lines you add later; remove them before `docker compose up -d`, without starting the relay:

   ```sh
   docker compose run --rm relay sed -i '/^TAPFLOW_ADMIN_/d' /app/.tapflow/data/.env
   ```

2. Add the lines from inside the container, so the file belongs to the container's user (`node`) and only that user can read it. The command sets the file's mode to `600` before anything is written, and appends to a file that already exists, such as one holding SMTP settings. Type the two lines with your own email, and your own password of at least 8 characters between the quotes, then press Ctrl+D:

   ```sh
   docker compose exec relay sh -c 'umask 077 && touch /app/.tapflow/data/.env && chmod 600 /app/.tapflow/data/.env && echo >> /app/.tapflow/data/.env && cat >> /app/.tapflow/data/.env'
   ```

   ```ini
   TAPFLOW_ADMIN_EMAIL=admin@yourteam.com
   TAPFLOW_ADMIN_PASSWORD=''
   ```

   Keep the quotes: without them, everything from a `#` on is dropped as a comment. A single quote inside the password ends the value early, so choose a password without one.

3. Run `docker compose restart relay`. The relay reads the file as it starts and creates the account; `docker compose logs relay` shows `Created the first admin account for admin@yourteam.com from the environment.`

The relay skips a file that `node` cannot read, without saying it could not read it. A file other users can read still works, with a warning at every start:

```text
/app/.tapflow/data/.env is readable by other users (mode 644). Run: chmod 600 /app/.tapflow/data/.env
```

Once the account exists, the relay ignores both lines, so you can delete them from the file.

## Back up the volume {#data-volume}

Stop the relay so the database is not changing, archive the volume, and start the relay again:

```sh
docker compose stop relay
docker run --rm -v tapflow-data:/data -v "$PWD":/backup alpine tar czf /backup/tapflow-data.tgz -C /data .
docker compose start relay
```

If you mount a host directory such as `./data` instead of the volume, back up that directory. What each file holds, and how to restore, is in [Backups & uptime](/operate/relay-operations#backup).

## Connect the agents {#connect-agents}

As an Admin, open **Settings → Tokens** in the dashboard and create an Agent-type token (scope `agent`). The relay accepts it only while its owner is an Admin. On each Mac that runs devices, start an agent with the host's address and the token:

```sh
tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
```

## Image and tags {#get-the-image}

The image is on Docker Hub as `tapflow/tapflow` and on the GitHub Container Registry as `ghcr.io/jo-duchan/tapflow`, for `linux/amd64` and `linux/arm64`. Both registries receive the same build, so a tag names the same image on either. Docker Hub limits anonymous pulls per IP address. If a CI runner or an office network that shares one address hits the limit, pull from GHCR instead.

| Tag | Points to |
|---|---|
| `latest` | The newest release |
| `0.33.0` | That release only |
| `0.33` | The newest `0.33.x` patch, moving as patches come out |
| `edge` | The main branch |

The relay does not check which version an agent runs, so keep the image on the same version as tapflow on the Macs, and upgrade them together ([Upgrade](/operate/relay-operations#upgrade)).

## A tunnel or proxy next to the container {#tunnel-or-proxy}

The image starts no tunnel, even with a `tunnel` setting. Run a tunnel or proxy beside the container instead.

A tunnel or proxy in its own network namespace reaches the relay from outside the container, whether it runs on another host or on the Docker host through the published port. The relay asks its visitors to sign in as usual. If the proxy changes the `Host` header, set `TAPFLOW_RELAY_URL` to the address browsers use through the proxy. Without it, the relay refuses requests from the dashboard that change something, such as saving a setting. Keep the agents' `--relay` on the LAN address.

::: warning A sidecar in the container's network namespace can skip sign-in
A tunnel or proxy that shares the container's network namespace, such as a sidecar with `network_mode: service:relay`, reaches the relay over loopback. If it forwards to the relay's own port, `4000` here, the relay does not ask its visitors to sign in, so anyone who reaches the dashboard through it is let in. Joining the same Compose network is not sharing the namespace. Set `TAPFLOW_TUNNEL_PORT` on the container, `4001` for example, and have the sidecar forward to that port. The relay then asks every connection on that port to sign in.
:::

## Related {#related}

- [Deployment options](/operate/deployment): where the relay and the agents run
- [Configuration](/reference/configuration#environment-variable-overrides): environment variables that override the configuration
- [Backups & uptime](/operate/relay-operations): restoring the data and upgrading
