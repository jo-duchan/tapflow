---
title: CLI 레퍼런스
description: "doctor, setup, init, admin init, start, relay start, agent start, devices, boot, reset, status, logs, build upload, build latest, flow run, flow import, token, migrate 명령까지 tapflow CLI의 모든 명령과 플래그, 기본값, 종료 코드를 안내합니다."
---

# CLI 레퍼런스

`tapflow`의 모든 명령과 옵션, 기본값, 종료할 때 출력하는 내용과 종료 코드를 안내합니다. 처음 설치할 때 명령을 실행하는 순서는 [빠른 시작](/ko/get-started/quick-start)을 참고하세요. 모든 명령에 `--help`와 `--version`도 사용할 수 있습니다.

## 설치

::: code-group

```sh [npm]
npm install -g tapflow
```

```sh [yarn]
yarn global add tapflow
```

```sh [pnpm]
pnpm add -g tapflow
```

:::

업데이트하려면 다음 명령을 실행하세요.

```sh
npm update -g tapflow
```

pnpm으로 설치했다면 대신 `pnpm add -g tapflow@latest`를 실행하세요.

## 명령이 연결할 릴레이 주소 {#relay-address}

릴레이와 통신하는 명령은 주소를 선택하는 방식이 서로 다릅니다. `--relay`가 항상 우선합니다. `--relay`가 없으면 다음 주소를 사용합니다.

| 명령 | 사용하는 주소 |
|---|---|
| `agent start`, `status`, `admin init` | `tapflow.config.json`의 `relay.url`(`TAPFLOW_RELAY_URL`이 덮어씀), 없으면 이 컴퓨터의 `local.port`(기본 4000) |
| `logs` | 이 컴퓨터의 `local.port`. `relay.url`은 읽지 않습니다. |
| `build upload`, `build latest`, `flow run` | `ws://localhost:4000`. `relay.url`과 `TAPFLOW_RELAY_URL` 모두 읽지 않습니다. |
| `token set`, `token status` | `TAPFLOW_RELAY_URL`, 없으면 `ws://localhost:4000`. `relay.url`은 읽지 않습니다. |

설정에 `tls` 섹션이 있으면 `status`는 이 컴퓨터에 `wss://`를 사용합니다. `admin init`과 `logs`는 `ws://` 주소를 `http://`로, `wss://` 주소를 `https://`로 바꿉니다. 이 컴퓨터를 사용할 때(`logs`는 항상, `admin init`은 `relay.url`이 없을 때) 설정에 `tls` 섹션이 있으면 `https://localhost:<port>`, 없으면 `http://localhost:<port>`를 사용합니다.

## `tapflow doctor`

이 컴퓨터에서 tapflow를 실행할 수 있는지 확인합니다. 플랫폼을 생략하면 iOS(macOS에서만)와 Android를 검사합니다. 하나만 검사하려면 `ios` 또는 `android`를 지정하세요.

```sh
tapflow doctor
tapflow doctor ios
tapflow doctor android
```

| 옵션 | 설명 |
|--------|-------------|
| `[platform]` | `ios` 또는 `android`. 생략하면 iOS는 macOS에서만 검사하고 Android는 항상 검사합니다. |
| `--json` | `{ ok, common, ios, android }`를 색상 없이 JSON으로 출력합니다. 검사하지 않은 플랫폼은 `null`입니다. |

검사할 때 시뮬레이터나 AVD가 부팅되어 있을 필요는 없습니다. 세션에서 필요할 때 부팅합니다.

- **공통**: Node.js 버전(22.14 이상, Node.js 23은 23.6 이상)과 포트 4000의 사용 가능 여부를 검사합니다. `local.port` 값과 관계없이 포트 4000을 검사하며 실행 중인 릴레이를 포함해 포트가 이미 사용 중이면 실패합니다.
- **iOS**(macOS에서만): Xcode, `xcrun simctl`, 시뮬레이터, 네트워크 필터, 네트워크 훅과 훅의 심볼, Lean 모드를 검사합니다. Xcode가 없거나 선택되지 않았으면 Xcode, 네트워크 필터, 네트워크 훅만 검사합니다. 다른 OS에서 `tapflow doctor ios`를 실행하면 `iOS testing requires macOS.` 경고 하나를 출력합니다.
- **Android**: Android SDK, adb, aapt(build-tools), AVD, Lean 모드를 검사합니다. SDK가 없으면 실패하고 AVD가 없으면 경고합니다.

네트워크 필터는 [네트워크 제어](/ko/testing/network-control)에서 iOS에 필요한 확장 프로그램입니다. 필터가 없어도 세션은 작동하므로 검사 결과는 경고로 표시합니다. **Network filter** 줄에는 필터가 설치되고 승인되어 켜져 있는지 표시합니다. 설치와 승인이 끝나면 두 번째 줄인 **Network filter version**에서 `/Applications`의 앱과 그 안의 확장 프로그램을 현재 tapflow에 포함된 버전과 비교하고 그중 버전이 뒤처진 쪽을 표시합니다. 교체한 확장 프로그램은 Mac을 재시동할 때까지 이전 버전으로 계속 실행하며 버전 줄에는 재시동을 기다린다고 표시합니다. 필터 설치와 승인, 복구 방법은 [iOS 네트워크 확장](/ko/operate/network-extension)을 참고하세요.

네트워크 훅은 tapflow가 앱을 오프라인으로 전환하려고 주입하는 라이브러리입니다. 훅이 없어도 앱은 오류 없이 시작하지만 tapflow에서 앱을 실행한 뒤에도 네트워크 제어에서 계속 tapflow로 앱을 실행하라고 요청합니다. 훅은 tapflow에 포함되어 있으므로 훅이 없다면 설치가 손상된 것입니다. tapflow를 다시 설치하세요. 훅이 없을 때도 경고합니다.

검사 하나라도 실패하면 `1`로 종료합니다. 경고만 나온 검사는 실패로 처리하지 않습니다. `--json`도 같은 방식으로 종료합니다.

실패한 검사별 해결 방법은 [`tapflow doctor` 검사가 실패함](/ko/troubleshooting/install-and-agents#tapflow-doctor-failures)을 참고하세요. 전체 절차는 [환경 준비](/ko/operate/environment-setup)에서 안내합니다.

## `tapflow setup`

이 컴퓨터에 플랫폼별 필수 구성 요소를 설치합니다. 플랫폼을 생략하면 자동으로 감지하며 `ios` 또는 `android`를 지정할 수도 있습니다.

```sh
tapflow setup
tapflow setup ios
tapflow setup android
```

| 옵션 | 설명 |
|--------|-------------|
| `[platform]` | `ios` 또는 `android`. 생략하면 macOS에서는 iOS를, `adb`를 찾으면 Android를 설정합니다. macOS, Linux 또는 Windows에서 `adb`가 없으면 대화형 터미널에서 Android도 설정할지 묻습니다. |

Homebrew, JDK, iOS 시뮬레이터 런타임, 네트워크 필터를 설치하기 전, sudo가 필요한 Xcode 단계와 오디오 권한 요청 전, Linux와 Windows에서 Android SDK를 설치하기 전, Android 에뮬레이터를 만들기 전에 묻고 대화형 터미널에서만 설치합니다(stdin과 stdout이 모두 터미널인 경우). macOS에서는 Android SDK 도구와 패키지를 묻지 않고 설치하며 라이선스에도 자동으로 동의합니다. 그 밖의 환경에서는 아무것도 설치하지 않고 빠진 항목을 나열합니다. macOS에서는 Homebrew가 없으면 먼저 설치하며 Linux와 Windows에서는 Homebrew를 사용하지 않습니다.

- **iOS**: Xcode의 App Store 페이지를 열고 기다린 뒤 Xcode를 선택하고 라이선스에 동의하며 최초 실행을 마칩니다(`sudo`). 이어서 iOS 시뮬레이터 런타임을 다운로드하고 오디오 녹음 권한을 요청하며 네트워크 필터를 설치합니다.
- **Android(macOS)**: JDK를 설치하고 `~/Library/Android/sdk`에 SDK를 설치합니다. SDK에는 명령줄 도구, platform-tools, 에뮬레이터, 시스템 이미지가 포함되며 Android Studio는 포함되지 않습니다. 이어서 `tapflow-compact`, `tapflow-phone`, `tapflow-large`, `tapflow-tablet` AVD를 만듭니다. AVD가 하나라도 이미 있으면 만들지 않습니다.
- **Android(Linux)**: JDK를 설치하고, SDK는 `ANDROID_HOME` 또는 `ANDROID_SDK_ROOT`가 설정되어 있으면 그 경로에, 둘 다 없으면 `~/Android/Sdk`에 설치합니다. SDK가 이미 있으면 빠진 패키지만 설치합니다. 직접 만든 AVD가 있고 `tapflow-*` AVD는 없으면 AVD를 만들지 않으며, `tapflow-*` AVD가 있으면 빠진 AVD를 만들지 묻습니다. 셸이 bash나 zsh이면 먼저 묻고 나서 `ANDROID_HOME`과 SDK 도구 폴더를 `~/.bashrc` 또는 `~/.zshrc`에 추가하며, 다른 셸이면 직접 추가할 줄을 안내합니다. 마지막에 KVM 하드웨어 가속을 확인합니다. 명령줄 도구의 압축을 풀려면 `unzip`이 필요합니다. x64 호스트가 필요합니다. Google의 Android SDK는 Linux arm64용 에뮬레이터 패키지를 제공하지 않으므로 에뮬레이터가 이미 설치되어 있지 않으면 arm64에서 중단하며, AVD는 `x86_64` 시스템 이미지를 사용합니다.
- **Android(Windows)**: SDK는 `%LOCALAPPDATA%\Android\Sdk`에 설치합니다. `ANDROID_HOME` 또는 `ANDROID_SDK_ROOT`가 설정되어 있으면 그 경로에 설치하며 SDK가 이미 있으면 빠진 패키지만 설치합니다. 사용자 환경에 `ANDROID_HOME`과 SDK 도구 폴더를 추가하고 사용자 PATH의 `%VARIABLE%` 항목은 그대로 둡니다. 환경 변수 쓰기에 실패하면 직접 설정할 내용을 안내합니다. 직접 만든 AVD가 있고 `tapflow-*` AVD는 없으면 AVD를 만들지 않습니다. `tapflow-*` AVD가 있으면 빠진 AVD를 만들지 묻습니다. 마지막으로 에뮬레이터의 하드웨어 가속 여부를 안내합니다. Windows on Arm에서는 에뮬레이터가 실행되지 않는다고 안내하고 아무것도 다운로드하지 않습니다.

네트워크 필터 설치에 동의하면 [`tapflow migrate net-filter`](#tapflow-migrate-net-filter)와 같은 방식으로 설치하며 macOS 승인도 받습니다. 대화형 터미널이 아니면 설치하지 않고 `SETUP INCOMPLETE`로 설정을 마칩니다. 나중에 설치하거나 설치를 거절한 뒤 다시 설치하려면 그 명령을 실행하세요.

macOS와 Linux에서는 setup이 `ANDROID_HOME`을 설정하고 SDK 도구 폴더를 `PATH`에 추가하므로, `tapflow doctor`를 실행하기 전에 새 터미널을 열거나 `exec $SHELL`을 실행하세요. Windows에서는 새 터미널을 여세요.

모든 단계가 준비되면 `0`으로 종료하고 `SETUP INCOMPLETE`를 출력하면 `1`로 종료합니다. 이 기준은 `doctor`보다 엄격합니다. 설정하도록 요청받았으나 마치지 못한 단계는 `doctor`에서 경고만 하더라도 실패로 셉니다. 감지된 플랫폼이 없으면 경고하고 `0`으로 종료합니다.

전체 절차는 [환경 준비](/ko/operate/environment-setup)를 참고하세요.

## `tapflow init`

이 컴퓨터의 설치 디렉터리를 설정합니다. `TAPFLOW_HOME`이나 현재 디렉터리에서 달리 지정하지 않으면 `~/.tapflow`를 사용합니다([명령이 사용하는 설치 디렉터리](/ko/operate/configure#which-install-a-command-uses)). `init`은 디렉터리가 없으면 만들고 다음 파일을 작성합니다.

- `tapflow.config.json`
- 코딩 에이전트가 읽는 `AGENTS.md`와 `CLAUDE.md`(아래 조건 참고)
- `<data directory>/.env`. 인증서에 사용할 DNS 공급자를 선택한 경우에만 작성합니다.

```sh
tapflow init
```

| 옵션 | 설명 |
|--------|-------------|
| `--tunnel <provider>` | `tailscale` 또는 `rathole`. 모든 질문을 건너뜁니다. |
| `--force` | 기존 `tapflow.config.json`을 덮어쓰고 새로 작성합니다. |

대화형 터미널에서 `--tunnel` 없이 실행하면 터널을 묻습니다. 터널을 사용하지 않으면 스트리밍 방식(HTTP 또는 HTTPS)을 묻고 HTTPS를 선택하면 인증서의 출처를 묻습니다. macOS이거나 `adb`를 찾은 곳에서는 Lean 모드도 묻습니다. 답변은 `tunnel`, `tls`, `agent.lean`에 저장합니다. 대화형 터미널이 아닌 곳에서 `--tunnel` 없이 실행하면 터널이 없는 설정을 작성합니다. 각 질문은 [tapflow 설정](/ko/operate/configure)에서 설명합니다.

- `CLAUDE.md`는 설치 디렉터리가 `~/.tapflow`처럼 tapflow 전용이고 파일이 없을 때만 만듭니다. 설치 디렉터리가 홈 디렉터리라면 `AGENTS.md`와 `CLAUDE.md`를 모두 작성하지 않습니다.
- 다시 실행하면 설정은 유지하고 `AGENTS.md`의 tapflow 섹션을 갱신합니다(`CONFIG KEPT`). `--force`를 사용하면 새 설정을 작성합니다.
- 이미 설정이 있는 설치 디렉터리에서 `--tunnel`을 사용하면 `CONFIG EXISTS`를 출력하고 `1`로 종료합니다. 설정을 유지하면 플래그가 무시되기 때문입니다. 그 터널로 새 설정을 쓰려면 `--force`를 함께 지정하세요. 알 수 없는 `--tunnel` 값도 `1`로 종료합니다.

새 설치 디렉터리에서 `--tunnel tailscale`을 사용한 출력입니다.

```text
  ┌───────────────────────────────────────────────────────────────────────┐
  │  ✓  CONFIG CREATED                                                    │
  └───────────────────────────────────────────────────────────────────────┘
     Install dir: /Users/you/.tapflow (default)
     tapflow.config.json created.
     Tunnel: tailscale
     AGENTS.md created for your coding agent.
     CLAUDE.md created (imports AGENTS.md).
     Ask your coding agent about tapflow from here: cd /Users/you/.tapflow
     Next: tapflow start
```

터널이 없으면 `Tunnel:` 줄을 출력하지 않습니다. `init`이 git 저장소에서 `.gitignore`를 만들거나 업데이트하면 `tapflow.config.json created.` 다음에 그 내용을 알리는 줄이 나옵니다.

다른 위치에 설치 디렉터리를 설정하려면 다음 명령을 실행하세요.

```sh
TAPFLOW_HOME=/var/lib/tapflow tapflow init
```

## `tapflow admin init`

브라우저를 사용할 수 없는 릴레이 호스트에서 터미널로 첫 Admin 계정을 만듭니다. 그 밖의 경우에는 대시보드의 `/setup` 페이지에서 만드세요. 대시보드를 처음 실행하면 이 페이지가 열립니다.

```sh
tapflow admin init
```

| 옵션 | 설명 |
|--------|-------------|
| `--relay <url>` | 릴레이 URL. 기본값: [`relay.url`, 없으면 이 컴퓨터](#relay-address). |

릴레이가 실행 중이어야 합니다. 명령이 이메일과 최소 8자의 비밀번호를 물으므로 대화형 터미널이 필요합니다. CI처럼 대화형 터미널이 없으면 `1`로 종료합니다.

릴레이는 자신의 컴퓨터(localhost)에서 보낸 요청에만 첫 계정을 만들므로 릴레이 호스트에서 명령을 실행하세요. 릴레이가 요청을 거부하면 `403`으로 응답하며 다른 컴퓨터에서 요청해 거부한 경우에도 CLI는 `Already initialized`를 출력합니다. 릴레이 호스트의 `relay.url`이 다른 주소를 가리키면 설정에 `tls` 섹션이 있을 때(릴레이가 HTTPS로만 서비스함) `--relay https://localhost:<port>`를, 없으면 `--relay http://localhost:<port>`를 지정하세요. `tls` 섹션이 있는 릴레이의 기본 주소는 `https://localhost:<port>`이지만 `relay.url`이 비어 있을 때만 적용되며, `relay.url`이 있으면 그 값을 그대로 사용합니다. 루프백 주소(`localhost`, `127.0.0.1`, `[::1]`)에서는 릴레이의 인증서를 검증하지 않고, 그 밖의 주소는 검증합니다. 릴레이의 도메인 주소는 이 컴퓨터가 아니므로 릴레이가 요청을 거부합니다. CLI가 없는 Docker 컨테이너에서는 [Docker 컨테이너에서 첫 Admin 계정 만들기](/ko/reference/configuration#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email)를 참고하세요.

```text
◇  Admin email
│  admin@yourteam.com
│
◇  Password
│  ▪▪▪▪▪▪▪▪

  ✓  Creating admin account...

  ┌────────────────────────────────────────┐
  │  ✓  Admin account created              │
  └────────────────────────────────────────┘
     Email: admin@yourteam.com

  →  Open http://localhost:4000 to sign in
```

릴레이에 연결할 수 없거나 릴레이가 요청을 거부하면 `1`로 종료하고 프롬프트를 취소하면 `0`으로 종료합니다.

## `tapflow start`

컴퓨터 한 대에서 릴레이와 에이전트를 함께 시작합니다. 사용할 수 있는 플랫폼이 없으면 릴레이만 시작합니다.

```sh
tapflow start
```

| 옵션 | 설명 |
|--------|-------------|
| `--platform <ios\|android\|all>` | 시작할 플랫폼. 기본값: 이 컴퓨터에서 실행할 수 있는 모든 플랫폼. 알 수 없는 값이면 `UNKNOWN PLATFORM`을 출력하고 중단합니다. |
| `--device <name>` | 이름이나 ID가 정확히 일치하는 기기만 제공합니다. iOS 시뮬레이터의 이름이나 UDID, Android AVD의 이름이나 `avd:<AVD name>`을 지정합니다. 기본값: 모든 기기. 세션에서 필요할 때 기기를 부팅합니다. |

에이전트는 이 컴퓨터의 `local.port`에서 릴레이에 연결합니다. `agent start`와 달리 `start`는 이 컴퓨터에서 다른 에이전트가 이미 실행 중인지 확인하지 않습니다. Ctrl+C를 누르면 `0`으로, `SIGTERM`을 받으면 `143`으로 종료합니다.

::: info 팀 배포
릴레이가 별도 서버에서 실행 중이라면 대신 `tapflow relay start`와 `tapflow agent start`를 사용하세요.
:::

## `tapflow relay start`

별도 호스트에서 릴레이만 시작합니다.

```sh
tapflow relay start
```

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--port <n>` | `local.port`(기본 4000) | 수신할 포트, 1–65535 |
| `--tunnel <provider>` | — | 값만 검사하고 터널을 선택하는 데는 사용하지 않습니다. 이 플래그가 있든 없든 `tapflow.config.json`의 `tunnel` 섹션에서 터널을 선택하고 시작합니다. `tunnel` 섹션 없이 `--tunnel`을 지정하거나 `tailscale`, `rathole`이 아닌 값을 지정하면 `TUNNEL CONFIG ERROR`를 출력하고 중단합니다. |

`tunnel` 섹션이 있으면 릴레이가 시작할 때 터널을 띄웁니다. `TAPFLOW_TUNNEL_TOKEN`이 없으면 `rathole` 터널은 시작하지 않고 릴레이가 경고한 뒤 터널 없이 실행합니다. `tunnel.ssh`를 설정하면 VPS에 rathole 서버가 없을 때 tapflow가 설치하고 릴레이가 시작할 때마다 서버를 재시작합니다.

터널이 시작되면 배너에 공개 URL을 출력합니다(`Public :`). 터널이 실패해도 릴레이는 터널 없이 계속 실행합니다.

시작할 수 없으면(`INVALID CONFIG`, `TUNNEL CONFIG ERROR`, 사용 중인 포트, 불러올 수 없는 인증서) `1`로, Ctrl+C를 누르면 `0`으로 종료합니다.

모든 `tunnel` 키와 예제는 [터널](/ko/reference/configuration#터널)에서, 전체 설정 방법은 [외부 접속](/ko/operate/external-access)에서 안내합니다.

## `tapflow agent start`

에이전트만 시작하고 릴레이에 연결합니다. 릴레이는 시작하지 않습니다.

```sh
tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
```

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--relay <url>` | [`relay.url`, 없으면 이 컴퓨터](#relay-address) | `ws://` 또는 `wss://`로 시작하는 릴레이 WebSocket 주소. `relay.url`을 `http://` 또는 `https://`로 작성한 경우를 포함해 다른 스킴을 사용하면 `INVALID CONFIG`를 출력하고 중단합니다. 릴레이가 HTTPS로 서비스하더라도 이 컴퓨터의 기본값은 `ws://`이므로 이런 릴레이에는 `--relay wss://localhost:<port>`를 지정하세요. |
| `--platform <ios\|android\|all>` | 사용 가능한 모든 플랫폼 | iOS는 macOS에서, Android는 `adb`가 `PATH`에 있는 곳에서 사용할 수 있습니다. 알 수 없는 값이면 `UNKNOWN PLATFORM`을 출력하고 중단합니다. |
| `--device <name>` | 모든 기기 | 이름이나 ID가 정확히 일치하는 기기만 제공합니다. iOS 시뮬레이터의 이름이나 UDID, Android AVD의 이름이나 `avd:<AVD name>`을 지정합니다. |
| `--token <pat>` | `TAPFLOW_AGENT_TOKEN` | **Agent** 유형 토큰(스코프 `agent`). 릴레이 호스트의 `localhost`를 통하는 연결이 아니면 필요합니다. 옵션이 환경 변수보다 우선합니다. [다른 호스트의 릴레이에 연결](/ko/operate/agents#원격-릴레이-인증)을 참고하세요. |

에이전트를 실행하는 컴퓨터에서는 플랫폼별로 에이전트 하나를 실행합니다. 다음 경우에는 시작하지 않습니다.

| 배너 | 원인 |
|---|---|
| `AGENT ALREADY RUNNING` | 이 컴퓨터에서 같은 플랫폼의 에이전트가 실행 중입니다. |
| `CLAIM LEFT BY ANOTHER ACCOUNT` | 이 Mac의 다른 macOS 계정이 에이전트 점유 정보를 남겼습니다. |
| `NO PLATFORM AVAILABLE` | 이 컴퓨터에서 두 플랫폼 모두 실행할 수 없습니다. |
| `<PLATFORM> CONNECTION FAILED` | 첫 번째 플랫폼이 연결하지 못했습니다. 배너에 이유를 표시합니다. |

각 경우 `1`로 종료합니다. 한 플랫폼이 연결된 뒤 다른 플랫폼이 실패하면 경고만 표시하고 연결된 플랫폼은 계속 실행합니다. 에이전트는 Ctrl+C를 누르면 `0`으로, `SIGTERM`을 받으면 `143`으로 종료합니다. 계속 실행하려면 [에이전트 시작](/ko/operate/agents#start-the-agent)을 참고하세요.

## `tapflow devices`

이 컴퓨터에서 부팅되었거나 사용할 수 있는 시뮬레이터와 에뮬레이터를 나열합니다. 기기가 없어도(`NO DEVICES FOUND`) 항상 `0`으로 종료합니다.

```sh
tapflow devices
```

## `tapflow boot`

이름이나 UDID로 시뮬레이터를 부팅하거나 AVD 이름으로 에뮬레이터를 부팅합니다. Android AVD는 `PATH`의 `emulator`로 찾습니다. macOS에서는 그 전에 iOS 시뮬레이터부터 찾습니다.

```sh
# iOS
tapflow boot "iPhone 16 Pro"
tapflow boot 822F00B0-D9CF-4B78-8EDD-6322974E4079

# Android (AVD name)
tapflow boot Pixel_8
```

Android AVD는 백그라운드에서 시작합니다. 시작 여부는 `tapflow devices`를 실행해 확인하세요. 기기가 이미 부팅되어 있으면 `0`으로 종료합니다. 일치하는 이름이 없으면 `DEVICE NOT FOUND`를 출력하고 `1`로 종료합니다. 시뮬레이터 부팅에 실패해도 `1`로 종료합니다.

`tapflow boot`는 에이전트 없이 기기를 직접 시작하므로 이때는 에이전트가 [Lean 모드](/ko/reference/configuration#lean-mode-에이전트)를 적용하지 않습니다. Lean 모드가 앞서 비활성화한 Android 앱은 에뮬레이터 안에서 계속 비활성화되어 있습니다.

## `tapflow reset`

이 컴퓨터의 모든 iOS 시뮬레이터와 Android 에뮬레이터를 종료합니다. 팀원이 세션에서 쓰고 있는 기기도 종료합니다.

```sh
tapflow reset
```

먼저 확인합니다(`[y/N]`). `y`로 시작하는 답변을 입력하면 계속 진행하고 그 밖의 답변을 입력하면 `Aborted.`를 출력합니다. 항상 `0`으로 종료합니다.

## `tapflow status`

릴레이에 연결된 에이전트와 기기를 나열합니다. 사용 중인 기기는 `◉`로 표시하고 활성 세션 수에 포함합니다. AI 에이전트나 플로우 실행이 사용 중인 기기에는 `← ann@example.com (mcp)`처럼 로그인한 사용자와 클라이언트를 함께 표시합니다. 릴레이 호스트에서 로그인하지 않고 연결한 클라이언트는 `local`로 표시합니다. 팀원이 사용 중인 기기에는 이름을 표시하지 않습니다.

```sh
tapflow status
```

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--relay <url>` | [`relay.url`, 없으면 이 컴퓨터](#relay-address) | 릴레이 WebSocket URL. 릴레이 호스트에서 `relay.url`이 다른 주소를 가리키면 로컬 주소를 지정하세요. HTTP 릴레이에는 `ws://localhost:<port>`를, HTTPS로 서비스하는 릴레이에는 `wss://localhost:<port>`를 씁니다. |

`tapflow status`는 토큰을 보내지 않으므로 릴레이 호스트의 `localhost`를 통하는 요청에만 릴레이가 응답합니다. Docker의 릴레이는 응답할 수 없습니다. 이미지에 CLI가 없고 컨테이너 밖의 CLI는 다른 컴퓨터로 간주하기 때문입니다. 루프백 `wss://` 주소(`localhost`, `127.0.0.1`, `[::1]`)에서는 릴레이 인증서를 검사하지 않으며 다른 주소에서는 검사합니다. 5초 안에 응답이 없으면 연결을 중단하고 `1`로 종료합니다.

```text
  Connecting to ws://localhost:4000…

  ● agent  ◉ in use  ○ idle

  ● mac-mini-office.local  (iOS)
      ◉  iPhone 16 Pro  ← ann@example.com (mcp)
      ◉  iPhone 15
      ○  iPhone 14

  1 agent(s) · 3 device(s) · 2 active session(s)
```

## `tapflow logs`

릴레이가 메모리에 보관하는 최근 로그 항목을 표시합니다. 일부 이벤트만 이곳에 기록하며 릴레이의 전체 출력은 릴레이를 실행하는 터미널이나 서비스에 있습니다.

```sh
tapflow logs
```

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--relay <url>` | `http://localhost:<local.port>`, 설정에 `tls` 섹션이 있으면 `https://localhost:<local.port>` | 이 컴퓨터의 릴레이. 릴레이가 다른 포트에서 실행 중이면 설정하세요. `relay.url`은 읽지 않습니다. |
| `--lines <n>` | `100` | 표시할 항목 수, 최대 500개 |

릴레이는 자신의 호스트에만 이 항목을 표시하므로 릴레이 호스트에서 명령을 실행하세요. HTTPS로 서비스하는 릴레이에는 `https://localhost:<port>`로 연결하며, 루프백 주소(`localhost`, `127.0.0.1`, `[::1]`)에서는 릴레이의 인증서를 검증하지 않고 그 밖의 주소는 검증합니다. 다른 컴퓨터에서 실행하면 `403` 응답을 받고 CLI가 릴레이 호스트에서 대신 실행할 명령을 안내합니다. Docker에서는 컨테이너 밖의 CLI를 다른 컴퓨터로 간주하므로 `docker compose logs relay`를 사용하세요. 릴레이에 연결할 수 없거나 릴레이가 거부하면 `1`로 종료합니다.

## `tapflow build upload`

빌드를 릴레이에 업로드하고 `tapflow flow run --build`에 넘길 ID를 출력합니다. 업로드한 빌드는 다른 빌드와 똑같이 [App Center](/ko/testing/app-center)에 표시됩니다.

```sh
RELAY=ws://192.168.0.10:4000
BUILD_ID=$(tapflow build upload MyApp.app.zip --relay "$RELAY" --label main)
tapflow flow run .tapflow/flows/*.yaml --relay "$RELAY" --build "$BUILD_ID"
```

ID는 빌드를 업로드한 릴레이에서만 유효하므로 두 명령의 `--relay`에 같은 주소를 지정하세요. 이 컴퓨터의 4000 포트에서 실행 중인 릴레이라면 생략해도 됩니다.

iOS는 시뮬레이터 빌드가 든 `.app.zip`, `.tar.gz`, `.tgz`를, Android는 `.apk`를 받습니다([CI에서 올릴 수 있는 파일](/ko/operate/ci-distribution#prerequisites)). 표준 출력에는 ID만 나오고 진행 상황과 오류는 표준 오류로 나오므로 스크립트에서 ID를 바로 변수에 담을 수 있습니다.

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--relay <url>` | `ws://localhost:4000` | 릴레이 URL. `relay.url`과 `TAPFLOW_RELAY_URL`은 읽지 않습니다. |
| `--token <token>` | `TAPFLOW_TOKEN`, 다음으로 [토큰 파일](/ko/ai-agents/mcp-server#token-file) | 소유자가 Viewer가 아닌 API 유형 토큰(`view, builds:write`). 이 컴퓨터의 릴레이에 업로드할 때도 필요합니다. |
| `--label <text>` | — | 브랜치 이름처럼 빌드에 붙이는 메모. `build latest --label`로 빌드를 찾을 때 사용합니다. 100자를 넘으면 잘립니다. |
| `--status <status>` | — | 빌드의 첫 [리뷰 상태](/ko/testing/app-center#review-status). `Backlog`, `In Progress`, `Done`, `Rejected` 중 하나입니다. |

파일을 읽을 수 없거나 토큰이 없거나 릴레이에 연결할 수 없거나 릴레이가 빌드를 거부하면 종료 코드 `2`로 마칩니다. 알 수 없는 옵션을 쓰거나 옵션 값이 잘못되었거나 비어 있을 때도 같습니다.

## `tapflow build latest`

릴레이에 있는 빌드 중 옵션에 맞는 가장 최근 빌드의 ID를 출력합니다. 야간 빌드처럼 다른 잡이 업로드한 빌드에서 플로우를 실행할 때 사용합니다.

```sh
tapflow build latest --platform ios --app com.example.app --label main
```

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--relay <url>`, `--token <token>` | `build upload`와 같음 | 빌드를 찾을 릴레이와 `builds:write` 스코프가 있는 토큰 |
| `--platform <platform>` | — | `ios` 또는 `android` 빌드만 찾습니다. |
| `--app <id>` | — | bundle ID나 패키지 이름이 일치하는 앱의 빌드만 찾습니다. |
| `--label <text>` | — | 라벨이 정확히 일치하는 빌드만 찾습니다. `main`으로 `main-2`를 찾지 않습니다. |
| `--status <status>` | — | 현재 리뷰 상태가 일치하는 빌드만 찾습니다. 예를 들어 `Done`이면 가장 최근에 업로드한 승인된 빌드를 찾습니다. |

조건에 맞는 빌드가 여러 앱에 걸쳐 있거나 한 앱의 두 플랫폼에 모두 있으면 하나를 고르는 대신 지정할 수 있는 `--platform`과 `--app` 값을 보여 주고 종료 코드 `2`로 마칩니다. 다른 앱이 업로드되었다고 CI 잡이 멈추지 않도록 CI에서는 `--platform`과 `--app`을 함께 지정하세요. 맞는 빌드가 없거나 토큰이 없거나 릴레이에 연결할 수 없거나 릴레이가 토큰을 거부할 때도 `2`로 마칩니다. 옵션 오류는 `build upload`와 같습니다.

## `tapflow flow run`

AI 모델 없이 저장한 플로우 파일을 재생합니다. 작성 방법은 [플로우 레퍼런스](/ko/automation/flows)를 참고하세요.

기본으로 실행에 사용하는 기기를 먼저 초기화합니다. iOS에서는 테스트 대상 앱뿐 아니라 기기의 모든 앱에 속한 키체인과 일부 개인정보 보호 권한도 초기화하므로 사람이 사용 중인 기기에서는 `--no-reset`을 지정하세요([초기화 대상](#flow-run-reset)).

```sh
tapflow flow run .tapflow/flows/login-smoke.yaml
```

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--relay <url>` | `ws://localhost:4000` | 릴레이 WebSocket URL. `relay.url`과 `TAPFLOW_RELAY_URL`은 읽지 않습니다. |
| `--token <token>` | `TAPFLOW_TOKEN`, 다음으로 [토큰 파일](/ko/ai-agents/mcp-server#token-file) | 원격 릴레이의 개인 액세스 토큰(PAT). 실행에는 `view`면 충분합니다. 실행을 기록하고 `--build`가 어떤 앱인지 확인하려면 `builds:write`도 필요하며 API 유형 토큰(스코프 `view, builds:write`)에 포함되어 있습니다. |
| `--session <id>` | — | 대상 세션 ID(MCP 서버의 `list_devices`에서 확인). 이름이 같은 기기가 여럿 있어 `--device`로 하나를 선택할 수 없을 때 사용하세요. |
| `--device <name>` | — | 이름으로 지정하는 대상 기기. 종료되어 있으면 부팅합니다. |
| `--build <id>` | — | 테스트할 빌드. 실행 전에 설치하며 `launchApp` 단계에서 실행합니다. |
| `--no-install` | — | `--build`를 설치하지 않고 실행합니다. 이미 설치된 빌드에서 다시 실행할 때 사용합니다. |
| `--junit <path>` | — | JUnit XML 보고서를 작성할 경로 |
| `--result <path>` | — | 종료 코드, 실행 ID와 링크, 플로우 개수를 JSON으로 작성할 경로. [결과 파일](#flow-run-result-file)을 참고하세요. |
| `--summary <path>` | — | 결과 표를 추가할 Markdown 파일. 예: `"$GITHUB_STEP_SUMMARY"`. [요약](#flow-run-summary)을 참고하세요. |
| `--dashboard-url <url>` | — | 실행 페이지 링크에 쓸 대시보드 주소. 지정하면 CI에서도 링크를 출력합니다. |
| `--artifacts <dir>` | `.tapflow/artifacts` | 실패 스크린샷을 저장할 디렉터리 |
| `--timeout <seconds>` | `10` | 셀렉터당 기본 대기 시간(초, 최대 2147483.647) |
| `--service-tier <tier>` | 에이전트 설정 | 기기를 부팅할 때 켜는 백그라운드 서비스. `stock`(모두 켬), `lean`, `slim`(거의 모두 끔) 중 하나입니다. 다른 등급으로 실행 중인 기기는 재시작합니다. iOS 18.5 이상에서 사용하며 Android나 이전 런타임에는 영향을 주지 않습니다. [서비스 등급](#flow-run-service-tier)을 참고하세요. |
| `--keep <features>` | — | `--service-tier`에서 계속 켜 둘 기능(쉼표로 구분). 예: `push,photos` |
| `--admission-timeout <seconds>` | `600` | 실행이 기기를 하나 받을 때마다 적용되는 대기 시간. 같은 Mac에서 다른 기기를 부팅 중이거나 Mac의 메모리가 심각하게 부족하거나 Mac에서 허용하는 자동화 기기를 모두 사용 중이거나 CPU 또는 메모리 제한을 초과했을 때의 최대 대기 시간(초). 시간이 지나면 `--parallel`이 아닌 실행은 중단하고 종료 코드 `2`를 반환합니다. `--parallel` 실행에서는 그 기기의 몫만 중단합니다. 그 플로우는 다른 기기가 실행할 수 있고 종료 코드는 플로우 결과에 따라 정해집니다. |
| `--no-record` | — | 릴레이에 실행을 기록하지 않습니다. |
| `--no-reset` | — | 실행 전 초기화를 건너뜁니다. 빌드를 설치하면 앱과 그 데이터는 여전히 교체됩니다. 다른 서비스 등급을 지정하면 기기는 여전히 재시작합니다. [기기 초기화](#flow-run-reset)를 참고하세요. |
| `--include-tags <tags>` | — | 지정한 태그 중 하나 이상이 붙은 플로우만 실행합니다(쉼표로 구분). |
| `--exclude-tags <tags>` | — | 지정한 태그 중 하나라도 붙은 플로우를 건너뜁니다(쉼표로 구분). `--include-tags`보다 우선합니다. |
| `--parallel <n>` | — | 릴레이가 선택한 최대 `n`대의 기기(1–16)에 플로우를 나누어 실행합니다. [병렬 실행](#flow-run-parallel)을 참고하세요. |
| `--platform <platform>` | — | `--build` 없이 `--parallel`로 실행할 때 사용할 플랫폼. `ios` 또는 `android`입니다. |
| `--retries <n>` | `0` | 앱에서 실패한 플로우를 최대 `n`번(0–3) 다시 실행합니다. 재시도에서 통과한 플로우는 flaky로 보고합니다. [실패한 플로우 재시도](/ko/automation/flows#retries)를 참고하세요. |
| `--fail-on-flaky` | — | 재시도에서만 통과한 플로우가 있으면 종료 코드 `1`로 마칩니다. `--retries`가 필요합니다. |
| `--secret <name>` | — | `inputText: { secret: NAME }` 단계에서 입력할 수 있는 환경 변수. 변수마다 반복해 지정하세요. [시크릿](/ko/automation/flows#secrets)을 참고하세요. |

`--parallel`, `--session`, `--device`가 없으면 부팅된 기기가 정확히 하나일 때 그 기기를 사용합니다. 부팅된 기기가 없거나 둘 이상이면 환경 오류로 중단합니다.

### 서비스 등급 {#flow-run-service-tier}

`--service-tier slim`은 백그라운드 서비스를 거의 모두 끄고 기기를 부팅하므로 같은 Mac의 다른 세션이 사용할 CPU를 부팅 과정에서 덜 차지합니다. 푸시, StoreKit, Wallet, 사진, 연락처, 위젯, Spotlight, 기기 내 모델도 끄므로 앱에 필요한 기능은 `--keep`으로 지정하세요. 지정할 수 있는 기능은 `push`, `storekit`, `app-store`, `universal-links`, `spotlight`, `siri`, `icloud`, `keychain-sync`, `contacts`, `calendar`, `reminders`, `mail`, `photos`, `health`, `homekit`, `imessage`, `widgets`, `wallet`, `maps`, `weather`, `news`, `game-center`, `find-my`, `screen-time`입니다. 기기가 다른 등급으로 실행 중이면 요청한 등급으로 재시작합니다. 옵션이 없으면 사람이 기기를 선택할 때와 마찬가지로 에이전트 설정(`agent.lean`)에 따라 부팅합니다.

### 기기 초기화 {#flow-run-reset}

이전 실행이 남긴 상태에서 시작하지 않도록 플로우를 실행하기 전에 기기를 초기화합니다. iOS에서 릴레이가 실행 중에 설치할 빌드의 앱을 식별할 수 있으면(`builds:write` 스코프가 있는 토큰 사용) 먼저 빌드를 제거하며 알림과 개인정보 보호 권한도 함께 제거합니다. 플로우가 `appId`로 지정한 앱과 `--no-install`로 실행한 빌드(제거하지 않음)는 데이터를 지웁니다. 릴레이가 빌드의 앱을 식별할 수 없으면 플로우가 `appId`로 그 앱을 지정한 경우에만 빌드의 데이터를 지웁니다. iOS에서는 기기의 모든 앱에 적용되는 키체인, `simctl privacy`가 관리하는 개인정보 보호 권한, 페이스트보드, 시뮬레이션 위치도 초기화합니다. 따라서 이 초기화를 감수할 수 있을 때만 사람이 사용 중인 기기를 실행 대상으로 지정하세요. `simctl keychain add-root-cert`로 추가한 루트 인증서는 신뢰 상태를 유지합니다. Android에서는 빌드와 플로우에서 지정한 앱의 데이터를 지우고 기본 방식인 gRPC로 스트리밍하는 에뮬레이터라면 클립보드도 지웁니다. 실행 과정에서 초기화한 내용을 출력하며 에이전트나 릴레이 버전이 초기화를 지원하지 않으면 경고합니다. 기기 상태를 유지하려면 `--no-reset`을 지정하세요.

### 부팅 대기 {#flow-run-admission}

Mac에서는 한 번에 기기 하나를 부팅합니다. 부팅 중인 기기가 같은 Mac의 다른 세션을 느리게 만들기 때문입니다. 다른 기기가 부팅 중이면 `flow run`은 점유한 세션을 해제하고 대기 이유를 출력한 뒤 기다렸다가 다시 시도합니다. 사람이 시작한 부팅은 대기 중인 실행보다 먼저 진행합니다.

### 병렬 실행 {#flow-run-parallel}

`--parallel 3`을 지정하면 릴레이가 그 플랫폼의 기기를 최대 세 대 선택해 실행에 할당합니다. 이전 실행에서 켜 둔 기기를 먼저 선택하고 그다음 기기를 부팅합니다. 사람이 사용 중인 기기나 사용을 마쳤지만 아직 돌아올 수 있는 기기는 선택하지 않습니다. 각 기기를 초기화하고(`--no-reset` 사용 시 제외) 빌드를 설치한 뒤 플로우가 남지 않을 때까지 하나씩 실행하므로 느린 플로우는 그 기기만 지연시킵니다. 플랫폼은 `--build`로 지정한 빌드에서 가져오며 빌드가 없으면 `--platform`에서 가져옵니다. `--parallel`은 `--device`나 `--session`과 함께 사용할 수 없습니다. 부팅이나 설치에 실패한 기기, 앱 외부의 이유로 플로우가 실패한 기기, 플로우가 끝난 뒤 [온라인으로 복구하지 못한](/ko/automation/flows#going-offline) 기기는 실행에서 빠지고 다른 기기는 계속 진행합니다. 실패한 플로우는 다른 기기로 넘기지 않습니다. [`--retries`](/ko/automation/flows#retries)를 지정하면 앱에서 실패한 플로우만 같은 기기에서 다시 실행합니다. 각 기기의 출력 줄 앞에는 기기 이름이 붙으며 JUnit 보고서에는 기기마다 `<testsuite>`가 있습니다. 어떤 기기에서도 실행하지 않은 플로우는 오류로 보고하고 종료 코드 `2`로 실행을 마칩니다. 다른 플로우가 앱에서 실패했거나 `--fail-on-flaky`를 지정한 실행에 flaky 플로우가 있다면 `1`로 마칩니다.

### 건너뛴 플로우, 종료 코드, 기록 {#flow-run-results}

`--build`를 지정하면 `appId`가 빌드의 bundle ID와 다른 플로우는 실행하지 않고 건너뜁니다. 태그 옵션으로 걸러진 플로우도 건너뜁니다. 건너뛴 플로우는 실패로 세지 않지만 실행할 플로우가 하나도 없으면 기기를 선택하기 전에 종료 코드 `2`로 중단합니다. [실행할 플로우 고르기](/ko/automation/flows#choosing-flows)를 참고하세요.

종료 코드 `0`은 통과, `1`은 제품 실패, `2`는 환경 또는 사용 문제, `130`과 `143`은 취소를 뜻하며 CI에서 이 규약을 신뢰하고 사용할 수 있습니다. 각 코드의 범위는 [종료 코드](/ko/automation/flows#exit-codes)를 참고하세요.

`builds:write` 스코프가 있고 소유자가 Viewer가 아닌 토큰을 사용하면 `--no-record`를 지정하지 않는 한 릴레이에 실행을 기록합니다. 기록 여부는 종료 코드를 바꾸지 않습니다. [실행 기록](/ko/automation/flows#run-records)을 참고하세요.

### 결과 파일 {#flow-run-result-file}

`--result result.json`을 지정하면 스크립트나 CI 단계에서 쓸 수 있도록 실행 결과를 파일로 남깁니다.

```json
{
  "exitCode": 1,
  "runId": "f9b21b61-b567-4141-9221-bfe5fb837f76",
  "runUrl": "https://tapflow.example.com/automation/runs/f9b21b61-b567-4141-9221-bfe5fb837f76",
  "flows": { "total": 5, "passed": 3, "flaky": 1, "failed": 1, "skipped": 1, "notRun": 0 }
}
```

- `runId`는 릴레이에 남은 실행 기록의 ID입니다. 기록하지 않은 실행이면 `null`입니다.
- `runUrl`은 대시보드의 실행 페이지 주소입니다. 기록하지 않은 실행이면 `null`입니다. `--dashboard-url`을 지정하지 않았다면 CI에서 실행했거나 기기를 확보하기 전에 끝난 실행도 `null`입니다.
- `passed`, `failed`, `skipped`, `notRun`을 더하면 `total`이 됩니다. `flaky`는 `passed` 가운데 처음에는 실패했다가 [재시도](/ko/automation/flows#retries)에서 통과한 플로우의 수입니다.
- `notRun`은 실행이 도중에 멈추거나 취소되어 결과가 없는 플로우의 수입니다.

플로우를 하나도 시작하지 못하고 실패하거나 실행이 취소되어도 파일을 작성합니다. 같은 경로에 있던 이전 결과 파일은 실행을 시작할 때 지웁니다. 결과 파일이 아닌 파일이 있으면 그대로 두고 종료 코드 `2`로 중단합니다. 알 수 없는 옵션처럼 명령줄 자체가 거부되면 파일을 작성하지 않고 이전 파일도 그대로 남으므로 파일을 읽기 전에 종료 코드를 확인하세요. 파일을 쓸 수 없으면 `0`으로 마칠 실행도 `2`로 마칩니다.

### 요약 {#flow-run-summary}

`--summary summary.md`를 지정하면 파일에 결과를 정리한 Markdown 표를 추가합니다. GitHub Actions의 `$GITHUB_STEP_SUMMARY`처럼 잡 페이지에 Markdown을 보여 주는 CI 서비스에서 쓸 수 있습니다. 표에는 플로우별 결과, 시간, 실패 이유가 나오며 실패한 플로우를 맨 위에 둡니다. 표 아래에는 `runUrl` 값이 있으면 실행 페이지 링크를, 없으면 실행 ID를 적습니다. 플로우 이름과 실패 이유에 나온 릴레이 주소는 가립니다. 릴레이가 같은 컴퓨터에서 실행 중이면 가리지 않습니다. 링크에는 대시보드 주소가 그대로 나옵니다.

표는 파일 끝에 추가하며 기존 내용은 지우지 않습니다. 실행을 시작할 때 파일을 쓸 수 없거나 경로가 플로우 파일처럼 `.yaml` 또는 `.yml`로 끝나면 종료 코드 `2`로 중단합니다. 실행이 끝난 뒤 쓰지 못하면 경고만 출력하고 종료 코드는 바꾸지 않습니다.

## `tapflow flow import`

Maestro 플로우를 tapflow 플로우로 변환합니다. `--agent` 없이 쓰면 아무것도 실행하지 않으며 릴레이도 필요하지 않습니다. `--agent`를 쓰면 변환하지 못한 플로우와 Appium·Espresso·XCUITest 테스트 파일을 하나씩 사용자의 AI 에이전트 CLI가 마무리합니다. 플로우는 `tapflow flow run`이 기기를 초기화한 뒤 재생해 통과한 것만 남습니다.

```sh
tapflow flow import --from maestro .maestro/
```

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--from <format>` | — | 변환할 플로우의 형식. 필수입니다. `maestro`이며, `--agent`와 함께라면 `appium`, `espresso`, `xcuitest`도 받습니다. 이 셋은 변환 없이 테스트 파일을 그대로 AI 에이전트에게 넘깁니다. 이때 디렉터리를 주면 그 아래에서 테스트처럼 보이는 소스 파일이 모두 단위가 되므로 페이지 객체나 설정이 아닌 스펙이 든 디렉터리를 지정하세요. |
| `--out <dir>` | `.tapflow/flows` | 변환한 플로우를 작성할 위치. 작업 디렉터리 안이어야 하며 `.tapflow/import` 안은 안 됩니다. 각 플로우는 입력을 기준으로 한 상대 경로를 유지합니다. |
| `--env <KEY=VALUE>` | — | 원본 플로우의 `${KEY}`에 사용할 값. 값이 여러 개면 반복해 지정하세요. Maestro와 마찬가지로 플로우 자체의 `env`가 우선합니다. |
| `--overwrite` | — | 같은 플로우를 이전에 가져올 때 작성한 플로우 파일과 보고서를 교체합니다. 이 옵션 없이 출력 파일이 이미 있으면 아무것도 쓰기 전에 가져오기를 중단합니다. `--agent`와 함께라면 이 옵션 없이도 가져오기가 쓴 보고서와 내용이 바뀌지 않는 출력은 다시 쓰고 AI 에이전트가 마친 플로우가 다른 파일과 겹치면 가져오기를 멈추지 않고 보고합니다. `--overwrite`를 주면 변환하지 못한 명령이 있는 플로우와 모든 테스트 파일에 AI 에이전트를 다시 실행합니다. AI 에이전트가 이미 마친 것도 포함합니다. 이 옵션이 없을 때 AI 에이전트가 작업을 마쳤고 남은 플로우가 시크릿이나 기기 때문에만 끝나지 못했다면 원본과 `--build`가 같은 한 에이전트를 다시 실행하지 않고 에이전트가 남긴 그대로 재생합니다. 직접 작성한 파일은 교체하지 않습니다. 아래 경고를 참고하세요. |
| `--agent <command>` | — | 마무리할 플로우나 테스트 파일마다 한 번씩 실행할 AI 에이전트 CLI(예: `'claude -p'`). tapflow MCP 서버가 설정돼 있어야 합니다. 요청은 표준 입력으로 보냅니다. 명령에 `{request}`가 있으면 대신 그 자리에 요청 파일의 경로를 넣습니다. macOS와 Linux에서만 동작합니다. |
| `--device <name>`, `--build <id>` | — | `--agent`와 함께 쓸 때 필수입니다. 모든 테스트를 캡처하고 재생할 기기와 설치할 빌드입니다. `flow import`는 `--no-reset`을 받지 않으므로 재생할 때마다 기기를 먼저 초기화합니다. [기기 초기화](#flow-run-reset)를 참고하세요. |
| `--relay <url>`, `--token <token>` | `flow run`과 같음 | `--agent`와 함께 쓸 때 재생과 기기 대기에 쓸 릴레이입니다. AI 에이전트는 자신의 MCP 서버를 거쳐 기기에 닿으므로 그 MCP 서버도 같은 릴레이로 설정하세요. `--token`은 그 MCP 서버에 전달되지 않으니 릴레이에 토큰이 필요하면 MCP 서버에도 토큰을 따로 설정하세요. |
| `--agent-timeout <minutes>` | `20` | `--agent`와 함께 쓸 때 AI 에이전트 실행 한 번에 허용하는 시간. 넘으면 중단합니다. |
| `--limit <n>` | — | `--agent`와 함께 쓸 때 AI 에이전트를 실행할 플로우나 테스트 파일의 최대 개수. 다시 실행하면 끝난 것은 건너뛰고 이어서 진행합니다. 에이전트 없이 재생하는 것도 개수에 들어갑니다. |
| `--yes` | — | `--agent`와 함께 쓸 때 묻지 않고 시작합니다. 이 옵션이 없으면 시작할 실행 수를 보여 주고 먼저 묻습니다. 물을 수 없으면(터미널이 없으면) 멈춥니다. |

명령줄에 지정한 `.yaml` 또는 `.yml` 파일은 각각 변환할 플로우 하나로 취급합니다. 지정한 디렉터리 바로 아래의 같은 형식 파일도 각각 플로우로 취급합니다. `config.yaml`은 읽지 않으므로 `flows` 패턴과 태그 필터로 가져올 범위를 좁히지 않습니다. 가져올 플로우를 직접 지정하지 않으면 플로우 옆에 둔 서브플로우도 독립된 플로우로 변환합니다. `runFlow` 서브플로우는 호출하는 플로우에 인라인으로 포함합니다. 디렉터리의 모든 YAML 파일을 Maestro 플로우로 읽으므로 저장소 루트가 아니라 플로우가 있는 디렉터리를 지정하세요.

각 플로우의 보고서는 `.tapflow/import/` 아래에 플로우 파일과 같은 경로로 작성하되 `.yaml` 대신 `.report.json` 확장자를 사용합니다. 예를 들어 `.tapflow/flows/ios/login.yaml`로 작성한 플로우의 보고서는 `.tapflow/import/ios/login.report.json`에, `e2e/login.yaml`로 작성한 플로우의 보고서는 `.tapflow/import/e2e/login.report.json`에 작성합니다. 보고서에 변환하지 못한 명령이 없을 때만 플로우 파일을 작성합니다. 명령이 빠진 플로우는 그 명령의 어서션 없이도 통과할 수 있기 때문입니다. 변환 대상과 보고서 내용은 [Maestro 플로우 가져오기](/ko/automation/flows#importing-maestro-flows)를 참고하세요.

::: warning 이전 플로우가 남을 수 있습니다
`--overwrite`로 다시 가져올 때 변환하지 못한 명령이 생긴 플로우는 보고서만 새로 씁니다. 이전에 가져온 플로우 파일은 그대로 남고 `flow run`은 그 이전 버전을 계속 실행합니다. 다시 가져올 때마다 종료 코드와 보고서를 확인하세요.
:::

| 종료 코드 | 의미 |
|-----------|---------|
| `0` | 모든 플로우를 변환했습니다. |
| `1` | 하나 이상의 플로우에 변환하지 못한 명령이 있습니다. 보고서와 출력에서 명령을 확인할 수 있습니다. `--agent`와 함께라면 마치지 못한 플로우나 테스트 파일이 하나 이상 있거나(재생 실패, AI 에이전트 시간 초과, 남기지 못한 플로우, `--limit`으로 제외) 시작할지 묻는 질문에 아니요로 답한 경우입니다. |
| `2` | 사용 오류, 누락된 입력, `--overwrite` 없이 이미 존재하는 출력, 가져오기에서 작성하지 않은 플로우나 보고서, 같은 경로의 출력 두 개, 원본 파일과 같은 경로의 출력 또는 쓰기 실패입니다. 쓰기에 실패하면 그 전에 작성한 파일은 남습니다. `--agent`와 함께라면 물어볼 터미널이 없는데 `--yes`를 주지 않은 경우와 AI 에이전트 명령을 시작하지 못한 경우도 해당합니다. |
| `130` | `--agent` 실행이 중단되었습니다(Ctrl-C, SIGTERM 또는 터미널 종료). |

## `tapflow token set`

MCP 서버, `tapflow flow run`, `tapflow build`가 읽는 [토큰 파일](/ko/ai-agents/mcp-server#token-file)에 토큰을 저장합니다. 먼저 릴레이에 확인하며 릴레이가 받아들이지 않는 토큰은 저장하지 않습니다.

```sh
tapflow token set --relay wss://tapflow.example.com
```

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--relay <url>` | `TAPFLOW_RELAY_URL`, 다음으로 `ws://localhost:4000` | 토큰을 사용할 릴레이. MCP 서버와 `flow run`이 연결하는 주소를 사용하세요. `relay.url`은 읽지 않습니다. |

- 터미널에서는 입력이 표시되지 않는 프롬프트로 토큰을 묻습니다. CI처럼 stdin에 터미널이 없으면 stdin의 첫 줄을 읽습니다(`echo "$TOKEN" | tapflow token set`). 토큰을 인자로 받지는 않습니다.
- 토큰에 `view` 스코프가 있는지 확인합니다. 실행을 기록하려면 `builds:write`도 필요하지만 이 스코프는 확인하지 않습니다.
- 같은 릴레이의 토큰은 교체하고 다른 릴레이의 토큰은 유지합니다. 파일은 본인만 읽고 쓸 수 있도록 만듭니다(`600`).
- 다음 경우 `1`로 종료합니다. 릴레이 주소가 URL이 아닐 때, 릴레이에 연결할 수 없거나 릴레이가 토큰을 거부할 때, 토큰이 없거나 형식이 잘못되었을 때, 파일을 쓸 수 없을 때입니다.

## `tapflow token status`

토큰 파일에 토큰이 저장된 릴레이를 나열하고 각 토큰이 여전히 작동하는지 확인합니다. MCP 서버가 기본으로 연결하는 릴레이(`TAPFLOW_RELAY_URL`, 없으면 `ws://localhost:4000`)에는 `← current`를 표시합니다. 토큰은 출력하지 않습니다. 항상 `0`으로 종료합니다.

```sh
tapflow token status
```

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--relay <url>` | `TAPFLOW_RELAY_URL`, 다음으로 `ws://localhost:4000` | 현재 릴레이로 표시할 릴레이 |

## `tapflow migrate`

업그레이드한 뒤 이 설치 디렉터리에 필요한 마이그레이션을 모두 실행합니다.

```sh
tapflow migrate
```

적용할 마이그레이션을 나열합니다.

- `data-dir`: 설치 디렉터리에 데이터가 들어 있는 `.tapflow-data/`가 있을 때 적용합니다.
- `net-filter`: macOS에서 iOS 네트워크 필터가 설치되어 있고 다음 중 하나일 때 적용합니다. 현재 tapflow보다 오래되었을 때, 켜지지 않았을 때, 활성화되지 않았을 때입니다. 필터는 선택 사항이므로 설치한 적 없는 Mac은 그대로 둡니다.

대화형 터미널에서는 목록을 표시하고 한 번 묻습니다. CI나 프로비저닝 스크립트 등 그 밖의 환경에서는 목록을 출력하고 묻지 않고 실행합니다. `net-filter` 단계에서는 macOS 승인을 묻기 위해 중단할 수 있습니다.

마이그레이션은 순서대로 실행합니다. 하나라도 실패하면 나머지를 중단하고 `1`로 종료합니다. 할 일이 없거나 단계를 취소하면 `0`으로 종료합니다. `.tapflow-data/`와 `.tapflow/data/`가 모두 있으면 어느 쪽에 데이터가 있는지 직접 확인해야 하므로 `data-dir`을 보고하고 건너뜁니다. 필터 앱은 삭제했지만 확장 프로그램이 여전히 실행 중일 때도 같은 방식으로 `net-filter`를 보고하고 건너뜁니다. `tapflow doctor ios`에서 이 상태를 설명합니다.

여기에서는 `--ignore-running-devices`를 사용할 수 없습니다. 대신 `tapflow migrate net-filter --ignore-running-devices`를 실행하세요.

## `tapflow migrate data-dir`

이전 형식의 `.tapflow-data/`를 `.tapflow/data/`로 옮깁니다. 업그레이드한 뒤 한 번 실행하세요. 다시 실행해도 안전합니다.

```sh
tapflow migrate data-dir
```

먼저 릴레이를 중지하세요. 릴레이 포트(`local.port` 또는 `TAPFLOW_PORT`)에서 수신 중인 프로세스가 있으면 `STOP THE RELAY FIRST`를 출력하고 아무것도 옮기지 않습니다. 이동 중에 릴레이가 실행되면 이후 업로드를 다시 `.tapflow-data/`에 저장하기 때문입니다. `--port`로 다른 포트에서 시작한 릴레이는 감지하지 못하므로 직접 중지하세요.

명령은 다음 작업을 합니다.

- 파일을 복사하거나 일부만 옮긴 상태를 남기지 않고 파일시스템의 rename 한 번으로 `.tapflow-data/`를 `.tapflow/data/`로 옮깁니다.
- `tapflow.config.json`의 `local.dataDir`이 설정 파일 위치 기준으로 `.tapflow-data`를 가리키면(`./.tapflow-data`, `.tapflow-data/`, 절대 경로, 심볼릭 링크 포함) `.tapflow/data`로 바꿉니다. 다른 디렉터리를 가리키거나 확인할 수 없는 값은 그대로 두며, `TAPFLOW_DATA_DIR`이 여전히 옮긴 디렉터리를 가리키면 경고를 출력합니다.
- `.gitignore`에 `.tapflow/data/`와 `.tapflow/artifacts/`를 추가합니다. `.gitignore`가 없으면 git 저장소 안에서만 만듭니다.

마이그레이션하지 않아도 기존 설치 디렉터리는 계속 작동합니다. 직접 설정한 `local.dataDir`을 따르며 설정 파일이 없는 설치 디렉터리에서는 계속 `.tapflow-data/`를 읽습니다. 두 경로가 서로 다른 파일시스템에 있거나 이미 둘 다 존재하면 명령을 중단하고 직접 할 작업을 출력합니다. 이동 전에 설정 파일을 다시 작성하고 이동에 실패하면 복원합니다. 복원할 수 없으면 되돌려 설정할 값을 출력합니다. `--ignore-running-devices`는 사용할 수 없습니다.

## `tapflow migrate net-filter`

설정을 마친 Mac에 iOS 네트워크 필터를 설치하거나 업데이트합니다. macOS에서만 사용할 수 있으며 다른 OS에서는 `NOTHING TO MIGRATE`를 출력합니다. 새 Mac에서는 `tapflow setup ios`가 필터를 설치합니다. 승인과 복구를 포함한 전체 절차는 [iOS 네트워크 확장](/ko/operate/network-extension)을 참고하세요.

```sh
tapflow migrate net-filter
tapflow migrate net-filter --ignore-running-devices
```

`@tapflowio/ios-agent`에 포함된 서명된 확장 프로그램을 `/Applications`에 복사하고 macOS에 활성화를 요청합니다. macOS가 Mac의 **System Settings → General → Login Items & Extensions → Network Extensions**에서 승인을 요청합니다. 명령으로는 승인할 수 없습니다.

- **설치 전**: 시뮬레이터가 부팅되어 있거나 에뮬레이터가 연결되어 있거나 릴레이가 포트 4000에서 서비스 중이면 설치를 거부합니다(`DEVICES ARE IN USE`). 필터를 켜면 Mac에서 새 연결이 중단되기 때문입니다. `--ignore-running-devices`를 지정하면 설치를 진행합니다. Mac에 설치된 필터가 이 tapflow에 포함된 버전보다 새 버전이면 교체를 거부합니다(`MIGRATION REFUSED`). `/Applications`에는 Mac 전체가 공유하는 복사본이 하나뿐이기 때문입니다.
- **Mac에 활성화된 tapflow 확장 프로그램이 없는 경우**: 대화형 터미널에서는 macOS가 요청할 때 승인 화면을 열지 먼저 묻습니다. 이 질문에서는 필터를 켜면 SSH를 포함해 열려 있는 연결이 끊길 수 있다고 안내합니다. 질문에서 Ctrl+C 또는 Esc를 누르면 아무것도 설치하지 않고 `0`으로 종료합니다.
- **승인**: 승인할 때까지 최대 2분을 기다립니다.
  - 그 안에 승인하면 필터를 켜고 설치를 마칩니다.
  - 대화형 터미널에서 아직 승인하지 않았다면 앞서 묻지 않은 경우 승인 화면을 열지 묻고 최대 2분 더 기다립니다. 이때 승인하면 기기를 다시 확인하고(`--ignore-running-devices` 사용 시 제외) 필터를 켭니다.
  - 그 밖의 경우(승인 화면 열기를 거절했거나 대화형 터미널에서 실행하지 않았거나 추가 2분이 지난 경우)에는 `APPROVAL NEEDED`로 마칩니다. 확장 프로그램을 승인하고 명령을 다시 실행하세요.
- **교체**: 설치된 필터를 교체할 때는 먼저 필터를 끄므로 교체 중에도 Mac에서 새 연결을 사용할 수 있습니다. 명령이 도중에 실패해 필터가 꺼진 상태로 남으면 그 사실을 안내합니다. 이때 Mac의 네트워크는 작동하지만 명령을 다시 실행할 때까지 iOS 네트워크 제어는 작동하지 않습니다. 확장 프로그램을 교체한 뒤에는 보통 재시동해야 작업이 끝납니다(`RESTART TO FINISH`).
- **확인**: 필터가 실행 중이라고 보고할 때까지 최대 30초를 기다립니다. 아무 보고가 없으면 `INSTALLED, BUT NOTHING IS FILTERING YET`를 출력하고 `1`로 종료합니다. 보통 필터가 아직 시작 중인 상태이며 잠시 뒤 `tapflow doctor ios`에서 확인할 수 있습니다. Mac에서 새 연결이 작동하지 않으면 [필터 교체 중 Mac의 네트워크가 끊긴 경우](/ko/operate/network-extension#network-lost-on-replace)를 참고하세요.

| 결과 | 종료 코드 | 할 일 |
|---|---|---|
| `NETWORK FILTER INSTALLED`, `ALREADY UP TO DATE` | `0` | 할 일이 없습니다. |
| `APPROVAL NEEDED` | `0` | 확장 프로그램을 승인한 뒤 명령을 다시 실행해 필터를 켜세요. |
| `RESTART TO FINISH` | `0` | Mac을 재시동하세요. |
| `INSTALLED, BUT NOTHING IS FILTERING YET` | `1` | 잠시 뒤 `tapflow doctor ios`를 실행하세요. |
| `DEVICES ARE IN USE`, `MIGRATION REFUSED`, 실패 | `1` | 배너의 안내를 따르세요. |

`APPROVAL NEEDED`와 `RESTART TO FINISH`는 설치가 끝나기 전에 `0`으로 종료합니다. 새 필터가 아직 승인되지 않았거나 재시동할 때까지 이전 버전이 계속 동작합니다. 스크립트에서 `0`을 새 필터가 동작한다는 뜻으로 판단하지 마세요. 작업이 끝나면 `tapflow doctor ios`로 필터 상태를 확인하세요.

## 관련 문서 {#related}

- [빠른 시작](/ko/get-started/quick-start): 처음 설치할 때 명령을 실행하는 순서를 안내합니다.
- [설정 파일](/ko/reference/configuration): 명령이 읽는 설정 파일과 환경 변수를 안내합니다.
- [문제 해결](/ko/troubleshooting): 증상을 찾거나 릴레이 로그를 확인하는 방법을 안내합니다.
