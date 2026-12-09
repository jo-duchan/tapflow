---
title: 배포 방식 선택
description: "릴레이를 실행할 곳과 기기를 실행할 Mac을 선택합니다. Mac 한 대에서 둘 다 실행하거나 별도 호스트에서 릴레이를 실행하고 각 Mac에서 에이전트를 실행하거나 Docker에서 릴레이를 실행할 수 있습니다. 첫 Admin 계정을 만들고 같은 네트워크의 팀원이 대시보드를 여는 방법도 안내합니다."
---

<a id="릴레이-배포"></a>

# 배포 방식 선택

릴레이를 실행할 곳과 기기를 실행할 Mac을 선택하세요. 가장 간단한 구성은 Mac 한 대에서 둘 다 실행하는 것입니다. 명령 하나로 시작할 수 있습니다.

어떤 구성을 선택하든 릴레이는 기기를 실행하는 Mac과 같은 LAN에 두세요. 그렇지 않으면 팀원이 시뮬레이터나 에뮬레이터를 조작할 때 반응과 화면이 느려질 수 있습니다. fly.io나 Railway 같은 클라우드 서비스에서 릴레이를 실행하는 구성은 지원하지 않습니다.

## 구성 선택 {#choose-a-setup}

<a id="배포-시나리오"></a>

| 구성 | 선택 기준 | 시작 명령 |
|---|---|---|
| [Mac 한 대](#local-single-mac) | 기기를 실행하는 Mac에서 릴레이도 실행할 수 있을 때 | `tapflow start` |
| [별도 릴레이](#team-separate-relay-server) | 여러 Mac에서 기기를 실행하거나 상시 가동하는 Mac 또는 Linux 호스트에 릴레이를 두려고 할 때 | `tapflow relay start`를 실행한 뒤 각 Mac에서 `tapflow agent start` 실행 |
| [Docker로 실행](#relay-in-docker) | Linux 서버나 NAS의 컨테이너에 릴레이를 두려고 할 때 | `docker compose up -d` |

구성을 선택할 때 두 가지 제한 사항을 살펴보세요. 사무실 밖 팀원을 위해 rathole 터널을 쓰려면 릴레이 호스트가 Mac이어야 합니다([외부 접속](/ko/operate/external-access)). Docker 이미지는 터널이나 프록시를 시작하지 않으므로 터널이나 프록시는 컨테이너와 따로 실행해야 합니다([Docker로 배포](/ko/operate/docker#tunnel-or-proxy)). 어떤 구성이든 릴레이를 [HTTPS](/ko/operate/https)로 제공하면 팀원이 더 부드러운 스트림을 받습니다.

## Mac 한 대 {#local-single-mac}

<a id="로컬-운영-mac-한-대"></a>

릴레이와 에이전트를 같은 Mac에서 실행합니다.

```sh
tapflow start
```

배너에 릴레이 주소 `http://localhost:4000`이 표시됩니다. 이 Mac에서 첫 Admin 계정을 만든 뒤([아래](#first-account)) 팀원을 초대하세요([아래](#internal-access-same-network)). [빠른 시작](/ko/get-started/quick-start)에서는 설치부터 기기를 처음 조작하기까지 이 구성을 안내합니다.

## 별도 릴레이 {#team-separate-relay-server}

<a id="팀-운영-릴레이-서버-분리"></a>

릴레이는 항상 켜 두는 호스트 한 대에서 실행하고 에이전트는 기기를 실행하는 각 Mac에서 실행합니다.

1. 릴레이 호스트에서 릴레이를 시작합니다.

   ```sh
   tapflow relay start
   ```

   배너에 4단계에서 쓸 명령이 출력되며 주소 자리에는 `<host>`가 들어갑니다. 릴레이가 HTTPS를 사용하면 그 자리에 인증서의 호스트 이름이 들어가고 스킴은 `wss://`가 됩니다.

2. 릴레이 호스트에서 첫 Admin 계정을 만듭니다([아래](#first-account)).
3. Admin 계정으로 대시보드의 **Settings → Tokens**를 열고 **Agent** 유형 토큰(스코프 `agent`)을 만듭니다. 토큰 소유자가 Admin이 아니게 되면 릴레이는 이 토큰을 거부합니다.
4. 기기를 실행하는 다른 Mac마다 1단계 배너에 출력된 에이전트 명령을 실행합니다. `<host>` 자리에 릴레이 호스트의 LAN 주소를 넣고 `<agent-PAT>` 자리에 토큰을 넣습니다. 릴레이가 HTTPS를 사용하면 명령에 이미 호스트 이름이 들어 있으므로 그대로 둡니다. `<host>`가 남아 있다면 인증서가 적용되는 호스트 이름을 넣으세요.

   ```sh
   tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
   ```

5. `relay start`는 릴레이만 시작하므로 릴레이 호스트에서도 기기를 실행한다면 그곳에서 `tapflow agent start`로 에이전트를 시작합니다. 에이전트는 `tapflow.config.json`의 포트로 `ws://localhost`에 연결하며 이때 토큰이 필요하지 않습니다. `relay.url`이 설정되어 있으면 에이전트는 대신 그 주소에 연결합니다. 이 경우나 릴레이가 `tapflow.config.json`과 다른 포트(`--port`나 `TAPFLOW_PORT`로 지정)에서 실행 중인 경우에는 릴레이 포트에 맞춰 `--relay ws://localhost:4000`을 추가합니다. 릴레이가 HTTPS를 사용하면 `relay.url`이 없어도 `--relay wss://localhost:4000`을 추가합니다. 인증서에 `localhost`가 없어도 이렇게 연결됩니다.

토큰에 관한 자세한 내용은 [다른 호스트의 릴레이에 연결](/ko/operate/agents#remote-relay-authentication)을 참고하세요.

## Docker로 실행 {#relay-in-docker}

공식 이미지에는 릴레이만 들어 있으며 CLI와 에이전트는 없습니다. 별도 릴레이 구성과 마찬가지로 에이전트는 각 Mac에서 실행하며 Docker 호스트 주소에 연결합니다. Compose 파일과 데이터 볼륨, 첫 계정은 [Docker로 배포](/ko/operate/docker)에서 안내합니다.

## 첫 Admin 계정 생성 {#first-account}

새 릴레이에는 계정이 없습니다. 릴레이 호스트의 브라우저에서 `http://localhost:4000`(포트가 `4000`이 아니면 릴레이 포트)을 열거나 터미널에서 `tapflow admin init`을 실행해 첫 Admin 계정을 만드세요. 다른 컴퓨터의 브라우저에서는 첫 계정을 만들 수 없습니다.

- **`tls` 블록으로 인증서를 설정한 릴레이**는 HTTPS 요청에만 응답합니다. 인증서에 `localhost`가 아니라 도메인이 들어 있으므로 `https://localhost:4000`을 열면 경고가 나옵니다. 경고를 수락하세요. 브라우저가 없는 호스트에서는 `tapflow admin init`을 쓰세요. 루프백 주소로 연결할 때는 인증서를 검증하지 않으므로 인증서를 추가하기 전이든 후든 실행할 수 있습니다.
- <strong>`tapflow admin init`</strong>은 이메일과 비밀번호를 입력받으므로 프로비저닝 스크립트에서 실행할 수 없습니다. `relay.url`이 설정되어 있거나 릴레이가 다른 포트를 사용하면 `--relay http://localhost:<port>`를 추가하세요. `tls` 블록이 있는 릴레이라면 `--relay https://localhost:<port>`를 추가하세요.
- **Docker**에서는 대신 환경 변수로 계정을 만듭니다([Docker로 배포](/ko/operate/docker#start-the-relay)).

## 같은 네트워크의 팀원 {#internal-access-same-network}

<a id="내부-접속-같은-네트워크"></a>

팀원은 별도 설치 없이 브라우저에서 `http://<relay LAN address>:4000`을 엽니다. 릴레이가 HTTPS를 사용하면 배너의 `https://` 주소를 엽니다. 배너에는 이 주소가 출력되지 않지만 **Settings → Team**에서 만든 초대 링크의 주소는 아래 순서로 정해지며 위에서부터 처음 해당하는 주소를 씁니다([빠른 시작](/ko/get-started/quick-start#invite-a-teammate)).

1. 터널의 공개 주소가 있으면 그 주소
2. `relay.url`(`TAPFLOW_RELAY_URL`)이 루프백 주소(`localhost`, `127.x`, `::1`)가 아닌 주소로 설정되어 있으면 그 주소
3. 릴레이 호스트에서 `localhost`로 대시보드를 열었다면 릴레이 호스트의 LAN 주소
4. 그 밖의 경우에는 대시보드를 연 주소

릴레이가 HTTPS를 사용하고 터널이 없으며 `relay.url`이 없거나 루프백 주소일 때 `localhost`로 연 대시보드에서 링크를 만들면 3번에 따라 LAN 주소가 쓰입니다. 도메인 이름용 인증서는 보통 이 주소에 맞지 않습니다. 대신 인증서의 도메인으로 대시보드를 열면 4번에 따라 링크도 그 도메인을 씁니다. 또는 `relay.url`을 그 도메인으로 설정하고 릴레이를 다시 시작하세요. 이메일로 보내는 초대는 터널 주소를 쓰고 터널이 없으면 `relay.url`의 주소를 루프백 주소여도 그대로 씁니다. 이때 `ws://`와 `wss://`는 `http://`와 `https://`로 바꿉니다. 둘 다 없으면 `localhost`를 씁니다. 릴레이가 HTTPS를 사용하면 Tailscale에서 감지한 주소처럼 `http://`로 시작하는 터널 주소는 쓰지 않으므로 이메일은 `relay.url`이나 `localhost`를 씁니다.

LAN 주소를 직접 찾으려면 릴레이 호스트에서 확인하세요. Mac에서는 **System Settings → Network**에서 확인할 수 있습니다.

포트는 `tapflow.config.json`의 `local.port`, `TAPFLOW_PORT` 또는 `tapflow relay start`의 `--port`로 지정하며 기본값은 `4000`입니다. Docker에서는 대신 Compose 파일의 `ports`에서 호스트 쪽 포트를 변경하세요.

## 관련 문서 {#related}

- [에이전트 설정](/ko/operate/agents): 에이전트를 시작하고 토큰으로 연결하는 방법을 안내합니다.
- [외부 접속](/ko/operate/external-access): 사무실 밖에서 릴레이에 접속하는 방법을 안내합니다.
- [백업과 상시 운영](/ko/operate/relay-operations): 백업과 업그레이드, PM2 또는 systemd로 릴레이를 실행하는 방법을 안내합니다.

<!-- 다른 페이지로 옮겨 간 섹션의 예전 id. 화면에 보이지 않고, 이 id로 들어오면 data-moved-to로
     보낸다(theme/MovedAnchors.vue). docsMoves가 모든 대상이 있는지 검사한다. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="docker-compose-lan-서버" data-moved-to="/ko/operate/docker#docker-compose-lan-서버"></a>
<a id="배포-설정" data-moved-to="/ko/operate/configure#배포-설정"></a>
<a id="jwt-secret" data-moved-to="/ko/operate/configure#jwt-secret"></a>
<a id="tapflow-config-json" data-moved-to="/ko/operate/configure#tapflow-config-json"></a>
<a id="외부-접속" data-moved-to="/ko/operate/external-access#외부-접속"></a>
<a id="tailscale-권장" data-moved-to="/ko/operate/external-access#tailscale-권장"></a>
<a id="vps-rathole" data-moved-to="/ko/operate/external-access#vps-rathole"></a>
<a id="_1-vps에-caddy-설치" data-moved-to="/ko/operate/external-access#_1-vps에-caddy-설치"></a>
<a id="_2-릴레이-mac에서-tapflow-설정" data-moved-to="/ko/operate/external-access#_2-릴레이-mac에서-tapflow-설정"></a>
<a id="https로-더-부드러운-스트림-켜기-선택" data-moved-to="/ko/operate/https#https로-더-부드러운-스트림-켜기-선택"></a>
<a id="백업" data-moved-to="/ko/operate/relay-operations#백업"></a>
<a id="권장-sqlite에는-litestream-사용" data-moved-to="/ko/operate/relay-operations#권장-sqlite에는-litestream-사용"></a>
<a id="pm2-릴레이-mac-상시-운영" data-moved-to="/ko/operate/relay-operations#pm2-릴레이-mac-상시-운영"></a>
<a id="systemd-linux-릴레이-서버" data-moved-to="/ko/operate/relay-operations#systemd-linux-릴레이-서버"></a>
</div>
