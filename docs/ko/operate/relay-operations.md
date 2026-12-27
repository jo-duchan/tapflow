---
title: 백업과 상시 운영
description: "릴레이의 데이터 디렉터리를 백업해 다른 호스트에서 복원하거나 업그레이드 전 상태로 돌아가는 방법과 SQLite 데이터베이스에 Litestream을 사용하는 방법을 안내합니다. tapflow를 업그레이드하고 Mac에서는 PM2로, Linux에서는 systemd로 릴레이를 계속 실행하는 방법도 안내합니다."
---

# 백업과 상시 운영

릴레이는 모든 계정, 토큰, 빌드와 실행 기록을 하나의 데이터 디렉터리에 보관합니다. 디렉터리를 백업하면 다른 호스트에서 릴레이를 복원하거나 업그레이드 전 상태로 돌아갈 수 있습니다. 재부팅이나 비정상 종료 뒤 릴레이가 자동으로 다시 시작되게 하려면 Mac에서는 PM2로, Linux에서는 systemd로 실행하세요.

## 백업 {#backup}

<a id="백업"></a>

기본 설치의 데이터 디렉터리는 `~/.tapflow/data`입니다. 이전 버전의 tapflow로 앱 저장소 같은 다른 디렉터리 안에 설치했다면 데이터 디렉터리는 `<install>/.tapflow/data`이며([명령이 사용하는 설치 디렉터리](/ko/operate/configure#which-install-a-command-uses)) `TAPFLOW_DATA_DIR` 또는 `local.dataDir`로 위치를 옮길 수 있습니다. 정확한 위치를 확인하려면 `tapflow start`와 `tapflow relay start`가 출력하는 `Data  →` 줄을 확인하세요. Docker에서는 볼륨이 데이터 디렉터리입니다([Docker로 배포](/ko/operate/docker#data-volume)).

OS나 tapflow를 업그레이드하거나 다른 호스트로 옮기기 전에 디렉터리를 백업하세요. 백업 방법은 두 가지입니다.

- 릴레이를 중지한 뒤 디렉터리 전체를 복사합니다.
- 릴레이를 실행하는 동안 Litestream으로 데이터베이스를 복제하고([아래](#recommended-litestream-for-sqlite)) 나머지 파일은 따로 백업합니다.

| 데이터 디렉터리의 경로 | 내용 |
|---|---|
| `tapflow.db`, `tapflow.db-wal`, `tapflow.db-shm` | SQLite 데이터베이스입니다. 계정, 토큰, 앱, 빌드, 세션, 댓글, 플로우 실행 기록과 설정이 들어 있습니다. 세 파일을 함께 보관하세요. |
| `uploads/` | 업로드한 빌드, 댓글 이미지, 아바타와 팀 로고입니다. |
| `recordings/` | 세션 녹화입니다. 각 녹화는 업로드한 지 72시간이 지나면 만료됩니다. 파일은 릴레이가 하루에 한 번 정리할 때 삭제하며 만료된 뒤 누군가 다운로드하려 하면 그때 바로 삭제합니다. |
| `run-screenshots/` | 플로우 실행 기록의 스크린샷입니다. 플로우가 실패한 화면과 통과한 플로우의 마지막 화면이 들어 있습니다. |
| `run-videos/` | 플로우 실행 영상입니다. 크기가 크고 보관 정책에 따라 삭제되므로 백업은 선택 사항입니다. |
| `tls/` | [DNS 계정에서 발급받은 인증서](/ko/operate/https#dns-auto-issue)를 사용하는 경우 Let's Encrypt 계정과 인증서가 들어 있습니다. 이 디렉터리가 없으면 릴레이는 다음 시작 시 새 인증서를 발급받습니다. [기존 인증서](/ko/operate/https#import-cert)는 여기에 없습니다. |
| `.env` | DNS 공급자 토큰, SMTP 비밀번호, 터널 시크릿, 웹훅 시크릿 등 추가한 시크릿이 들어 있습니다. |
| `jwt-secret` | `JWT_SECRET`이 설정되지 않은 경우 대시보드 로그인에 서명하는 키입니다. 이 파일이 없으면 모든 사용자가 다시 로그인해야 합니다. **Agent** 유형 토큰(스코프 `agent`)과 API 유형 토큰(스코프 `view, builds:write`)은 계속 작동합니다. |

데이터 디렉터리 밖에 있는 다음 항목도 백업하세요.

- 설치 디렉터리의 `tapflow.config.json`. 기본 위치는 `~/.tapflow`이며 포트, 터널, HTTPS와 그 밖의 설정이 들어 있습니다.
- [systemd 설정](#systemd-linux-relay-server)의 `/etc/tapflow/relay.env`처럼 다른 곳에 보관하는 시크릿.
- [기존 인증서](/ko/operate/https#import-cert)의 인증서와 키 파일.

### 복원 {#restore}

같은 백업에서 데이터베이스와 파일을 복원한 뒤 릴레이를 시작하세요. 서로 다른 시점의 백업에서 복원하면 릴레이는 시작할 때 데이터베이스에 기록이 없는 녹화와 실행 영상을 삭제하고 파일이 없는 실행 영상은 더 이상 보관하지 않는 것으로 표시합니다. `run-videos/` 없이 복원하면 모든 영상이 더 이상 보관되지 않는 것으로 표시됩니다.

### SQLite에 Litestream 사용(권장) {#recommended-litestream-for-sqlite}

<a id="권장-sqlite에는-litestream-사용"></a>

[Litestream](https://litestream.io/)은 릴레이가 실행되는 동안 SQLite 데이터베이스의 각 변경 사항을 AWS S3, Cloudflare R2, Backblaze B2 또는 S3 호환 서비스 같은 객체 스토리지에 복사합니다. tapflow에는 Litestream이 포함되어 있지 않고 tapflow가 관리하지도 않으므로 직접 설치하고 실행하세요. Litestream은 데이터베이스만 복사하므로 나머지 파일은 평소 사용하는 파일 백업 방식으로 백업하세요.

릴레이 호스트에 Litestream을 설치하세요. Mac에서는 다음 명령을 실행하세요.

```sh
brew install litestream
```

Linux에서는 Litestream의 릴리스 페이지에서 아키텍처에 맞는 릴리스 바이너리를 설치하세요.

데이터베이스의 절대 경로를 지정해 `litestream.yml`을 만드세요.

```yaml
dbs:
  - path: /Users/you/.tapflow/data/tapflow.db
    replicas:
      - type: s3
        bucket: YOUR_BUCKET
        path: tapflow/relay/tapflow.db
        endpoint: YOUR_S3_ENDPOINT
```

Litestream 문서에 따라 스토리지 공급자에게 필요한 자격 증명을 설정한 뒤 릴레이와 함께 Litestream을 실행하세요.

```sh
litestream replicate -config litestream.yml
```

새 호스트에서 복원하려면 다음 단계를 따르세요.

1. 데이터 디렉터리 위치를 정합니다. 기본은 `~/.tapflow/data`이고 옮겼다면 `TAPFLOW_DATA_DIR`이나 `local.dataDir`에 지정한 경로입니다([백업](#backup)). 새 호스트에서 위치를 보려고 tapflow를 시작하지 마세요. 처음 시작할 때 그 위치에 빈 데이터베이스가 새로 만들어집니다.
2. 데이터 디렉터리에 데이터베이스를 복원합니다.

   ```sh
   DATA_DIR=/Users/you/.tapflow/data
   litestream restore -config litestream.yml "$DATA_DIR/tapflow.db"
   ```

3. 데이터 디렉터리에 `tapflow.db`가 있는지 확인합니다.
4. 최신 파일 백업에서 나머지 파일을 같은 디렉터리에 복원합니다. `tapflow.db`, `tapflow.db-wal`, `tapflow.db-shm`은 방금 복원한 데이터베이스를 덮어쓰므로 제외합니다. Litestream은 최신 데이터베이스를 복원하므로 파일 백업 이후에 추가된 실행 영상은 더 이상 보관되지 않는 것으로 표시됩니다([복원](#restore)).
5. 릴레이를 시작합니다.

## 업그레이드 {#upgrade}

업그레이드 후 처음 시작할 때 릴레이는 데이터베이스를 새 버전으로 업데이트합니다. tapflow는 이 작업을 되돌릴 수 없으며 이전 버전은 업데이트된 데이터베이스를 지원하지 않습니다. 먼저 데이터 디렉터리를 백업하세요. 이전 상태로 돌아가려면 업그레이드 뒤에 만들어진 Litestream 복사본이 아니라 이 백업을 복원해야 합니다.

npm으로 tapflow를 설치했다면 다음 단계를 따르세요.

1. 릴레이와 에이전트를 중지합니다. Ctrl+C를 누르거나 PM2에서는 `pm2 stop relay`와 `pm2 stop agent`를 실행하고 systemd에서는 `sudo systemctl stop tapflow-relay`를 실행합니다.
2. 릴레이 호스트와 에이전트를 실행하는 모든 컴퓨터에 새 버전을 설치합니다. `npm update -g tapflow`를 실행합니다. npm 12 이상에서는 대신 [스크립트를 허용하는 설치 명령](/ko/troubleshooting/install-and-agents#install-scripts-blocked)을 실행하세요. 그러지 않으면 업그레이드한 뒤 릴레이가 시작되지 않고 iOS 시뮬레이터가 제대로 동작하지 않습니다. 릴레이는 에이전트가 실행하는 버전을 확인하지 않으므로 모두 함께 업그레이드합니다.
3. 각 호스트에서 `tapflow migrate`를 실행합니다. 이 명령은 이전 `.tapflow-data/` 디렉터리를 옮기거나 iOS 네트워크 필터를 업데이트하는 등 설치에 필요한 마이그레이션을 나열하고 실행합니다([CLI 레퍼런스](/ko/reference/cli#tapflow-migrate)). 데이터 디렉터리가 옮겨졌다면 `TAPFLOW_DATA_DIR`이나 `litestream.yml`의 데이터베이스 경로처럼 예전 경로를 가리키는 설정도 바꾸세요. [systemd](#systemd-linux-relay-server)로 운영한다면 `/var/lib/tapflow`에 쓸 수 있는 서비스 사용자로 `sudo -u tapflow env TAPFLOW_HOME=/var/lib/tapflow tapflow migrate`를 실행합니다.
4. 릴레이를 시작한 뒤 에이전트를 시작합니다. PM2에서는 `pm2 start relay`를 실행한 뒤 에이전트를 추가했다면 `pm2 start agent`를 실행합니다. systemd에서는 `sudo systemctl start tapflow-relay`를 실행합니다.

Docker를 사용한다면 볼륨을 백업한 뒤([Docker로 배포](/ko/operate/docker#data-volume)) 버전 태그를 고정했다면 Compose 파일의 태그를 바꾸고 `docker compose pull`과 `docker compose up -d`를 실행하세요. 컨테이너에서는 `tapflow migrate`를 실행하지 않습니다. 릴레이가 시작하면서 데이터베이스를 업데이트합니다. 에이전트도 같은 버전으로 업그레이드하세요.

## Mac에서 PM2 사용 {#pm2-keeping-the-relay-mac-always-on}

<a id="pm2-릴레이-mac-상시-운영"></a>

[PM2](https://pm2.keymetrics.io/)는 충돌 후와 Mac이 다시 시작된 후 릴레이를 다시 시작하고 로그를 보관합니다.

`~/.tapflow`의 기본 설치를 사용하려면 홈 디렉터리에서 아래 명령을 실행하세요. 다른 설치를 사용하려면 `TAPFLOW_HOME`에 그 설치 디렉터리를 지정하세요. PM2는 시작한 디렉터리에서 tapflow를 실행합니다. 그 디렉터리에 별도의 `tapflow.config.json`이 있으면 그곳이 설치 디렉터리가 됩니다([명령이 사용하는 설치 디렉터리](/ko/operate/configure#which-install-a-command-uses)). 릴레이 호스트에서 다음 명령을 실행하세요.

```sh
npm install -g pm2 tapflow
pm2 start tapflow --name relay -- relay start
pm2 save
pm2 startup
```

npm 12 이상에서는 첫 번째 명령에 [tapflow의 설치 스크립트를 허용하는 옵션](/ko/troubleshooting/install-and-agents#install-scripts-blocked)을 추가하세요. 추가하지 않으면 릴레이가 시작되지 않습니다.

`pm2 startup`은 Mac이 시작될 때 PM2도 시작하도록 등록하는 명령을 출력합니다. 그 명령도 실행하세요.

`relay start`는 릴레이만 시작합니다. 같은 Mac에서 기기도 실행한다면 같은 디렉터리에서 에이전트를 별도 프로세스로 추가하세요.

```sh
pm2 start tapflow --name agent -- agent start
pm2 save
```

Litestream도 PM2로 실행하려면 별도 프로세스로 추가하세요. 그래야 각각 따로 다시 시작됩니다.

```sh
pm2 start litestream --name relay-backup -- replicate -config litestream.yml
pm2 save
```

업그레이드하려면 [업그레이드](#upgrade)를 따르세요.

## Linux에서 systemd 사용 {#systemd-linux-relay-server}

<a id="systemd-linux-릴레이-서버"></a>

systemd는 부팅할 때 릴레이를 시작하고 비정상 종료되면 다시 시작하며 로그를 journald에 기록합니다. 먼저 tapflow를 전역으로 설치하세요.

```sh
npm install -g tapflow
```

npm 12 이상에서는 이 명령에 [tapflow의 설치 스크립트를 허용하는 옵션](/ko/troubleshooting/install-and-agents#install-scripts-blocked)을 추가하세요. 추가하지 않으면 릴레이가 시작되지 않습니다.

홈 디렉터리가 `/var/lib/tapflow`인 전용 계정을 만드세요. 아래 유닛은 `TAPFLOW_HOME`을 같은 경로로 설정해 이 경로를 설치 디렉터리로 사용합니다.

```sh
sudo useradd --system --create-home --home-dir /var/lib/tapflow --shell /usr/sbin/nologin tapflow
sudo mkdir -p /etc/tapflow
```

시크릿을 포함한 릴레이 환경 변수를 `/etc/tapflow/relay.env`에 넣으세요.

```ini
JWT_SECRET=YOUR_JWT_SECRET
```

`openssl rand -hex 32`로 `JWT_SECRET`을 생성한 뒤([JWT_SECRET](/ko/operate/configure#jwt-secret)) root만 파일을 읽을 수 있도록 설정하세요.

```sh
sudo chmod 600 /etc/tapflow/relay.env
```

데이터 저장 위치는 서버에 따라 다릅니다.

- **새 서버**: 릴레이는 데이터를 `/var/lib/tapflow/data`에 보관하며 처음 시작할 때 디렉터리를 만듭니다. `/var/lib/tapflow/.tapflow/data`는 만들지 마세요. 설치 디렉터리 안에 이 디렉터리가 있으면 비어 있어도 릴레이가 사용합니다.
- **이전 버전의 tapflow로 설정한 서버**: 데이터를 `/var/lib/tapflow/.tapflow/data`에 보관하는 서버라면 `relay.env`에 `TAPFLOW_DATA_DIR=/var/lib/tapflow/.tapflow/data`를 추가해 데이터 위치를 유지하세요.

`/etc/systemd/system/tapflow-relay.service`를 만드세요.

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

유닛의 각 설정이 하는 일은 다음과 같습니다.

- **읽기 전용 파일 시스템.** 보안 강화 지시문은 데이터 디렉터리가 있는 `/var/lib/tapflow`를 제외한 파일 시스템을 읽기 전용으로 만듭니다. `TAPFLOW_DATA_DIR`로 데이터 디렉터리를 옮긴다면 새 경로도 `ReadWritePaths`에 추가하세요.
- <strong>`ProtectHome=true`.</strong> `/home`, `/root`, `/run/user`를 서비스에서 숨기며 `ReadWritePaths`로도 그 안의 경로를 다시 열 수 없습니다. 데이터 디렉터리를 이 경로 밖에 두거나 `ProtectHome=read-only`를 사용하세요.
- <strong>`TAPFLOW_HOME`.</strong> `/var/lib/tapflow`를 설치 디렉터리로 지정하므로 포트나 다른 설정을 변경하려면 그곳에 `tapflow.config.json`을 두세요. `tapflow` 명령을 직접 실행할 때도 셸에서 같은 변수를 설정하세요. 설정하지 않으면 홈 디렉터리의 기본 설치를 사용합니다.

서비스를 활성화하기 전에 같은 샌드박스 안에서 릴레이를 한 번 시작하세요. 그래야 실패했을 때 재시작이 반복되는 대신 오류 메시지가 보입니다. 샌드박스를 건너뛰는 `sudo -u tapflow` 대신 `systemd-run`을 사용하세요. 아래 명령은 위 유닛과 일치합니다. 유닛의 경로나 보호 설정을 변경했다면 여기서도 변경하세요.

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

다른 셸에서 릴레이가 응답하는지 확인하세요. 위 명령이 출력한 `Relay  :` 줄의 주소에서 `/api/v1/auth/status`를 요청하세요. 기본 일반 HTTP 설정에서는 다음과 같습니다.

```sh
curl http://localhost:4000/api/v1/auth/status
```

JSON 응답이 오면 릴레이가 실행 중입니다. 새 서버라면 `{"initialized":false,"canInitialize":true}`이며 아직 Admin이 없다는 뜻입니다. Ctrl+C로 테스트 릴레이를 중지한 뒤 서비스를 활성화하고 시작하세요.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now tapflow-relay
sudo systemctl status tapflow-relay
```

새 서버라면 이 호스트에서 `tapflow admin init`으로 첫 Admin 계정을 만드세요([첫 Admin 계정 생성](/ko/operate/deployment#first-account)).

다음 명령으로 로그를 확인하세요.

```sh
journalctl -u tapflow-relay -f
```

업그레이드하려면 [업그레이드](#upgrade)를 따르세요.

## 관련 문서 {#related}

- [배포 방식 선택](/ko/operate/deployment): 릴레이와 에이전트를 실행할 위치를 안내합니다.
- [tapflow 설정](/ko/operate/configure#what-lives-where): 설치 디렉터리와 데이터 디렉터리의 내용을 안내합니다.
- [CLI 레퍼런스](/ko/reference/cli): `tapflow migrate`와 `tapflow admin init`을 안내합니다.
