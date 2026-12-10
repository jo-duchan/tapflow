---
title: tapflow 설정
description: "tapflow init으로 이 컴퓨터의 tapflow를 설정합니다. 터널, LAN 스트리밍 프로필과 인증서, Lean 모드, 시크릿 저장 위치, 명령마다 사용할 설치 디렉터리를 다룹니다."
---

# tapflow 설정

`tapflow init`은 이 컴퓨터에 tapflow를 설정합니다. 팀원이 릴레이에 접속하는 방법, LAN 스트림을 제공하는 방법, 기기를 가볍게 실행할지를 묻고 답변을 `tapflow.config.json`에 기록합니다. 기본 설정인 터널 없음, 일반 HTTP, Lean 모드 꺼짐을 사용하려면 이 과정을 건너뛰고 `tapflow start`를 실행하세요.

<a id="tapflow-init-실행"></a>

## tapflow init 실행 {#run-tapflow-init}

```sh
tapflow init
```

어느 디렉터리에서든 실행하세요. 다른 위치를 선택하지 않으면 tapflow는 `~/.tapflow`에 설치됩니다([명령이 사용하는 설치 디렉터리](#which-install-a-command-uses)). `init`이 기록하는 파일은 한 가지 예전 구성([아래](#which-install-a-command-uses))을 빼면 모두 설치 디렉터리 안에 들어갑니다.

| 파일 | 내용 |
|------|----------|
| `tapflow.config.json` | 이 설치의 설정입니다. 포트, 터널, HTTPS, 데이터 디렉터리, 에이전트의 Lean 모드가 포함됩니다. |
| `AGENTS.md` | 코딩 에이전트가 읽는 tapflow 섹션입니다. `<!-- tapflow:begin -->`과 `<!-- tapflow:end -->` 사이에 들어갑니다([아래](#asking-a-coding-agent-about-tapflow)). |
| `CLAUDE.md` | Claude Code가 읽는 `@AGENTS.md` 줄입니다. 설치 디렉터리가 tapflow 전용일 때만 기록하며 앱 저장소처럼 다른 용도도 있는 디렉터리에는 기록하지 않습니다. |
| `<data directory>/.env` | 인증서에 사용할 DNS 공급자를 선택하면 DNS 공급자의 토큰이 들어갑니다([아래](#secrets-env)). |
| `.gitignore` 항목 | 설치 디렉터리가 git 저장소 안에 있으면 데이터 디렉터리와 `/.tapflow/artifacts/`를 추가해 런타임 데이터와 토큰이 커밋에 들어가지 않게 합니다. |

`init`을 다시 실행하면 설정은 유지하고 `AGENTS.md`의 tapflow 섹션을 갱신합니다. 새 설정을 기록하려면 `--force`를 전달하세요.

질문은 다음 순서로 나옵니다. 스트리밍과 인증서 질문은 터널 없이 LAN을 설정할 때만 나오며 Lean 모드 질문은 Mac이나 `adb`가 설치된 컴퓨터에서만 나옵니다.

```text
1. 터널                None · Tailscale · rathole
2. 스트리밍            터널이 없을 때만 — Standard (HTTP) · Smooth (HTTPS)
3. 인증서              Smooth일 때만 — Cloudflare DNS · Vercel DNS · Existing certificate
4. Lean 모드           Off · On
```

<a id="_1-터널-선택"></a>

## 1. 터널 선택 {#_1-pick-a-tunnel}

터널에 따라 팀원이 릴레이에 접속하는 방법이 달라집니다.

| 선택지 | 설명 |
|--------|---------|
| **None** | 같은 LAN에서만 접속할 수 있습니다. 기본 설정입니다. |
| **Tailscale** | 자체 서버 없이 암호화된 네트워크로 외부에서 접속할 수 있습니다. |
| **rathole** | 직접 운영하는 VPS를 거쳐 공개 주소로 접속할 수 있습니다. `init`은 VPS 주소와 공개 URL을 묻고 선택적으로 SSH 정보도 묻습니다. |

터널별 설정 방법은 [외부 접속](/ko/operate/external-access)을 참고하세요.

::: tip 질문 없이 설정하기(CI)
`tapflow init --tunnel tailscale` 또는 `tapflow init --tunnel rathole`을 실행하면 Lean 모드를 포함해 다른 질문 없이 터널을 설정합니다. 이미 설정이 있는 설치에서는 `--tunnel`이 아무 작업 없이 지나가지 않고 중단됩니다. 설정을 교체하려면 `--force`를 추가하세요. `--tunnel rathole`은 `tunnel.serverAddr`과 `tunnel.publicUrl`을 비워 두며 `tapflow.config.json`에 두 값을 모두 입력하기 전까지 모든 `tapflow` 명령이 실행을 거부합니다.
:::

<a id="_2-스트리밍-성능-lan-전용"></a>

## 2. 스트리밍 성능(LAN에서만) {#_2-streaming-performance-lan-only}

터널이 없을 때 같은 LAN의 팀원이 스트림을 받는 방법을 설정합니다.

| 선택지 | 설명 |
|--------|---------|
| **Standard** | 일반 HTTP를 사용합니다. 도메인 없이 바로 작동하며 브라우저가 소프트웨어로 스트림을 디코딩합니다. |
| **Smooth** | HTTPS를 사용하므로 브라우저가 WebCodecs로 스트림을 디코딩할 수 있습니다. 브라우저와 컴퓨터가 지원하면 하드웨어로 디코딩합니다. 더 부드럽지만 인증서가 필요합니다. tapflow가 도메인에 맞춰 받는 인증서나 이미 가진 인증서를 씁니다. |

브라우저는 보안 컨텍스트에서만 WebCodecs를 허용합니다. HTTPS 페이지나 `localhost`가 여기에 해당합니다. 프로필별 해상도와 디코더는 [스트림 품질](/ko/operate/streaming-quality)을 참고하세요.

::: info 터널을 사용하면 이 단계를 건너뜁니다
터널을 사용하면 릴레이가 아닌 터널에서 HTTPS를 설정합니다. rathole은 VPS의 Caddy로 설정하고 Tailscale은 선택적으로 `tailscale serve`로 설정합니다. 어느 쪽이든 릴레이에는 `tls` 설정이 필요하지 않습니다. [외부 접속](/ko/operate/external-access)을 참고하세요.
:::

<a id="_3-인증서-방식-smooth-선택-시"></a>

## 3. 인증서 방식(Smooth를 선택한 경우) {#_3-certificate-method-when-smooth-is-chosen}

**Smooth**를 선택했다면 HTTPS 인증서를 가져올 곳을 선택하세요.

| 선택지 | 설명 |
|--------|---------|
| **Cloudflare DNS** / **Vercel DNS** | tapflow가 DNS 공급자의 API 토큰으로 Let's Encrypt 인증서를 발급하고 갱신합니다. 도메인을 입력하면 릴레이가 A 레코드를 릴레이 호스트의 LAN 주소로 지정하고 최신 상태로 유지합니다. |
| **Existing certificate** | 내부 인증 기관에서 발급받은 인증서처럼 이미 보유한 인증서와 키의 경로를 입력하세요. 인증서는 직접 갱신해야 합니다. |

DNS 공급자를 선택하면 `init`이 `<data directory>/.env`를 만들고 공급자의 토큰을 넣을 빈 줄을 추가합니다. 토큰 이름은 `TAPFLOW_CLOUDFLARE_TOKEN` 또는 `TAPFLOW_VERCEL_TOKEN`입니다. 그 줄에 토큰을 붙여 넣으세요. Vercel 팀 계정을 사용한다면 `TAPFLOW_VERCEL_TEAM_ID`도 추가하세요. 예전 tapflow가 만든 `.tapflow-data/` 디렉터리가 설치에 남아 있으면 `init`은 `.env`를 만들지 않습니다. 먼저 `tapflow migrate data-dir`를 실행한 뒤 설치 디렉터리의 `.tapflow/data/.env`에 토큰을 추가하세요. HTTPS 모드와 키 전체는 [HTTPS(보안 컨텍스트)](/ko/reference/configuration#https-secure-context)를 참고하세요.

## 4. Lean 모드 {#_4-lean-mode}

Lean 모드를 사용하면 이 컴퓨터의 에이전트가 시작하는 시뮬레이터와 에뮬레이터의 메모리 사용량을 줄일 수 있습니다.

| 선택지 | 설명 |
|--------|---------|
| **Off** | 기기에서 모든 백그라운드 서비스를 실행합니다. 기본 설정입니다. |
| **On** | iOS 18.5 이상에서는 에이전트가 부팅하는 시뮬레이터의 정해진 백그라운드 서비스 목록을 끕니다. 시뮬레이터당 메모리를 약 4분의 1 적게 사용합니다. Android에서는 기본 제공 Google 앱 네 개를 비활성화된 상태로 유지합니다. 에뮬레이터당 메모리를 5분의 1보다 조금 적게 절약합니다(API 34에서 측정). |

답변은 `tapflow.config.json`의 `agent.lean`에 저장됩니다. 이 값을 변경하거나 `TAPFLOW_LEAN=on` 또는 `TAPFLOW_LEAN=off`로 한 번의 실행에 한해 덮어쓰세요. 꺼지는 항목과 켜진 상태로 유지되는 항목은 [Lean 모드(에이전트)](/ko/reference/configuration#lean-mode-에이전트)를 참고하세요.

<a id="데이터-디렉토리의-env-—-비밀-보관"></a>

## 데이터 디렉터리의 .env에 시크릿 보관 {#the-data-directory-s-env-—-holding-secrets}

<a id="secrets-env"></a>

모든 릴레이 시크릿은 `<data directory>/.env`에 한 줄에 하나씩 넣습니다. 기본 설치에서는 `~/.tapflow/data/.env`입니다. DNS 공급자 토큰, `JWT_SECRET`, SMTP 비밀번호와 그 밖의 모든 릴레이 시크릿을 여기에 보관하면 `tapflow.config.json`에 넣지 않아도 됩니다.

```ini
TAPFLOW_CLOUDFLARE_TOKEN=
JWT_SECRET=
SMTP_PASS=
```

- **읽는 시점**: 모든 `tapflow` 명령은 설치 디렉터리와 데이터 디렉터리를 찾은 뒤 설정을 불러오면서 이 파일을 읽습니다. 따라서 PM2나 launchd로 실행하는 릴레이에도 별도로 export하지 않아도 시크릿이 전달됩니다.
- **값의 우선순위**: 셸에 설정한 변수, `.env`, `tapflow.config.json` 순입니다.
- **권한**: `init`은 파일을 생성한 사람만 읽을 수 있도록 만듭니다(`0600`). 직접 파일을 만들었다면 `chmod 600`을 실행하세요. 다른 사람이 파일에 접근할 수 있으면 모든 `tapflow` 명령이 경고를 출력하지만 파일은 읽습니다.
- **`TAPFLOW_DATA_DIR`을 설정한 경우**: 명령은 `init`이 만든 데이터 디렉터리가 아니라 그 디렉터리의 `.env`를 읽습니다. 릴레이 시크릿도 그쪽에 넣으세요.
- **설정할 수 없는 값**: `TAPFLOW_HOME`과 `TAPFLOW_DATA_DIR`은 `.env`의 위치를 결정하므로 이 파일에서 설정할 수 없습니다. `IDLE_TIMEOUT_MS`도 릴레이가 이 파일을 읽기 전에 읽으므로 설정할 수 없습니다. 셸이나 서비스 환경에서 설정하세요. 데이터 디렉터리는 `tapflow.config.json`의 `local.dataDir`로도 정할 수 있습니다.

<a id="생성되는-파일"></a>

<a id="what-gets-created"></a>

<a id="무엇이-어디에-있나"></a>

## 파일별 위치 {#what-lives-where}

설치 디렉터리에는 이 컴퓨터의 tapflow가 들어갑니다. 플로우 파일은 설치에 포함되지 않습니다. 테스트할 코드 옆인 앱 저장소에 두세요.

```text
~/.tapflow/              ← 이 컴퓨터의 설치 디렉터리
  tapflow.config.json
  AGENTS.md
  CLAUDE.md
  data/                  ← 데이터베이스, 업로드한 빌드, 시크릿; 릴레이를 처음 시작할 때 채워짐
    .env                 ← DNS 공급자를 선택한 경우에만 init이 생성

your-app/                ← 앱 저장소: 리뷰하고 커밋하며 CI에서 실행
  .tapflow/
    flows/               ← 커밋하는 플로우 YAML
    artifacts/           ← `tapflow flow run`의 실패 스크린샷; .gitignore에 추가
```

앱 저장소에 커밋한 플로우는 `git clone`으로 가져올 수 있으며 CI도 저장소를 체크아웃할 때 가져옵니다. 릴레이의 데이터베이스, 업로드한 빌드, JWT 시크릿은 저장소에 없으므로 복원하려면 백업이 필요합니다([백업과 상시 운영](/ko/operate/relay-operations)). 서버의 `/var/lib/tapflow`처럼 다른 위치에 설치하려면 `TAPFLOW_HOME`을 설정하세요([systemd 예제](/ko/operate/relay-operations#systemd-linux-릴레이-서버)).

<a id="명령이-쓰는-설치-디렉토리"></a>

## 명령이 사용하는 설치 디렉터리 {#which-install-a-command-uses}

모든 명령은 다음 순서에 따라 같은 방식으로 설치 디렉터리를 결정합니다.

| | 설치 디렉터리 |
|---|---|
| `TAPFLOW_HOME`이 설정됨 | 지정한 디렉터리 |
| 현재 디렉터리가 이미 설치 디렉터리임: `tapflow.config.json`이 있거나 데이터가 들어 있는 `.tapflow/data` 또는 `.tapflow-data`가 있음 | 현재 디렉터리 |
| 그 외 | `~/.tapflow` |

두 번째 규칙은 tapflow에 홈 디렉터리가 생기기 전에 만든 설치가 기존 위치에서 계속 작동하도록 합니다. 같은 이유로 설치 디렉터리가 `~/.tapflow`(표의 마지막 행)인데 그 안에 `tapflow.config.json`이 없고 `~/tapflow.config.json`이 있으면 명령은 그 파일을 읽습니다. `init --force`도 그 파일을 덮어씁니다. `tapflow start`와 `tapflow relay start`는 찾은 설치 디렉터리, 설정 파일, 데이터 디렉터리를 출력합니다.

`TAPFLOW_HOME=/var/lib/tapflow tapflow init`을 실행하면 그 디렉터리를 생성하며 이후 같은 변수를 설정해 실행하는 모든 명령이 그 디렉터리를 사용합니다. `TAPFLOW_HOME`에 존재하지 않는 디렉터리를 지정하면 `tapflow start`, `relay start`, `agent start`, `status`, `logs`, `admin init`은 다른 곳에서 빈 설치를 시작하지 않고 오류와 함께 중단됩니다.

tapflow 전용 디렉터리에 새로 설치하면 데이터를 `<install>/data`에 보관합니다. 앱 저장소처럼 다른 용도도 있는 디렉터리에 설치하면 `.tapflow/data`를 사용합니다. 이미 `.tapflow/data` 또는 `.tapflow-data`가 있는 설치는 기존 디렉터리를 계속 사용하며 `init`은 나중에 디렉터리 구조가 바뀌지 않도록 그 위치를 `local.dataDir`에 기록합니다.

`tapflow.config.json`의 모든 키와 각 키에 대응하는 환경 변수는 [설정 파일](/ko/reference/configuration)을 참고하세요.

<a id="코딩-에이전트에게-tapflow-묻기"></a>

## 코딩 에이전트에게 tapflow 질문하기 {#asking-a-coding-agent-about-tapflow}

`init`이 `AGENTS.md`에 기록하는 tapflow 섹션은 코딩 에이전트에게 기억에 의존하지 말고 [문서 색인](https://www.tapflow.dev/llms.txt)을 참고해 답하라고 지시합니다. 또한 페이지를 Markdown으로 읽는 방법과 이 설치의 시크릿이 들어 있는 파일을 알려 주고 `tapflow --version`을 변경 이력과 비교하라고 지시합니다. 설치 디렉터리에서 코딩 에이전트를 열면(`cd ~/.tapflow`) 설정도 읽고 `tapflow doctor`, `tapflow status`, `tapflow logs`도 실행할 수 있습니다.

`init`은 마커 사이의 내용만 교체하므로 직접 작성한 메모는 마커 밖에 두세요. 설치 디렉터리에 이미 `CLAUDE.md`가 있고 `@AGENTS.md`가 없다면 `init`은 파일을 편집하는 대신 그 줄을 추가하라고 알립니다.

<a id="배포-설정"></a>

## 배포 설정 {#deployment-configuration}

### JWT_SECRET {#jwt-secret}

`JWT_SECRET`이 설정되어 있지 않으면 릴레이는 처음 시작할 때 무작위 JWT 시크릿을 생성해 데이터 디렉터리에 보관합니다. 파일 이름은 `jwt-secret`이며 생성한 사람만 읽을 수 있습니다. 릴레이가 하나라면 추가 설정은 필요하지 않습니다.

릴레이 인스턴스 간에 시크릿 하나를 공유하는 경우처럼 고정값이 필요할 때만 설정하세요. 최소 32자여야 하며 더 짧으면 모든 `tapflow` 명령이 중단됩니다. 다음 명령으로 생성하세요.

```sh
openssl rand -hex 32
```

[데이터 디렉터리의 `.env`](#secrets-env)에 `JWT_SECRET=` 줄을 추가하세요. 나중에 값을 바꾸면 모든 팀원이 한꺼번에 로그아웃되므로 시크릿이 유출되었거나 모두를 로그아웃시키려는 경우에만 변경하세요.

### tapflow.config.json {#tapflow-config-json}

릴레이는 설치 디렉터리에서 `tapflow.config.json`을 읽습니다. 서버에서는 서비스의 환경과 `tapflow` 명령을 실행하는 셸 모두에 `TAPFLOW_HOME`을 설정해 같은 설치를 사용하도록 하세요.

<a id="다음-단계"></a>

## 다음 단계 {#next-step}

릴레이와 에이전트를 시작하세요.

```sh
tapflow start
```

Mac 한 대, 별도 호스트 또는 Docker에서 릴레이를 실행하는 방법은 [배포 방식 선택](/ko/operate/deployment)을 참고하세요. 팀원이 사무실 밖에서 접속하는 방법은 [외부 접속](/ko/operate/external-access)을 참고하세요.
