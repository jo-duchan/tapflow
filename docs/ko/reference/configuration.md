---
title: 설정 파일
description: "릴레이와 명령, 에이전트가 읽는 tapflow.config.json 키와 환경 변수: 릴레이, 터널, TLS, 데이터 디렉터리, SMTP, 웹훅, 기본 실행 설정, 스트리밍, Lean 모드."
---

# 설정 파일

`tapflow.config.json`의 모든 키와 tapflow가 읽는 모든 환경 변수를 기본값과 함께 정리합니다. 처음 설치할 때의 단계별 설정은 [tapflow 설정](/ko/operate/configure)을 참고하세요.

모든 `tapflow` 명령은 이 컴퓨터의 설치 디렉터리에서 `tapflow.config.json`을 읽습니다. `TAPFLOW_HOME`이나 현재 디렉터리의 설치 디렉터리가 달리 지정하지 않으면 `~/.tapflow`를 사용합니다([명령이 사용하는 설치 디렉터리](/ko/operate/configure#which-install-a-command-uses)). `tapflow init`이 파일을 만듭니다. 명령은 시작할 때 파일을 한 번 읽으므로 키를 바꾼 뒤에는 파일을 읽는 프로세스를 다시 시작하세요. 대부분의 키는 릴레이를, `agent.lean`은 에이전트를 다시 시작하면 됩니다. Docker 이미지에는 `tapflow.config.json`이 없으므로 환경 변수로 옵션을 설정하세요.

파일 안의 경로는 파일 자체를 기준으로 합니다. 예를 들어 `~/.tapflow/tapflow.config.json`에 지정한 `"dataDir": "data"`는 명령을 어디서 실행하든 `~/.tapflow/data`를 가리킵니다.

## 예제 {#예시}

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

| 키 | 기본값 | 설명 |
|-----|---------|-------------|
| `local.port` | `4000` | 릴레이가 수신하는 포트입니다. |
| `local.dataDir` | 설치 디렉터리에 따라 다릅니다. [데이터 디렉터리](#데이터-디렉토리)를 참고하세요. | 데이터베이스와 업로드 디렉터리입니다. 이 파일을 기준으로 합니다. |
| `local.tunnelPort` | 명령이 터널을 시작할 때는 `4001`(릴레이가 `4001`을 사용하면 `4002`), 그 외에는 꺼짐 | 릴레이 호스트에서 터널과 프록시에 사용하는 루프백 전용 포트입니다. `TAPFLOW_TUNNEL_PORT`를 참고하세요. |
| `relay.url` | 비어 있음 | 릴레이 주소입니다. 릴레이는 이메일에 담는 링크의 공개 주소로 사용하고 일부 명령도 기본 주소로 사용합니다([사용하는 명령](/ko/reference/cli#relay-address)). 릴레이는 `http(s)://` 또는 `ws(s)://`를 허용하지만 `tapflow agent start`는 `ws://` 또는 `wss://`가 아니면 중단합니다. |
| `tunnel` | 없음 | `tapflow start`와 `tapflow relay start`가 시작하는 터널입니다. [터널](#터널)을 참고하세요. |
| `tls` | 없음 | LAN에서 사용하는 HTTPS 설정입니다. [HTTPS](#https-secure-context)를 참고하세요. |
| `smtp.host`, `smtp.port`, `smtp.secure`, `smtp.user`, `smtp.pass` | 비어 있음, `587`, `false`, 비어 있음, 비어 있음 | 초대와 비밀번호 재설정 이메일을 보내는 메일 서버 설정입니다. 비밀번호는 여기가 아니라 데이터 디렉터리의 `.env`에 `SMTP_PASS`로 보관하세요. [SMTP](#smtp-설정)를 참고하세요. |
| `smtp.from` | `tapflow <smtp.user>`, `smtp.user`가 없으면 `tapflow <noreply@tapflow.local>` | 발신자 주소입니다. |
| `webhooks` | 없음 | 빌드의 리뷰 상태가 `Done` 또는 `Rejected`로 바뀌면 알림을 받는 엔드포인트입니다. [웹훅](#웹훅)을 참고하세요. |
| `launch` | 없음 | 앱을 실행할 때마다 전달하는 실행 인자입니다. [기본 실행 설정](#launch-defaults)을 참고하세요. |
| `agent.lean` | `false` | 이 컴퓨터의 에이전트가 부팅하는 기기에 적용할 Lean 모드입니다. 릴레이가 아닌 에이전트가 읽습니다. [Lean 모드](#lean-mode-에이전트)를 참고하세요. |

## 환경 변수로 덮어쓰기 {#환경변수-오버라이드}

환경 변수는 설정 파일보다 우선합니다. 릴레이와 에이전트를 포함한 모든 `tapflow` 명령도 시작할 때 데이터 디렉터리의 `.env`(기본 설치에서는 `~/.tapflow/data/.env`)를 읽습니다. MCP 서버는 읽지 않습니다. 우선순위는 **명령 옵션 > 셸 > `.env` > 설정 파일**입니다. 셸에서 빈 값으로 지정한 변수도 설정된 것으로 보므로 `.env`의 값은 쓰지 않습니다. 빈 값을 어떻게 해석하는지는 변수마다 다릅니다(각 행 참고). 파일을 만들고 보호하는 방법은 [데이터 디렉터리의 .env에 시크릿 보관](/ko/operate/configure#secrets-env)을 참고하세요.

다음 세 변수는 `.env`에서 가져올 수 없습니다. 셸이나 서비스 환경에서 설정하세요.

- `TAPFLOW_HOME`과 `TAPFLOW_DATA_DIR`은 `.env`의 위치를 결정합니다.
- `IDLE_TIMEOUT_MS`는 릴레이가 `.env`를 불러오기 전에 읽습니다.

### 릴레이 {#relay-variables}

아래 표의 바이트 크기는 이진 단위입니다. 1 MB는 1,048,576바이트이고 1 GB는 1,024 MB입니다.

| 변수 | 설정 키 | 기본값 | 설명 |
|----------|------------|---------|-------------|
| `TAPFLOW_PORT` | `local.port` | `4000` | 서버 포트입니다. |
| `TAPFLOW_TUNNEL_PORT` | `local.tunnelPort` | `tapflow start` 또는 `tapflow relay start`가 시작할 `tunnel`이 있으면 `4001`(릴레이가 `4001`을 사용하면 `4002`), 그 외에는 꺼짐 | 모든 연결을 원격 연결로 취급하는 루프백 전용 포트입니다. Docker 이미지는 이 변수에 포트를 지정한 경우에만 포트를 엽니다. 릴레이 포트와 같은 값을 지정하면 릴레이가 중단합니다. 사용 시점은 [릴레이 호스트의 프록시와 터널](#proxies-and-tunnels)을 참고하세요. |
| `JWT_SECRET` | — | 처음 시작할 때 생성 | 로그인 세션에 서명하는 시크릿 키입니다. 설정하지 않으면 릴레이가 키를 생성해 데이터 디렉터리의 `jwt-secret`에 보관합니다. 직접 설정하는 값은 최소 32자여야 합니다. 빈 `JWT_SECRET=` 줄을 포함해 더 짧은 값을 지정하면 모든 `tapflow` 명령이 중단합니다. 설정 시점은 [JWT_SECRET](/ko/operate/configure#jwt-secret)을 참고하세요. |
| `TAPFLOW_TRUSTED_PROXIES` | — | 비어 있음 | 신뢰할 수 있는 역방향 프록시의 IP를 쉼표로 구분한 목록입니다(예: `127.0.0.1,::1`). 릴레이와 같은 호스트의 역방향 프록시 뒤에서 릴레이를 실행할 때 설정하세요. 릴레이가 프록시 주소 대신 `X-Forwarded-For`에서 실제 클라이언트 IP를 읽습니다. 비워 두면 전달된 헤더를 파싱하지 않습니다. |
| `TAPFLOW_BUILD_TTL_DAYS` | — | `7` | 빌드 삭제를 예약한 뒤 파일과 레코드를 완전히 삭제하기까지 보관하는 일수입니다. 삭제는 직접 예약하며 빌드를 **Done**으로 표시해도 삭제하지 않습니다. |
| `TAPFLOW_MAX_BUILD_BYTES` | — | `524288000` (500 MB) | 빌드 업로드의 최대 크기(바이트)입니다. |
| `TAPFLOW_MAX_UNPACKED_BYTES` | — | 업로드 제한의 4배 | iOS 빌드의 압축을 푼 뒤 최대 크기(바이트)입니다. `.tar.gz`는 실제로 풀면서 잽니다. `.app.zip`은 파일 안에 적힌 크기의 합으로 판단합니다. |
| `TAPFLOW_MAX_COMMENT_BYTES` | — | `5242880` (5 MB) | 댓글에 첨부하는 이미지의 최대 크기(바이트)입니다. |
| `TAPFLOW_MAX_RECORDING_BYTES` | — | `2147483648` (2 GB) | 세션 녹화 파일의 최대 크기(바이트)입니다. 파일이 이보다 큰 녹화는 보관하지 않습니다. 대시보드는 세션을 파일 하나에 녹화하며 시간당 약 1 GB를 사용합니다. |
| `TAPFLOW_MIN_FREE_DISK_BYTES` | — | `1073741824` (1 GB) | 업로드 후 디스크에 남아야 하는 최소 여유 공간(바이트)입니다. 빌드, 녹화, 댓글 첨부 파일, 프로필 또는 팀 이미지, 플로우 실행 스크린샷을 저장할 때 여유 공간이 이 값보다 작아지면 `507`로 거부하고 이미 쓴 데이터는 삭제합니다. 기본으로 데이터베이스가 같은 디스크에 있으므로 업로드로 디스크가 가득 차면 로그인과 쓰기도 중단됩니다. `0`으로 설정하면 검사하지 않습니다. |
| `IDLE_TIMEOUT_MS` | — | `300000` (5분) | 탭을 닫거나 연결이 끊긴 뒤 브라우저의 재연결을 기다렸다가 기기를 종료하기까지의 시간(밀리초)입니다. 대시보드에서 기기 화면을 나가면 세션은 바로 끝납니다. `.env`가 아닌 셸이나 서비스 환경에서 숫자로만 설정하세요([기기가 종료됨](/ko/troubleshooting/streaming#session-ends-automatically)). |
| `TAPFLOW_RESOURCE_THRESHOLD_PERCENT` | — | `80` | 기기를 실행하는 Mac의 CPU 사용률과 메모리 사용률에 각각 적용하는 제한입니다. 제한을 넘으면 새 세션 참여를 거부하지만 각각 예외가 하나씩 있습니다. **CPU**: 기기를 부팅하는 동안에는 CPU 사용률이 일시적으로 높아지므로 그 Mac에서 기기를 부팅 중이면 참여를 허용합니다. **메모리**: tapflow가 이미 실행한 기기에 참여하는 사람은 허용하므로 연결이 끊긴 테스터가 기기로 돌아갈 수 있습니다. AI 에이전트는 허용하지 않습니다. |
| `TAPFLOW_MAX_AUTOMATED_DEVICES` | — | Mac의 메모리(GB)의 절반이며 1~8. 그 Mac의 에이전트가 보고한 뒤 적용 | 플로우 실행과 AI 에이전트가 Mac 한 대에서 실행 상태로 유지할 수 있는 기기 수입니다. Android 에뮬레이터는 두 대로 계산합니다. 이 제한을 넘겨 새 기기가 필요한 실행이 있으면 릴레이는 자동화가 시작한 기기 중 아무도 사용하지 않고 가장 오래 실행된 기기를 종료합니다. 모든 기기를 사용 중이면 실행이 대기합니다. Mac의 메모리가 심각하게 부족한 동안에는 그 때문에 거부되는 실행마다 이렇게 사용하지 않는 기기도 한 대씩 종료합니다. 사람이 시작한 기기는 계산하거나 종료하지 않습니다. |
| `TAPFLOW_WS_BACKPRESSURE_BYTES` | — | `1048576` (1 MB) | 이 바이트 수를 초과해 버퍼링되면 소켓의 비디오 프레임을 버립니다. 릴레이는 각 브라우저 소켓에, 에이전트는 자체 스트림 소켓에 적용합니다. |
| `TAPFLOW_AGENT_GRACE_MS` | — | `15000` (15초) | 에이전트 연결이 끊긴 뒤 에이전트의 재연결을 기다리며 세션을 유지하는 시간(밀리초)입니다. 기다리는 동안 열린 탭에는 대기 중이라고 표시하며 다른 사람에게 기기를 제공하지 않습니다. `0`이면 에이전트 소켓이 닫히는 즉시 세션을 종료합니다. 빈 값이면 기본값을 사용하고 숫자가 아니거나 음수이면 기본값을 사용하면서 시작할 때 경고를 로그에 남깁니다. |
| `TAPFLOW_CLOUDFLARE_TOKEN` | — | 비어 있음 | `tls.dnsProvider`가 `cloudflare`일 때 인증서에 사용하는 Cloudflare API 토큰입니다. |
| `TAPFLOW_VERCEL_TOKEN` | — | 비어 있음 | `tls.dnsProvider`가 `vercel`일 때 인증서에 사용하는 Vercel API 토큰입니다. |
| `TAPFLOW_VERCEL_TEAM_ID` | — | 비어 있음 | Vercel 팀 ID입니다. 도메인이 팀 소유이면 필수입니다. |
| `TAPFLOW_ACME_EMAIL` | — | 비어 있음 | Let's Encrypt 계정의 연락처 이메일입니다. 선택 사항입니다. |
| `TAPFLOW_ACME_STAGING` | — | 비어 있음 | `1`로 설정하면 Let's Encrypt 스테이징 환경에서 인증서를 발급합니다. 테스트용이며 브라우저는 발급된 인증서를 신뢰하지 않습니다. |
| `TAPFLOW_ADMIN_EMAIL`, `TAPFLOW_ADMIN_PASSWORD` | — | 비어 있음 | Docker 이미지의 릴레이가 시작할 때 생성하는 첫 Admin 계정입니다. [Docker 컨테이너에서 첫 Admin 계정 만들기](#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email)를 참고하세요. |
| `TAPFLOW_TUNNEL_TOKEN` | — | 비어 있음 | rathole 터널을 인증하는 공유 시크릿입니다. 값이 없으면 `rathole` 터널은 시작하지 않으며 릴레이는 경고를 남기고 터널 없이 실행합니다. |
| `TAPFLOW_OIDC_ISSUER` | - | 비어 있음 | OIDC 제공자의 issuer URL입니다. 예: `https://accounts.google.com`. 아래 세 변수와 함께 설정하면 SSO가 켜집니다. [OIDC 싱글 사인온](#oidc-single-sign-on)을 참고하세요. |
| `TAPFLOW_OIDC_CLIENT_ID` | - | 비어 있음 | 제공자에 등록한 클라이언트 ID입니다. |
| `TAPFLOW_OIDC_CLIENT_SECRET` | - | 비어 있음 | 제공자에 등록한 클라이언트 시크릿입니다. 데이터 디렉터리의 `.env`나 서비스 환경에 두세요. |
| `TAPFLOW_OIDC_REDIRECT_URI` | - | 비어 있음 | 제공자에 등록한 리디렉션 URI 그대로입니다. `/api/v1/auth/oidc/callback`으로 끝나야 합니다. |
| `TAPFLOW_OIDC_PROVIDER_NAME` | - | `SSO` | 로그인 버튼에 표시되는 이름입니다. |
| `TAPFLOW_OIDC_DEFAULT_ROLE` | - | `Viewer` | 새 SSO 계정이 시작하는 역할입니다. `Viewer`, `QA`, `Developer` 중 하나입니다. |
| `TAPFLOW_OIDC_ALLOWED_EMAIL_DOMAINS` | - | 비어 있음 | SSO 로그인을 허용할 이메일 도메인을 쉼표로 구분한 목록입니다. 예: `example.com,corp.example.com`. 비어 있으면 제공자가 확인한 모든 도메인을 허용합니다. |
| `SMTP_HOST` | `smtp.host` | 비어 있음 | SMTP 호스트입니다. |
| `SMTP_PORT` | `smtp.port` | `587` | SMTP 포트입니다. |
| `SMTP_SECURE` | `smtp.secure` | `false` | `true`이면 처음부터 TLS로 연결합니다(보통 465 포트). `false`여도 서버가 STARTTLS를 제공하면 TLS로 전환합니다. 비어 있지 않은 다른 값은 `false`로 처리합니다. 빈 값이면 `smtp.secure`를 그대로 씁니다. |
| `SMTP_USER` | `smtp.user` | 비어 있음 | SMTP 사용자 이름입니다. |
| `SMTP_PASS` | `smtp.pass` | 비어 있음 | SMTP 비밀번호입니다. |
| `SMTP_FROM` | `smtp.from` | `tapflow <smtp.user>`(`smtp.user`가 없으면 `tapflow <noreply@tapflow.local>`) | 발신자 주소입니다. |
| `LOG_LEVEL` | — | `info` | `debug`, `info`, `warn`, `error` 중 하나입니다. 릴레이와 에이전트가 읽습니다. 릴레이 자체 로거 중에는 `.env`를 읽기 전에 설정되어 셸의 로그 수준을 유지하는 것도 있으므로 모든 메시지의 수준을 바꾸려면 셸이나 서비스에서 설정하세요. |

### 릴레이 호스트의 프록시와 터널 {#proxies-and-tunnels}

::: warning
릴레이와 함께 실행하는 프록시나 터널은 릴레이 포트가 아닌 터널 포트를 가리키도록 설정하세요. 릴레이는 루프백으로 도착한 연결에 로그인을 요구하지 않습니다. 역방향 프록시(nginx, Caddy), `cloudflared`, `tailscale serve`를 릴레이와 함께 실행하면 루프백으로 연결합니다. 네이티브 설치에서는 같은 컴퓨터에서 실행할 때, 컨테이너에서는 릴레이 자체 네트워크 네임스페이스에서 실행할 때 그렇습니다. 릴레이 포트를 가리키면 **프록시가 전달하는 모든 클라이언트가 로컬로 보입니다**. 대신 터널 포트를 가리키도록 설정하세요. `tapflow start`와 `tapflow relay start`는 설정에 `tunnel` 섹션이 있을 때만 `127.0.0.1:4001`(릴레이 자체가 `4001`을 사용하면 `4002`)에 터널 포트를 엽니다. 그 외의 경우에는 먼저 `TAPFLOW_TUNNEL_PORT`나 `local.tunnelPort`를, Docker에서는 `TAPFLOW_TUNNEL_PORT`를 설정하세요. 터널 포트의 모든 연결은 전달된 헤더의 유무와 관계없이 원격 연결로 취급합니다. 다른 호스트의 프록시는 이미 원격 연결이므로 바꿀 필요가 없습니다. Docker 브리지를 거쳐 컨테이너에 접속하는 프록시도 마찬가지입니다.

실제 클라이언트 주소를 기준으로 로그를 남기고 요청 속도를 제한하려면 `TAPFLOW_TRUSTED_PROXIES`에 프록시 주소도 설정하고(예: `127.0.0.1,::1`) 프록시가 `X-Forwarded-For`를 전달하도록 하세요. 릴레이 포트를 계속 사용하는 프록시는 클라이언트를 원격으로 취급하려면 이 설정이 필요하며 헤더도 필수입니다. 목록에 있는 주소에서 헤더 없이 요청하면 그 주소에서 온 요청으로 취급하므로 같은 컴퓨터의 프록시가 헤더를 빠뜨리면 클라이언트가 다시 로컬로 취급됩니다. 목록에 있는 프록시가 `X-Real-IP` 또는 `X-Forwarded-Proto`는 보내지만 `X-Forwarded-For`는 보내지 않으면 릴레이가 경고합니다. rathole처럼 원시 TCP를 전달하는 터널은 헤더를 추가하지 않으므로 이 경우에는 터널 포트만 도움이 됩니다.

프록시나 터널을 사용하는 배포에서는 공개 URL(`tunnel.publicUrl` 또는 `relay.url`)도 설정하세요. 설정하지 않으면 CORS/CSRF 허용 목록이 루프백 전용이어서 대시보드의 교차 출처 요청이 차단될 수 있습니다.
:::

### 명령과 MCP 서버 {#command-variables}

| 변수 | 설정 키 | 기본값 | 설명 |
|----------|------------|---------|-------------|
| `TAPFLOW_HOME` | — | `~/.tapflow` | `tapflow.config.json`과 기본 데이터 디렉터리가 있는 설치 디렉터리입니다. 모든 명령이 읽습니다. 상대 경로는 현재 디렉터리를 기준으로 하며 빈 값은 설정하지 않은 것으로 봅니다. 존재하지 않는 디렉터리를 지정하면 `start`, `relay start`, `agent start`, `status`, `logs`, `admin init`은 중단하지만 `tapflow init`은 디렉터리를 만듭니다. |
| `TAPFLOW_DATA_DIR` | `local.dataDir` | [데이터 디렉터리](#데이터-디렉토리) 참고 | 데이터베이스와 업로드 디렉터리입니다. 현재 디렉터리를 기준으로 합니다. |
| `TAPFLOW_RELAY_URL` | `relay.url` | 비어 있음 | `relay.url`을 덮어씁니다. MCP 서버와 `tapflow token`은 이 변수를 직접 읽으며 설정하지 않으면 `ws://localhost:4000`을 사용합니다. `tapflow flow run`과 `tapflow build`는 읽지 않습니다. |
| `TAPFLOW_AGENT_TOKEN` | — | 비어 있음 | `tapflow agent start`가 원격 릴레이에 사용하는 **Agent** 유형 토큰(스코프 `agent`)입니다. `--token`이 이 변수보다 우선합니다. [다른 호스트의 릴레이에 연결](/ko/operate/agents#remote-relay-authentication)을 참고하세요. |
| `TAPFLOW_TOKEN` | — | 비어 있음 | `tapflow flow run`과 MCP 서버가 원격 릴레이에 사용하는 개인 액세스 토큰(PAT)입니다. 플로우를 실행하는 데는 `view`로 충분하고 실행 기록에는 `builds:write`도 필요합니다. API 유형 토큰(스코프 `view, builds:write`)에는 둘 다 있습니다. `tapflow build`도 이 변수를 사용하며 같은 컴퓨터의 릴레이에 연결할 때도 `builds:write`가 필요합니다. `flow run`과 `build`에서는 `--token`이 이 변수보다 우선합니다. 값이 비어 있으면 모두 [토큰 파일](/ko/ai-agents/mcp-server#token-file)을 읽습니다. MCP 서버에서 사용하려면 `.env`가 아닌 AI 에이전트의 MCP 설정에 지정하세요. |
| `TAPFLOW_TOKEN_FILE` | — | `~/.config/tapflow/credentials.json` | `tapflow flow run`, `tapflow build`, MCP 서버가 읽는 토큰 파일의 경로입니다. `XDG_CONFIG_HOME`을 설정하면 그 아래의 `tapflow/credentials.json`이 기본값입니다. |

### 에이전트 {#agent-variables}

에이전트를 실행하는 컴퓨터에서 다음 변수를 설정하세요(`tapflow agent start` 또는 `tapflow start`). 에이전트도 데이터 디렉터리의 `.env`를 읽습니다. 스트리밍 변수는 [스트리밍 조정](#스트리밍-튜닝-에이전트)을 참고하세요.

| 변수 | 설정 키 | 기본값 | 설명 |
|----------|------------|---------|-------------|
| `TAPFLOW_LEAN` | `agent.lean` | `off` | `on` 또는 `off`입니다. 다른 값은 경고와 함께 무시하고 설정 파일의 값을 사용합니다. |
| `ANDROID_HOME`, `ANDROID_SDK_ROOT` | — | `~/Library/Android/sdk`, 다음으로 `~/Android/Sdk`. Windows에서는 `%LOCALAPPDATA%\Android\Sdk` | Android SDK의 위치입니다. 이 순서로 확인합니다. `tapflow doctor`와 릴레이의 APK 리더도 사용합니다. |
| `ADB_PATH` | — | SDK의 `adb`, 없으면 `PATH`의 `adb` | 사용할 `adb`의 경로입니다. |
| `ANDROID_AVD_HOME` | — | `~/.android/avd` | AVD의 위치입니다. |


## Docker 컨테이너에서 첫 Admin 계정 만들기 (`TAPFLOW_ADMIN_EMAIL`) {#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email}

Docker 이미지의 릴레이는 시작할 때 `TAPFLOW_ADMIN_EMAIL`과 `TAPFLOW_ADMIN_PASSWORD`로 첫 Admin 계정을 만듭니다. 컨테이너에서는 다른 방법이 없습니다. 이미지에 `tapflow admin init`을 실행할 CLI가 없고 `/setup` 페이지는 릴레이 호스트 자체에서 오는 요청에만 응답하는 반면 브라우저는 Docker 브리지를 거쳐 컨테이너에 접속합니다. `tapflow start`와 `tapflow relay start`는 이 변수들을 읽지 않습니다.

- **계정이 이미 있으면** 릴레이는 시작할 때마다 두 변수를 모두 무시합니다. 계정은 덮어쓰지 않습니다.
- **계정이 없으면** 두 변수를 모두 설정하거나 모두 설정하지 마세요. 하나만 설정하거나 비밀번호가 8자보다 짧으면 릴레이가 문제를 알리는 메시지와 함께 중단합니다. 계정을 만들 수 없는 경우에도 중단합니다. 계정이 없는 릴레이는 루프백으로 접속할 수 있는 누구나 소유할 수 있기 때문입니다.
- **두 변수 모두 설정하지 않으면** 릴레이는 계정 없이 시작합니다.

<a id="docker-컨테이너에서-첫-관리자-계정-만들기-tapflow-admin-email"></a>
<a id="컴포즈에-두는-경우"></a>
<a id="릴레이의-env에-두는-경우"></a>

Compose 파일이나 릴레이 자체 `.env`에서 변수를 전달하는 방법은 [릴레이 시작](/ko/operate/docker#start-the-relay)과 [비밀번호를 릴레이의 .env에 두기](/ko/operate/docker#admin-password-env)를 참고하세요.

## OIDC 싱글 사인온 {#oidc-single-sign-on}

Admin은 팀이 tapflow 비밀번호 대신 OpenID Connect 제공자(Google Workspace, Okta, Keycloak, Authentik 등)로 로그인하게 할 수 있습니다. 비밀번호 로그인은 그대로 남고, SSO 로그인도 비밀번호 로그인과 같은 세션으로 끝납니다.

먼저 `/setup`이나 `tapflow admin init`으로 첫 Admin 계정을 만드세요. SSO는 첫 계정을 만들지 않으므로, 소유자가 생기기 전에 제공자를 통해 새 설치를 차지할 수 없습니다.

켜는 방법:

1. 제공자에 웹 애플리케이션(confidential client)을 등록합니다. 토큰 엔드포인트 인증 방식은 `client_secret_post`로 설정하세요. 릴레이는 클라이언트 ID와 클라이언트 시크릿을 토큰 요청 본문에 넣어 보내며, 다른 방식을 협상하지 않습니다.
2. 리디렉션 URI를 정확히 등록합니다. 예: `https://tapflow.example.com/api/v1/auth/oidc/callback`. 팀이 tapflow를 여는 주소를 쓰세요. 릴레이는 요청에서 이 주소를 추측하지 않으므로, 제공자에 등록한 값과 글자 하나까지 같아야 합니다.
3. `openid`, `email`, `profile` 스코프를 허용합니다. 제공자는 확인된 이메일 주소를 돌려줘야 합니다. ID 토큰이나 userinfo 엔드포인트에서 `email` 클레임과 true인 `email_verified`가 필요합니다. `email_verified`를 주장하지 않는 제공자는 SSO 로그인에 사용할 수 없습니다.
4. 데이터 디렉터리의 `.env`나 서비스 환경에 변수를 설정하고 릴레이를 다시 시작합니다:

```bash
TAPFLOW_OIDC_ISSUER=https://accounts.google.com
TAPFLOW_OIDC_CLIENT_ID=your-client-id
TAPFLOW_OIDC_CLIENT_SECRET=your-client-secret
TAPFLOW_OIDC_REDIRECT_URI=https://tapflow.example.com/api/v1/auth/oidc/callback
TAPFLOW_OIDC_PROVIDER_NAME=Google
TAPFLOW_OIDC_ALLOWED_EMAIL_DOMAINS=example.com
```

issuer는 제공자의 기본 URL로, 릴레이가 그 아래의 `/.well-known/openid-configuration` 문서를 읽습니다. 자주 쓰는 값은 Google의 `https://accounts.google.com`, Okta의 `https://<your-domain>.okta.com`, Keycloak의 `https://<host>/realms/<realm>`입니다. 필수 변수 네 개를 모두 설정해야 하며, 하나라도 없으면 SSO는 꺼진 상태로 남고 릴레이가 빠진 변수를 로그에 남깁니다. issuer와 리디렉션 URI는 https여야 합니다. 로컬 테스트용 제공자는 루프백에서 http도 됩니다.

계정을 맞추는 방식:

- 확인된 이메일이 기존 tapflow 계정과 같으면 그 계정으로 로그인합니다. 역할과 비밀번호는 바뀌지 않고, 제공자 신원이 그 계정에 연결됩니다.
- 계정이 없으면 새로 만듭니다. 역할은 `TAPFLOW_OIDC_DEFAULT_ROLE` 값(`QA`나 `Developer`를 고르지 않으면 `Viewer`)이고 비밀번호는 없습니다. Admin은 나중에 팀 페이지에서 역할을 바꿀 수 있습니다. `Admin`은 기본값으로 허용되지 않습니다.
- 첫 로그인 뒤에는 제공자 신원(issuer와 subject)이 로그인 기준이므로, 제공자에서 이메일을 바꿔도 같은 계정으로 들어갑니다.
- 제공자가 확인하지 않은 이메일은 거부합니다. 확인되지 않은 주소로 계정을 맞추면, 제공자에 그 주소를 등록한 사람이 계정을 가져갈 수 있기 때문입니다.
- `TAPFLOW_OIDC_ALLOWED_EMAIL_DOMAINS`를 설정하면 그 도메인만 로그인할 수 있습니다. Google처럼 누구나 확인된 주소를 가질 수 있는 공개 제공자에서는 꼭 설정하세요. 설정하지 않으면 확인된 주소라면 누구나 계정을 만들 수 있으며, 역할은 설정된 기본 역할(`Viewer`가 기본값)입니다. 비공개 Keycloak realm처럼 조직 안으로 제한된 제공자는 이미 로그인할 수 있는 사람을 제한합니다.

보안 참고:

- 흐름은 PKCE(S256)를 쓰는 authorization code 방식이며, state 값은 쿠키로 브라우저에 묶이고 nonce는 ID 토큰과 대조합니다. ID 토큰은 제공자가 공개한 키로 검증하고 issuer, audience, 만료를 확인합니다.
- 클라이언트 시크릿은 `JWT_SECRET`과 같은 릴레이 시크릿입니다. `tapflow.config.json`이 아니라 `.env`나 서비스 환경에 두고, 새어 나가면 제공자에서 교체하세요.
- 멤버를 제거하면 연결된 제공자 신원도 계정과 함께 사라집니다. 제공자에서 사람을 비활성화하면 새 SSO 로그인은 막히지만, 이미 가진 세션은 만료되거나 Admin이 멤버를 제거할 때까지 남습니다. 비밀번호 로그인과 같습니다.

## 스트리밍 조정(에이전트) {#스트리밍-튜닝-에이전트}

이 변수들은 릴레이가 아닌 **에이전트**에 설정합니다(`tapflow agent start` 또는 `tapflow start`). 스트림의 LAN 대역폭과 화질을 조절합니다. 스트림을 *측정*하는 플래그(`TAPFLOW_STREAM_METRICS`, `?perf=1` 패널)는 기여자용 도구입니다. [measurement.md](https://github.com/jo-duchan/tapflow/blob/main/contributing/measurement.md)를 참고하세요.

| 변수 | 기본값 | 설명 |
|----------|---------|-------------|
| `TAPFLOW_IOS_CODEC` | `h264` | iOS 스트림 코덱으로 `h264` 또는 `jpeg`를 지정합니다. 다른 값은 모두 `h264`로 처리합니다. H.264를 디코딩할 수 없는 브라우저는 자체적으로 JPEG로 전환합니다. |
| `TAPFLOW_IOS_H264_BITRATE` | `8000000` | iOS H.264 목표 비트레이트(bits/s, 유연한 상한)입니다. 낮을수록 LAN에서 프레임 드롭이 줄고 움직임에서 블록 현상이 늘어납니다. |
| `TAPFLOW_ANDROID_H264_BITRATE` | `8000000` | gRPC로 스트리밍하는 Android 에뮬레이터에 적용하는 동일한 설정입니다. |
| `TAPFLOW_JPEG_QUALITY` | `0.8` | iOS JPEG 품질입니다. 0보다 크고 최대 1이어야 합니다. JPEG에만 적용합니다. 낮을수록 프레임 드롭이 줄고 아티팩트가 늘어납니다. |
| `TAPFLOW_MAX_SIZE` | 연결별로 다름 | 두 플랫폼에서 긴 변에 적용하는 상한(px)입니다. 낮을수록 대역폭 사용량과 브라우저의 디코딩 부담이 줄지만 화면이 덜 선명해집니다. 설정하지 않으면 세션을 시작한 사람의 연결에 따라 결정합니다. localhost와 LAN HTTPS에서는 원본 크기, LAN HTTP에서는 `TAPFLOW_MAX_SIZE_LAN`, 외부 연결에서는 `TAPFLOW_MAX_SIZE_EXTERNAL`을 사용합니다. `0`이면 모든 연결에서 원본 크기를 사용합니다. |
| `TAPFLOW_MAX_SIZE_LAN` | `1280` | `TAPFLOW_MAX_SIZE`를 설정하지 않았을 때 LAN HTTP 연결에 적용하는 상한(px)입니다. |
| `TAPFLOW_MAX_SIZE_EXTERNAL` | `1000` | `TAPFLOW_MAX_SIZE`를 설정하지 않았을 때 외부 연결에 적용하는 상한(px)입니다. |
| `TAPFLOW_IOS_MAX_SIZE` / `TAPFLOW_ANDROID_MAX_SIZE` | 연결별로 다름 | 플랫폼별로 `TAPFLOW_MAX_SIZE`를 덮어씁니다. |
| `TAPFLOW_ANDROID_FPS` | `30` | Android 에뮬레이터 캡처 프레임 속도입니다(gRPC). |
| `TAPFLOW_ANDROID_MMAP` | 켜짐 | Android Emulator 37.2.12 이상에서는 에뮬레이터가 프레임을 인코더가 읽는 파일에 써서, 프레임이 에이전트 프로세스를 거치지 않습니다. `0`이면 모든 에뮬레이터에서 프레임이 에이전트를 거칩니다. 그보다 오래된 에뮬레이터는 항상 이렇게 동작합니다. |
| `TAPFLOW_ANDROID_BACKEND` | 기기별로 다름 | `grpc` 또는 `scrcpy`(대체 경로)입니다. 설정하지 않으면 에뮬레이터는 gRPC를 사용합니다. |
| `TAPFLOW_ANDROID_GRPC_PORT` | `8554` | tapflow가 부팅하는 에뮬레이터의 gRPC 포트로 처음 시도하는 포트입니다. 이 포트부터 2씩 증가시키며 처음으로 비어 있는 포트를 사용합니다. |
| `TAPFLOW_AUDIO` | 켜짐 | `off`로 설정하면 기기 오디오 스트리밍을 끕니다. [오디오](/ko/testing/audio)를 참고하세요. |
| `TAPFLOW_ALLOW_DISPLAY_SLEEP` | 비어 있음 | `1`처럼 비어 있지 않은 값을 지정하면 에이전트가 실행되는 동안 기기를 실행하는 Mac의 디스플레이가 잠자기에 들어갈 수 있습니다. 시스템 잠자기는 계속 방지합니다. [에이전트 설정](/ko/operate/agents#host-display-and-sleep)을 참고하세요. |

## Lean 모드(에이전트) {#lean-mode-에이전트}

`agent.lean`을 `true`로 설정하면 에이전트가 부팅하는 iOS 18.5 이상의 모든 시뮬레이터에서 정해진 백그라운드 서비스 목록을 끄고 Android 에뮬레이터에서는 번들 앱 몇 개를 끕니다(아래 참고). tapflow의 측정에서는 시뮬레이터의 메모리 사용량이 약 4분의 1 줄었으므로 Mac이 스와핑을 시작하기 전까지 더 많은 시뮬레이터를 유지할 수 있습니다.

```json
{ "agent": { "lean": true } }
```

### iOS 시뮬레이터 {#lean-mode-ios}

Lean 모드는 iOS 18.5 이상 런타임에 적용합니다. 다른 런타임과 tvOS, watchOS 시뮬레이터에는 적용하지 않습니다.

**끄는 항목:** Siri와 Apple Intelligence 백그라운드 작업, iCloud 키체인과 백업, 건강 앱, 피트니스와 HomeKit, 사진 분석, 가족 공유와 스크린 타임, News, 지도 동기화와 팁, iMessage와 FaceTime, AirDrop, 연속성, CarPlay, Watch와 나의 찾기, Safari 책갈피 동기화, 텔레메트리를 끕니다.

**유지하는 항목:** 앱이 흔히 의존하는 서비스와 테스터가 화면에서 보는 항목은 유지합니다. 여기에는 배경화면과 위젯, 받아쓰기, 음성 및 키보드 추천, Apple로 로그인, CloudKit과 iCloud Drive, StoreKit, 푸시와 Wallet, HealthKit, 사진 선택기, 연락처와 캘린더, Spotlight와 설정 검색, 유니버설 링크, WeatherKit, MapKit, Game Center, CallKit이 포함됩니다. 목록은 앱에 따라 결정하지 않고 고정되어 있으므로 테스트할 앱에 위에서 끄는 서비스가 필요하면 Lean 모드를 끄세요. 스트리밍, 입력, UI 트리, 클립보드, 오디오, 설치, 딥 링크, 네트워크 제어를 포함한 tapflow 자체 기능은 Lean 모드를 적용한 시뮬레이터에서 확인했습니다.

Lean 모드는 에이전트가 부팅하는 시뮬레이터에 적용합니다.

- 에이전트는 종료된 시뮬레이터를 부팅하기 직전에 설정을 기록하고 시뮬레이터를 종료할 때 설정을 제거합니다. 나중에 Xcode나 Simulator.app에서 그 시뮬레이터를 부팅하면 모든 서비스가 실행된 상태로 시작합니다.
- 세션이 요청한 시뮬레이터가 이미 실행 중이면 그대로 사용합니다. 다음에 tapflow로 부팅할 때부터 Lean 모드를 적용합니다.
- 에이전트가 시뮬레이터를 종료하지 않고 중지하면 누가 시뮬레이터를 열든 실행 중인 동안 Lean 모드가 유지됩니다. 시뮬레이터를 종료한 뒤에는 다음에 연결하는 에이전트가 설정을 제거합니다.
- `tapflow boot`는 에이전트를 거치지 않고 시뮬레이터를 시작하므로 시뮬레이터를 그대로 부팅합니다.

`tapflow doctor ios`에서 Lean 모드가 켜져 있는지와 현재 Lean 모드가 적용된 시뮬레이터 수를 확인할 수 있습니다.

### Android 에뮬레이터

Android에서 에이전트는 Google 앱, YouTube, YouTube Music, Digital Wellbeing의 번들 Google 앱 네 개를 비활성화합니다. 이 앱들은 부팅할 때 자동으로 시작합니다. API 34 에뮬레이터에서 측정한 결과 에뮬레이터가 사용하는 Mac 메모리가 약 350 MB, 즉 5분의 1보다 조금 적게 줄어듭니다.

에뮬레이터는 종료할 때만 Mac에 메모리를 반환하므로 에이전트는 다음 부팅에 대비해 Lean 모드가 켜진 동안 앱을 비활성화 상태로 유지합니다. iOS와 달리 tapflow로 에뮬레이터를 두 번째 부팅할 때부터 메모리가 절약됩니다.

- 홈 화면에서 Google 검색창이 사라지고 어시스턴트도 사용할 수 없습니다. `ACTION_WEB_SEARCH`를 보내는 앱은 요청을 처리할 대상을 찾지 못합니다. 음성 입력은 다른 앱이 제공하므로 계속 작동합니다.
- 앱이 이미지, 문자, 메일, 지도를 열 때 사용하므로 Photos, Messages, Gmail, Maps는 유지합니다.
- 세션이 요청한 에뮬레이터가 이미 실행 중이면 다음에 tapflow로 부팅할 때까지 Lean 모드를 적용하지 않습니다.
- 에뮬레이터 자체에서 앱을 비활성화하므로 Android Studio에서 열어도 비활성화 상태가 유지됩니다. Lean 모드가 켜진 동안 직접 다시 활성화한 앱은 다음에 tapflow가 에뮬레이터를 부팅할 때 다시 비활성화합니다.
- Lean 모드를 끄면 다음에 tapflow가 에뮬레이터를 부팅할 때 앱이 복원됩니다. tapflow 없이 복원하려면 `com.google.android.googlequicksearchbox`, `com.google.android.youtube`, `com.google.android.apps.youtube.music`, `com.google.android.apps.wellbeing` 각각에 `adb shell pm enable <package>`를 실행한 다음(기기가 여러 대 연결되어 있으면 `-s <serial>`을 붙이세요) `adb shell rm /data/local/tmp/tapflow-lean.json`을 실행하세요.
- `tapflow doctor android`에서 Lean 모드가 켜져 있는지 확인할 수 있습니다. Lean 모드가 적용된 에뮬레이터는 각각의 에뮬레이터 안에 기록하므로 doctor에서 수를 셀 수 없습니다.

Mac이 여러 대인 구성에서는 각 Mac의 `tapflow.config.json`이 그 Mac의 에이전트 설정을 결정합니다.

## 터널

`tunnel`을 설정하면 `tapflow start`와 `tapflow relay start`가 릴레이와 함께 터널을 시작합니다. 전체 설정 방법은 [외부 접속](/ko/operate/external-access)을 참고하세요.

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

| 키 | 설명 |
|-----|-------------|
| `tunnel.provider` | `tailscale` 또는 `rathole`입니다. 필수입니다. |
| `tunnel.publicUrl` | 팀이 접속하는 공개 URL입니다. rathole에는 필수입니다. Tailscale에서 생략하면 `http://<MagicDNS hostname>:<port>`를 사용합니다. |
| `tunnel.serverAddr` | rathole 서버 주소입니다(`host:port`). rathole에서만 사용하며 필수입니다. |
| `tunnel.ssh.host` / `tunnel.ssh.user` | tapflow가 SSH로 rathole 서버를 관리할 때 사용하는 호스트와 사용자입니다. VPS에 서버가 없으면 설치하고 릴레이를 시작할 때마다 서버를 다시 시작합니다. `ssh`가 없으면 tapflow는 서버가 이미 실행 중인 것으로 가정합니다. |
| `tunnel.ssh.keyPath` | SSH 개인 키의 경로입니다. 선택 사항입니다. |

rathole에는 `TAPFLOW_TUNNEL_TOKEN`도 필요합니다. 값이 없으면 릴레이는 터널 없이 실행합니다.

<a id="https-보안-컨텍스트"></a>

## HTTPS(보안 컨텍스트) {#https-secure-context}

브라우저는 스트림을 하드웨어로 디코딩할 수 있는 WebCodecs를 보안 컨텍스트(HTTPS 페이지나 `localhost`)에서만 사용할 수 있게 합니다. LAN에서 일반 HTTP로 대시보드에 접속하는 팀원의 브라우저는 소프트웨어 디코딩을 사용하므로 WebCodecs를 사용하려면 릴레이가 HTTPS로 서비스하도록 설정하세요. `tls`를 설정하면 릴레이가 같은 포트에서 HTTPS와 WSS로 서비스합니다. 인증서를 얻는 방법은 두 가지입니다.

### 자체 DNS 계정으로 자동 발급 (`byo-api-token`) {#자기-dns-계정으로-자동-발급-byo-api-token}

자체 도메인과 DNS 공급자 API 토큰을 사용하면 릴레이가 DNS-01 방식으로 Let's Encrypt 인증서를 발급하고 갱신합니다.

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

| 키 | 설명 |
|-----|-------------|
| `tls.mode` | `byo-api-token`(DNS-01 방식의 Let's Encrypt) 또는 `import-cert`(자체 파일)입니다. |
| `tls.domain` | 인증서를 발급받을 도메인입니다. 팀원은 `https://[domain]:[port]`로 접속합니다. |
| `tls.dnsProvider` | `cloudflare` 또는 `vercel`입니다. 선택한 공급자의 API 토큰을 환경에서 읽습니다. |
| `tls.publishAddress` | 릴레이 호스트의 LAN IP를 도메인의 A 레코드에 게시합니다. 기본값은 `true`이며 DNS를 직접 관리하려면 `false`로 설정하세요. |
| `tls.address` | 감지한 LAN IP 대신 게시할 IP입니다. 네트워크 인터페이스가 여러 개이거나 VPN을 사용하는 컴퓨터에서 지정합니다. |

API 토큰은 설정 파일이 아닌 데이터 디렉터리의 `.env`에 넣으세요(기본값은 `~/.tapflow/data/.env`). Cloudflare에는 `TAPFLOW_CLOUDFLARE_TOKEN`을, Vercel에는 `TAPFLOW_VERCEL_TOKEN`을 사용하고 팀 도메인에는 `TAPFLOW_VERCEL_TEAM_ID`도 사용합니다. DNS 공급자를 선택하면 `tapflow init`이 토큰을 넣을 빈 줄과 함께 파일을 만듭니다. 설치 디렉터리가 git 저장소 안에 있으면 `tapflow init`이 데이터 디렉터리를 `.gitignore`에 추가합니다. 데이터 디렉터리를 옮기면 새 경로도 무시하도록 설정했는지 확인하세요.

`publishAddress`를 켜면 릴레이가 시작할 때 LAN IP를 도메인의 A 레코드에 게시하고 최신 상태로 유지합니다. 팀원은 DNS를 건드리지 않고 도메인으로 접속할 수 있습니다.

### 자체 인증서 사용 (`import-cert`) {#직접-준비한-인증서-import-cert}

내부 인증 기관의 인증서나 이미 보유한 와일드카드 인증서를 사용하려면 파일 경로를 지정하세요. 인증서는 직접 갱신합니다.

```json
{
  "tls": {
    "mode": "import-cert",
    "certPath": "/path/to/fullchain.pem",
    "keyPath": "/path/to/privkey.pem"
  }
}
```

| 키 | 설명 |
|-----|-------------|
| `tls.certPath` | 전체 체인 인증서 PEM의 경로입니다. |
| `tls.keyPath` | 개인 키 PEM의 경로입니다. |

tapflow는 시작할 때 인증서에서 팀원에게 알려 줄 주소를 고릅니다. SAN에 있는 DNS 이름 중 `localhost`와 와일드카드가 아닌 첫 번째 이름을 사용합니다. 인증서에 SAN 확장이 없으면 와일드카드가 아닌 주체 CN을 사용합니다. DNS SAN이 있지만 와일드카드 전용 인증서처럼 쓸 수 있는 이름이 하나도 없으면 `localhost`를 알리고 경고를 출력합니다. IP만 있는 SAN과 형식이 잘못된 인증서도 `localhost`를 사용하지만 이 경고는 출력하지 않습니다. 팀원이 접속하려면 그 이름이 릴레이의 LAN 주소로 확인되어야 합니다.

::: tip 접속과 알려진 제한
- `https://[domain]:[port]`처럼 인증서에 포함된 이름으로 릴레이에 접속하세요. `localhost`나 IP처럼 인증서에 없는 주소로 접속하면 이름 불일치 경고가 나타납니다.
- 일부 라우터는 공개 도메인이 사설 IP를 가리키는 응답을 차단합니다(DNS 리바인딩 보호). 라우터에 예외를 추가하거나 로컬 DNS에서 도메인을 LAN IP에 매핑하세요.
- Wi-Fi 클라이언트 격리가 켜진 네트워크에서는 기기끼리 접속할 수 없어 LAN 접속이 작동하지 않습니다. 일반 가정이나 사무실 LAN을 사용하세요.
- 스테이징 인증서(`TAPFLOW_ACME_STAGING=1`)는 신뢰할 수 없으므로 브라우저가 경고합니다. 같은 도메인을 스테이징에서 프로덕션으로 전환한 직후에는 브라우저에 이전 인증서 오류가 남을 수 있습니다. 비공개 창이나 방문 기록을 지운 뒤 다시 확인하세요.
:::

## 데이터 디렉터리 {#데이터-디렉토리}

설치 디렉터리의 구조는 다음과 같습니다. `tapflow init`은 `tapflow.config.json`과 `AGENTS.md`를 기록합니다. tapflow 전용 디렉터리에서는 `CLAUDE.md`도 기록합니다. 인증서에 사용할 DNS 공급자를 선택하면 `data/.env`도 기록합니다. 릴레이는 실행하면서 `data/`의 나머지 항목을 만듭니다.

```text
~/.tapflow/
  tapflow.config.json   ← 설정 (tapflow init이 생성)
  AGENTS.md             ← 코딩 에이전트용 tapflow 섹션
  CLAUDE.md             ← @AGENTS.md
  data/                 ← 릴레이의 런타임 상태
    tapflow.db          ← SQLite 데이터베이스
    jwt-secret          ← 이 설치 디렉터리의 서명 키
    .env                ← 시크릿
    uploads/
      builds/           ← .app.zip, .tar.gz, .apk 파일
      avatars/
      comments/
      team/             ← 팀 로고
    recordings/         ← 세션 녹화 (72시간 후 만료)
    run-screenshots/    ← 플로우 실행 기록과 함께 보관하는 스크린샷
    run-videos/         ← 플로우 실행 영상 (보관 정책에 따라 삭제)
    tls/                ← 인증서와 Let's Encrypt 계정 키 (byo-api-token)
```

데이터 디렉터리를 설정하지 않았을 때의 위치는 다음과 같습니다.

- 설치 디렉터리에 이미 `.tapflow/data` 또는 `.tapflow-data`가 있으면 계속 사용합니다.
- tapflow 전용 디렉터리(`~/.tapflow` 또는 `TAPFLOW_HOME`)에 새로 설치하면 `<install>/data`를 사용합니다.
- 앱 저장소처럼 다른 용도도 있는 디렉터리에 새로 설치하면 `.tapflow/data`를 사용합니다.

다른 곳에 두려면 `local.dataDir`(설정 파일 기준) 또는 `TAPFLOW_DATA_DIR`(현재 디렉터리 기준)을 설정하세요. 릴레이가 보관하는 모든 데이터를 유지하려면 데이터 디렉터리를 백업하세요. 그 밖에 둔 `tapflow.config.json`과 인증서 파일도 함께 백업해야 합니다([백업과 상시 운영](/ko/operate/relay-operations)).

플로우 파일은 설치 디렉터리에 속하지 않습니다. 앱 저장소의 `.tapflow/flows/`에 보관하세요. 실패 스크린샷은 `.tapflow/artifacts/`에 저장합니다.

이전 버전에서 데이터를 `.tapflow-data/`에 보관하던 설치 디렉터리는 그대로 계속 작동합니다. 현재 구조로 옮기려면 릴레이를 중지하고 [`tapflow migrate data-dir`](/ko/reference/cli#tapflow-migrate-data-dir)을 한 번 실행하세요.

## SMTP {#smtp-설정}

SMTP가 없으면 초대 이메일과 비밀번호 재설정 이메일을 보내지 않습니다. 이 경우 Admin이 대화상자에서 초대 링크나 비밀번호 재설정 링크를 복사해 직접 공유합니다.

이메일을 보내려면 `smtp.host`와 `smtp.user`를 설정하고 데이터 디렉터리의 `.env`에서 `SMTP_PASS`에 비밀번호를 설정하세요. `smtp.secure`는 처음부터 TLS로 연결할지 정하고 `smtp.from`은 발신자를 설정합니다.

## 웹훅

빌드의 리뷰 상태가 `Done` 또는 `Rejected`로 바뀌면 tapflow가 등록된 URL에 POST 요청을 보냅니다. `webhooks` 배열에 엔드포인트를 선언하세요. 릴레이가 실행되는 동안 REST API로 엔드포인트를 더 등록할 수 있습니다. 페이로드와 서명 검증, 웹훅이 실행되는 시점은 [리뷰 웹훅](/ko/operate/webhooks)을 참고하세요.

| 키 | 설명 |
|-----|-------------|
| `webhooks[].url` | POST 요청을 받는 대상입니다. 필수입니다. |
| `webhooks[].secretEnv` | HMAC 서명 시크릿을 담은 환경 변수의 이름입니다. 시크릿 자체는 설정 파일에 기록하지 않습니다. 환경 변수가 비어 있으면 릴레이는 경고를 남기고 서명 없이 전송합니다. |
| `webhooks[].enabled` | 엔드포인트의 활성화 여부입니다. 기본값은 `true`입니다. |

유효한 `url`이 없는 항목은 경고와 함께 버립니다. `webhooks`의 변경 사항은 릴레이를 다시 시작한 뒤 적용합니다.

## 기본 실행 설정 {#launch-defaults}

`launch`로 앱의 [실행 인자](/ko/automation/flows#launch-arguments)를 설정하면 대시보드의 Launch 버튼, MCP의 `launch_app`, 플로우의 `launchApp` 중 어느 방법으로 실행하든 매번 인자를 전달합니다. 스테이징 서버 주소처럼 모든 테스터에게 필요한 플래그를 각 플로우에 기록하지 않고 사용하려면 이 설정을 사용하세요.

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

| 키 | 설명 |
|-----|-------------|
| `launch.<bundle id>` | 앱의 bundle ID 또는 패키지 이름입니다. 빌드를 업로드할 때 사용한 이름과 정확히 같아야 합니다. |
| `.arguments` | 실행 인자입니다. 플로우에서와 같은 값과 규칙을 사용합니다. |
| `.env` | 여기에 값을 직접 기록하는 환경 변수입니다. 시크릿이 아닌 값에 사용하세요. |
| `.envFrom` | 다른 변수에서 이름으로 값을 읽어 오는 환경 변수입니다. 예를 들어 `"API_TOKEN": "STAGING_API_TOKEN"`은 릴레이의 `.env`나 환경에 있는 `STAGING_API_TOKEN`의 값을 앱에 `API_TOKEN`으로 전달합니다. 여기에는 변수 이름만 기록합니다. 아래 경고를 참고하세요. |

- 실행할 때 자체 인자나 환경 변수를 전달해도 기본값을 함께 받습니다. 양쪽에서 같은 키를 설정하면 실행할 때 전달한 값을 사용합니다.
- 기본값도 실행 인자로 취급하므로 기본값이 있는 앱이 이미 실행 중이면 대시보드의 Launch 버튼을 포함해 실행할 때마다 앱을 다시 시작합니다. 이전에 보던 화면으로 돌아가려면 기기 홈 화면에서 앱을 여세요.
- 일부 실행에는 기본값을 적용할 수 없습니다. 릴레이가 경고를 로그에 남기고 실행 기록에는 적용한 기본값을 표시하므로 빠진 기본값을 확인할 수 있습니다.
  - 앱의 환경을 설정할 방법이 없는 Android에서는 `env` 기본값 없이 앱을 실행합니다.
  - 에이전트가 너무 오래되어 기본값을 전달할 수 없는 기기에서는 모든 기본값 없이 앱을 실행합니다.
  - 런처 액티비티가 둘 이상인 Android 앱을 자체 인자 없이 실행하면 기본값 없이 실행합니다. 자체 인자를 전달하면 기본값이 없을 때와 마찬가지로 실행에 실패합니다.
- 실행 기록과 MCP 결과에는 기본값의 값이 아닌 키만 표시합니다. 실행한 앱은 값을 받습니다.
- 항목이 유효하지 않거나 `envFrom`이 설정되지 않은 변수 또는 릴레이 자체 시크릿(`JWT_SECRET`, `SMTP_*`, `TAPFLOW_*`, 웹훅 시크릿)을 가리키면 릴레이가 시작을 거부합니다. 릴레이 환경의 다른 변수는 이름으로 지정할 수 있습니다. 업로드된 빌드에 없는 bundle ID에는 릴레이가 경고를 로그에 남깁니다. 대개 오타가 있거나 대소문자가 다른 경우입니다.

::: warning 모든 업로더가 envFrom 값을 받을 수 있습니다
빌드를 업로드할 수 있는 사람은 누구나 같은 bundle ID로 빌드를 올려 앱이 `envFrom` 값을 받게 할 수 있습니다. 스테이징 토큰처럼 모든 업로더에게 공개해도 되는 값에만 `envFrom`을 사용하세요.
:::

`launch`의 변경 사항은 릴레이를 다시 시작한 뒤 적용합니다.

## 관련 문서 {#related}

- [tapflow 설정](/ko/operate/configure): 처음 설치할 때의 단계별 설정을 안내합니다.
- [외부 접속](/ko/operate/external-access): LAN 밖의 팀원을 위한 터널과 `relay.url`을 안내합니다.
- [CLI 레퍼런스](/ko/reference/cli): 이 파일을 읽는 명령을 안내합니다.
