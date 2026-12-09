---
title: Docker로 배포
description: "사무실에서 상시 가동하는 Linux 서버나 NAS에 공식 Docker 이미지로 릴레이를 실행합니다. Compose 파일과 데이터 볼륨, 이메일 링크에 쓸 주소, 첫 계정, 에이전트 연결, 이미지 태그를 안내합니다."
---

<a id="docker-compose-lan-서버"></a>

# Docker로 배포 {#docker-compose-lan-server}

공식 Docker 이미지를 사용하면 상시 가동하는 Linux 서버나 NAS에 Node.js나 tapflow를 설치하지 않고 릴레이를 실행할 수 있습니다. 이미지에는 릴레이와 대시보드만 들어 있으므로 에이전트는 그대로 기기를 실행하는 Mac에서 실행합니다.

컨테이너는 사무실에서 기기를 실행하는 Mac과 같은 LAN에 두세요. tapflow는 fly.io나 Railway 같은 클라우드 서비스에서 컨테이너를 실행하는 구성을 지원하지 않습니다([배포 방식 선택](/ko/operate/deployment)).

## 사전 조건 {#prerequisites}

| 요구 사항 | 설명 |
|---|---|
| Docker Compose가 설치된 Linux 서버 또는 NAS | 기기를 실행하는 Mac과 같은 LAN에 있어야 하며 팀원이 테스트할 때 켜져 있어야 합니다. |
| Docker 호스트의 LAN 주소 | 팀원은 이 주소에서 대시보드를 열고 에이전트도 이 주소에 연결합니다. 아래의 `192.168.x.x` 대신 사용하세요. |
| 이메일과 비밀번호 | 첫 Admin 계정에 사용합니다. 비밀번호는 최소 8자여야 합니다. |
| 기기를 실행하는 각 Mac에 설치된 tapflow | 각 Mac에서 에이전트를 실행합니다([에이전트 설정](/ko/operate/agents)). |

## 릴레이 시작 {#start-the-relay}

`docker-compose.yml`을 만드세요.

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

`192.168.x.x`를 호스트의 LAN 주소로, `admin@yourteam.com`을 이메일 주소로 바꾸고 셸에서 8자 이상의 비밀번호를 `TAPFLOW_ADMIN_PASSWORD`로 export하세요. 릴레이와 Mac에 설치된 tapflow의 버전을 같게 유지하려면 `latest` 대신 버전 태그를 사용하세요([아래](#get-the-image)). 그런 다음 컨테이너를 시작하세요.

```sh
docker compose up -d
```

`http://192.168.x.x:4000`을 열고 설정한 이메일과 비밀번호로 로그인하세요. 페이지가 열리지 않으면 `docker compose logs relay`를 확인하세요. 새로 설치할 때 비밀번호를 설정하지 않았다면 릴레이는 빠진 변수 이름을 출력하고 종료하며 Docker가 계속 재시작합니다. 로그인했다면 [에이전트를 연결하세요](#connect-agents).

Compose 파일에서 설정하는 항목은 다음과 같습니다.

- **볼륨.** 릴레이는 데이터베이스(계정, 토큰, 앱, 빌드)와 업로드한 파일, 로그인에 쓰는 서명 키, 선택 사항인 `.env`를 `/app/.tapflow/data`에 저장합니다. `docker compose down`과 `up`이나 이미지 업데이트로 컨테이너를 교체해도 데이터는 `tapflow-data` 볼륨에 남습니다. 이 볼륨도, `./data` 같은 호스트 디렉터리 마운트도 없으면 `docker compose down`과 `up`을 실행한 뒤 릴레이가 빌드와 계정, 토큰 없이 시작합니다.
- **`TAPFLOW_RELAY_URL`.** 팀원이 브라우저에 입력하는 릴레이 주소(`relay.url`)이며 여기서는 `http://` 주소입니다. 릴레이는 초대와 비밀번호 재설정처럼 이메일로 보내는 링크에 이 주소를 넣습니다. 이 값이 없으면 링크가 `http://localhost:4000`을 가리킵니다. 받는 사람이 링크를 열면 자기 컴퓨터에 접속합니다. 이 값은 환경 변수로 설정하세요. 볼륨에 넣은 `tapflow.config.json`은 읽지 않습니다.
- **`TAPFLOW_ADMIN_EMAIL`과 `TAPFLOW_ADMIN_PASSWORD`.** 컨테이너에서는 브라우저로 첫 Admin 계정을 만들 수 없습니다. 대신 Admin이 아직 없으면 릴레이가 시작할 때 이 두 값으로 계정을 만듭니다. 계정을 만든 뒤에는 릴레이가 두 값을 모두 무시하므로 셸에서 `TAPFLOW_ADMIN_PASSWORD`를 unset하거나 두 줄을 모두 삭제해도 됩니다. 비밀번호 자체를 Compose 파일에 적지 마세요. 파일을 읽을 수 있는 사람이면 누구나 알게 됩니다.

Docker는 컨테이너를 만들 때 환경 변수를 읽습니다. 변수를 바꾼 뒤에는 `docker compose up -d`를 실행하세요. `docker restart`는 이전 값을 유지합니다. Compose는 `docker-compose.yml` 옆의 `.env` 파일에서도 `TAPFLOW_ADMIN_PASSWORD`를 읽습니다. 릴레이가 두 변수를 어떻게 다루는지는 [설정 파일](/ko/reference/configuration#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email)에 있습니다.

### 비밀번호를 릴레이의 .env에 두기 {#admin-password-env}

비밀번호를 셸과 Compose 파일에 남기고 싶지 않으면 두 변수를 릴레이가 데이터 볼륨에서 읽는 `.env`(컨테이너 안의 `/app/.tapflow/data/.env`)에 넣으세요.

1. `environment:`에서 `TAPFLOW_ADMIN_EMAIL`과 `TAPFLOW_ADMIN_PASSWORD` 줄을 지우고 `docker compose up -d`를 실행합니다. Compose가 설정한 변수는 빈 값이라도 파일보다 우선합니다. 두 변수가 모두 없으면 릴레이는 계정 없이 시작합니다. 이전 시도에서 볼륨의 `.env`에 `TAPFLOW_ADMIN_*` 줄이 남아 있으면 이 단계에서 그 계정이 만들어지고 나중에 추가한 줄은 무시됩니다. `docker compose up -d` 전에 릴레이를 시작하지 않은 채 지우세요.

   ```sh
   docker compose run --rm relay sed -i '/^TAPFLOW_ADMIN_/d' /app/.tapflow/data/.env
   ```

2. 컨테이너 안에서 줄을 추가하세요. 그래야 파일이 컨테이너 사용자(`node`)의 것이 되고 그 사용자만 읽을 수 있습니다. 이 명령은 내용을 쓰기 전에 파일 권한을 `600`으로 바꿉니다. SMTP 설정이 들어 있는 파일처럼 이미 있는 파일에는 내용을 덧붙입니다. 아래 명령을 실행한 뒤 두 줄을 입력하고 Ctrl+D를 누르세요. 이메일은 본인 것으로, 비밀번호는 따옴표 안에 직접 정한 8자 이상의 값으로 쓰세요.

   ```sh
   docker compose exec relay sh -c 'umask 077 && touch /app/.tapflow/data/.env && chmod 600 /app/.tapflow/data/.env && echo >> /app/.tapflow/data/.env && cat >> /app/.tapflow/data/.env'
   ```

   ```ini
   TAPFLOW_ADMIN_EMAIL=admin@yourteam.com
   TAPFLOW_ADMIN_PASSWORD=''
   ```

   따옴표는 지우지 마세요. 따옴표가 없으면 `#`부터 뒤는 주석으로 처리되어 사라집니다. 비밀번호 안에 작은따옴표가 있으면 값이 그 자리에서 끝나므로 작은따옴표가 없는 비밀번호를 쓰세요.

3. `docker compose restart relay`를 실행합니다. 릴레이가 시작하면서 파일을 읽고 계정을 만듭니다. `docker compose logs relay`에 `Created the first admin account for admin@yourteam.com from the environment.`가 나옵니다.

`node`가 읽을 수 없는 파일은 릴레이가 읽지 못했다는 말 없이 건너뜁니다. 다른 사용자도 읽을 수 있는 파일은 그대로 쓰지만 시작할 때마다 경고가 나옵니다.

```text
/app/.tapflow/data/.env is readable by other users (mode 644). Run: chmod 600 /app/.tapflow/data/.env
```

계정을 만든 뒤에는 릴레이가 두 줄을 무시하므로 파일에서 지워도 됩니다.

## 볼륨 백업 {#data-volume}

데이터베이스가 변경되지 않도록 릴레이를 중지하고 볼륨을 압축 파일로 저장한 뒤 릴레이를 다시 시작하세요.

```sh
docker compose stop relay
docker run --rm -v tapflow-data:/data -v "$PWD":/backup alpine tar czf /backup/tapflow-data.tgz -C /data .
docker compose start relay
```

볼륨 대신 `./data` 같은 호스트 디렉터리를 마운트했다면 그 디렉터리를 백업하세요. 각 파일에 들어 있는 내용과 복원 방법은 [백업과 상시 운영](/ko/operate/relay-operations#backup)에서 안내합니다.

## 에이전트 연결 {#connect-agents}

Admin 계정으로 대시보드의 **Settings → Tokens**를 열고 **Agent** 유형 토큰(스코프 `agent`)을 만드세요. 릴레이는 토큰 소유자가 Admin인 동안에만 이 토큰을 받습니다. 기기를 실행하는 각 Mac에서 Docker 호스트의 주소와 토큰을 지정해 에이전트를 시작하세요.

```sh
tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
```

## 이미지와 태그 {#get-the-image}

이미지는 Docker Hub의 `tapflow/tapflow`와 GitHub Container Registry의 `ghcr.io/jo-duchan/tapflow`에서 `linux/amd64`와 `linux/arm64`용으로 제공됩니다. 두 레지스트리에는 같은 빌드가 올라가므로 같은 태그는 어느 쪽에서든 같은 이미지를 가리킵니다. Docker Hub는 IP 주소별로 익명 pull을 제한합니다. CI 러너나 주소 하나를 공유하는 사무실 네트워크가 제한에 걸리면 GHCR에서 pull하세요.

| 태그 | 가리키는 이미지 |
|---|---|
| `latest` | 최신 릴리스 |
| `0.33.0` | 그 릴리스만 |
| `0.33` | 최신 `0.33.x` 패치이며 새 패치가 나오면 변경됨 |
| `edge` | main 브랜치 |

릴레이는 에이전트 버전을 확인하지 않으므로 이미지와 Mac에 설치된 tapflow의 버전을 같게 유지하고 함께 업그레이드하세요([업그레이드](/ko/operate/relay-operations#upgrade)).

## 컨테이너와 함께 쓰는 터널이나 프록시 {#tunnel-or-proxy}

이미지는 `tunnel` 설정이 있어도 터널을 시작하지 않습니다. 터널이나 프록시는 컨테이너와 따로 실행하세요.

컨테이너와 네트워크 네임스페이스를 공유하지 않는 터널이나 프록시는 다른 호스트에서 실행하든 Docker 호스트의 공개 포트로 접속하든 컨테이너 밖에서 접속합니다. 그래서 릴레이가 평소처럼 로그인을 요청합니다. 프록시가 `Host` 헤더를 변경한다면 브라우저가 프록시를 거쳐 여는 주소로 `TAPFLOW_RELAY_URL`을 설정하세요. 이 설정이 없으면 릴레이는 설정 저장처럼 대시보드에서 무언가를 바꾸는 요청을 거부합니다. 에이전트의 `--relay`는 LAN 주소 그대로 두세요.

::: warning 컨테이너 네트워크를 공유하는 사이드카는 로그인을 건너뛸 수 있습니다
`network_mode: service:relay`를 사용하는 사이드카처럼 컨테이너의 네트워크 네임스페이스를 공유하는 터널이나 프록시는 루프백으로 릴레이에 접속합니다. 릴레이 자체 포트(여기서는 `4000`)로 전달하면 릴레이가 접속자에게 로그인을 요청하지 않으므로 이를 거쳐 들어오는 사람은 누구나 로그인 없이 대시보드에 접속합니다. 같은 Compose 네트워크에 참여하는 것은 네임스페이스를 공유하는 것과 다릅니다. 컨테이너에 `TAPFLOW_TUNNEL_PORT`(예: `4001`)를 설정하고 사이드카가 그 포트로 전달하도록 하세요. 그러면 릴레이는 그 포트의 모든 연결에 로그인을 요청합니다.
:::

## 관련 문서 {#related}

- [배포 방식 선택](/ko/operate/deployment): 릴레이와 에이전트를 실행할 곳을 안내합니다.
- [설정 파일](/ko/reference/configuration#환경변수-오버라이드): 설정을 덮어쓰는 환경 변수를 안내합니다.
- [백업과 상시 운영](/ko/operate/relay-operations): 데이터 복원과 업그레이드를 안내합니다.
