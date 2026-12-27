---
title: Backups & uptime
description: "Back up the relay's data directory so you can restore it on another host or go back after an upgrade (Litestream for the SQLite database), upgrade tapflow, and keep the relay running with PM2 on a Mac or systemd on Linux."
---

# Backups & uptime

The relay keeps every account, token, build and run record in one data directory. Back it up, and you can restore the relay on another host or go back after an upgrade. To have the relay start again on its own after a reboot or a crash, run it under PM2 on a Mac or systemd on Linux.

## Backup {#backup}

The data directory is `~/.tapflow/data` on a default install. If an earlier version of tapflow made the install inside another directory, such as an app repository, the data directory is `<install>/.tapflow/data` ([Which install a command uses](/operate/configure#which-install-a-command-uses)), and `TAPFLOW_DATA_DIR` or `local.dataDir` moves it elsewhere. To be sure, read the `Data  →` line that `tapflow start` and `tapflow relay start` print. In Docker it is the volume ([Deploy with Docker](/operate/docker#data-volume)).

Back the directory up before an OS upgrade, a tapflow upgrade or a move to another host. Either stop the relay and copy the whole directory, or replicate the database with Litestream while the relay runs ([below](#recommended-litestream-for-sqlite)) and back up the other files separately.

| Path in the data directory | Contents |
|---|---|
| `tapflow.db`, `tapflow.db-wal`, `tapflow.db-shm` | The SQLite database: accounts, tokens, apps, builds, sessions, comments, flow runs and settings. Keep the three files together. |
| `uploads/` | Uploaded builds, comment images, profile pictures and the team logo. |
| `recordings/` | Session recordings. Each one expires 72 hours after it is uploaded. The relay deletes the file in its next daily cleanup, or at once when someone tries to download it after it expired. |
| `run-screenshots/` | Screenshots in flow run records: the screen a flow failed on, and a passed flow's last screen. |
| `run-videos/` | Flow run videos. They are large and deleted by the retention policy, so backing them up is optional. |
| `tls/` | With a [certificate from your DNS account](/operate/https#dns-auto-issue): the Let's Encrypt account and the certificate. Without it, the relay gets a new certificate at the next start. An [existing certificate](/operate/https#import-cert) is not here. |
| `.env` | Secrets you added, such as a DNS provider's token, the SMTP password, the tunnel secret or webhook secrets. |
| `jwt-secret` | The key that signs dashboard logins, when `JWT_SECRET` is not set. Without it, everyone signs in again. Agent-type tokens (scope `agent`) and API-type tokens (`view, builds:write`) keep working. |

Back up these outside the data directory too:

- `tapflow.config.json` in the install directory (`~/.tapflow` by default), which holds the port, the tunnel, HTTPS and the other settings.
- Secrets you keep elsewhere, such as `/etc/tapflow/relay.env` in the [systemd setup](#systemd-linux-relay-server).
- The certificate and key files of an [existing certificate](/operate/https#import-cert).

### Restore {#restore}

Restore the database and the files from the same backup, then start the relay. When they come from different times, the relay deletes recordings and run videos the database has no record of, and marks run videos whose file is missing as no longer kept. If you restore without `run-videos/`, every video is marked as no longer kept.

### Recommended: Litestream for SQLite {#recommended-litestream-for-sqlite}

[Litestream](https://litestream.io/) copies each change to the SQLite database to object storage, such as AWS S3, Cloudflare R2, Backblaze B2 or any S3-compatible service, while the relay runs. Install and run it yourself: tapflow does not include or supervise it. It covers the database only, so back up the other files with your usual file backup.

Install Litestream on the relay host. On a Mac:

```sh
brew install litestream
```

On Linux, install the release binary for your architecture from Litestream's releases page.

Create `litestream.yml` with the absolute path of the database:

```yaml
dbs:
  - path: /Users/you/.tapflow/data/tapflow.db
    replicas:
      - type: s3
        bucket: YOUR_BUCKET
        path: tapflow/relay/tapflow.db
        endpoint: YOUR_S3_ENDPOINT
```

Set the credentials your storage provider needs, as Litestream's documentation describes, then run Litestream alongside the relay:

```sh
litestream replicate -config litestream.yml
```

To restore on a new host:

1. Work out the data directory: `~/.tapflow/data` by default, or the path in `TAPFLOW_DATA_DIR` or `local.dataDir` if you moved it ([Backup](#backup)). Do not start tapflow on the new host to find it: the first start creates a new, empty database there.
2. Restore the database into it:

   ```sh
   DATA_DIR=/Users/you/.tapflow/data
   litestream restore -config litestream.yml "$DATA_DIR/tapflow.db"
   ```

3. Check that `tapflow.db` is now in the data directory.
4. Restore the other files into the same directory from your latest file backup, leaving out `tapflow.db`, `tapflow.db-wal` and `tapflow.db-shm`, which would overwrite the database you just restored. Litestream restores the newest database, so run videos added after that file backup are marked as no longer kept ([Restore](#restore)).
5. Start the relay.

## Upgrade {#upgrade}

On the first start after an upgrade, the relay updates its database to the new version. tapflow cannot undo that, and an older version is not made to work with the updated database. Back up the data directory first: to go back, restore that backup, not a newer Litestream copy.

With tapflow installed from npm:

1. Stop the relay and the agents: Ctrl+C, `pm2 stop relay` and `pm2 stop agent` under PM2, or `sudo systemctl stop tapflow-relay` under systemd.
2. Install the new version on the relay host and on every computer that runs an agent: `npm update -g tapflow`. With npm 12 or later, run [the install command that allows the scripts](/troubleshooting/install-and-agents#install-scripts-blocked) instead, or the relay does not start and iOS simulators do not work properly after the upgrade. The relay does not check which version an agent runs, so upgrade all of them together.
3. On each of those hosts, run `tapflow migrate`. It lists the migrations that install still needs, such as moving an older `.tapflow-data/` directory or updating the iOS network filter, and runs them ([CLI reference](/reference/cli#tapflow-migrate)). If it moves the data directory, also update settings that point at the old path, such as `TAPFLOW_DATA_DIR` or the database path in `litestream.yml`. Under [systemd](#systemd-linux-relay-server), run it as the service user, which can write to `/var/lib/tapflow`: `sudo -u tapflow env TAPFLOW_HOME=/var/lib/tapflow tapflow migrate`.
4. Start the relay, then the agents: `pm2 start relay` and then `pm2 start agent`, if you added one, under PM2, or `sudo systemctl start tapflow-relay` under systemd.

With Docker, back up the volume ([Deploy with Docker](/operate/docker#data-volume)), then change the image tag in the Compose file if you pinned a version, and run `docker compose pull` and `docker compose up -d`. You do not run `tapflow migrate` in the container: the relay updates its database as it starts. Upgrade the agents to the same version.

## PM2 on a Mac {#pm2-keeping-the-relay-mac-always-on}

[PM2](https://pm2.keymetrics.io/) restarts the relay after a crash and after the Mac restarts, and keeps its logs.

Run the commands below from your home directory to use the default install in `~/.tapflow`, or set `TAPFLOW_HOME` to another install directory. PM2 runs tapflow in the directory you start it from, and a directory with its own `tapflow.config.json` would become the install instead ([Which install a command uses](/operate/configure#which-install-a-command-uses)). On the relay host:

```sh
npm install -g pm2 tapflow
pm2 start tapflow --name relay -- relay start
pm2 save
pm2 startup
```

With npm 12 or later, [allow tapflow's install scripts](/troubleshooting/install-and-agents#install-scripts-blocked) in the first command, or the relay does not start.

`pm2 startup` prints a command that registers PM2 to start with the Mac. Run that command too.

`relay start` starts the relay only. If the same Mac runs devices, add an agent as its own process, from the same directory:

```sh
pm2 start tapflow --name agent -- agent start
pm2 save
```

To run Litestream under PM2 as well, keep it a separate process, so each restarts on its own:

```sh
pm2 start litestream --name relay-backup -- replicate -config litestream.yml
pm2 save
```

To upgrade, follow [Upgrade](#upgrade).

## systemd on Linux {#systemd-linux-relay-server}

systemd starts the relay at boot, restarts it after a crash and writes its logs to journald. Install tapflow globally first:

```sh
npm install -g tapflow
```

With npm 12 or later, [allow tapflow's install scripts](/troubleshooting/install-and-agents#install-scripts-blocked) in this command, or the relay does not start.

Create a dedicated user with its home at `/var/lib/tapflow`. The unit below sets `TAPFLOW_HOME` to the same path, which makes it the install directory:

```sh
sudo useradd --system --create-home --home-dir /var/lib/tapflow --shell /usr/sbin/nologin tapflow
sudo mkdir -p /etc/tapflow
```

Put the relay's environment, including its secrets, in `/etc/tapflow/relay.env`:

```ini
JWT_SECRET=YOUR_JWT_SECRET
```

Generate `JWT_SECRET` with `openssl rand -hex 32` ([JWT_SECRET](/operate/configure#jwt-secret)), then make the file readable only by root:

```sh
sudo chmod 600 /etc/tapflow/relay.env
```

Where the data goes depends on the server:

- **A new server**: the relay keeps its data in `/var/lib/tapflow/data` and creates it on the first start. Do not create `/var/lib/tapflow/.tapflow/data`: inside the install directory, the relay uses that directory whenever it exists, even empty.
- **A server set up with an older version of tapflow**, which keeps its data in `/var/lib/tapflow/.tapflow/data`: add `TAPFLOW_DATA_DIR=/var/lib/tapflow/.tapflow/data` to `relay.env`, so the data stays where it is.

Create `/etc/systemd/system/tapflow-relay.service`:

```ini
[Unit]
Description=tapflow relay
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=tapflow
Group=tapflow
WorkingDirectory=/var/lib/tapflow
Environment=TAPFLOW_HOME=/var/lib/tapflow
EnvironmentFile=/etc/tapflow/relay.env
ExecStart=/usr/bin/env tapflow relay start
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/tapflow

[Install]
WantedBy=multi-user.target
```

What the unit's settings mean:

- **Read-only filesystem.** The hardening directives make the filesystem read-only except for `/var/lib/tapflow`, which holds the data directory. If you move the data directory with `TAPFLOW_DATA_DIR`, add the new path to `ReadWritePaths` too.
- **`ProtectHome=true`.** It hides `/home`, `/root` and `/run/user` from the service, and `ReadWritePaths` cannot open a path inside them again. Keep the data directory outside them, or use `ProtectHome=read-only`.
- **`TAPFLOW_HOME`.** It makes `/var/lib/tapflow` the install directory, so put `tapflow.config.json` there to change the port or other settings. Set the same variable in your shell when you run `tapflow` commands by hand. Without it, they use the default install in your home directory.

Before you enable the service, start the relay once inside the same sandbox, so a failure shows its message here instead of a restart loop. Use `systemd-run`, not `sudo -u tapflow`, which skips the sandbox. The command below matches the unit above; if you changed the unit's paths or protection settings, change them here too:

```sh
sudo systemd-run --pty --unit=tapflow-smoke \
  --property=User=tapflow --property=Group=tapflow \
  --property=WorkingDirectory=/var/lib/tapflow \
  --property=Environment=TAPFLOW_HOME=/var/lib/tapflow \
  --property=EnvironmentFile=/etc/tapflow/relay.env \
  --property=NoNewPrivileges=true --property=ProtectSystem=strict \
  --property=ProtectHome=true --property=PrivateTmp=true \
  --property=ReadWritePaths=/var/lib/tapflow \
  /usr/bin/env tapflow relay start
```

In another shell, check that the relay answers: request `/api/v1/auth/status` at the address on the `Relay  :` line that the command above printed. On the default plain-HTTP setup:

```sh
curl http://localhost:4000/api/v1/auth/status
```

A JSON reply means the relay is up. On a new server it is `{"initialized":false,"canInitialize":true}`: no Admin yet. Stop the test relay with Ctrl+C, then enable and start the service:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now tapflow-relay
sudo systemctl status tapflow-relay
```

On a new server, create the first Admin account on this host with `tapflow admin init` ([Create the first Admin account](/operate/deployment#first-account)).

View the logs with:

```sh
journalctl -u tapflow-relay -f
```

To upgrade, follow [Upgrade](#upgrade).

## Related {#related}

- [Deployment options](/operate/deployment): where the relay and the agents run
- [Configure tapflow](/operate/configure#what-lives-where): what lives in the install and data directories
- [CLI reference](/reference/cli): `tapflow migrate` and `tapflow admin init`
