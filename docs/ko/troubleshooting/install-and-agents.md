---
title: 설치와 에이전트
description: "npm 12나 pnpm 10으로 설치한 뒤 시작되지 않는 릴레이, 시작할 때 중지되거나 릴레이에 연결되지 않는 에이전트, tapflow doctor의 실패 항목과 각 항목의 조치 방법, 예상하지 못한 설정이나 데이터베이스를 사용하는 릴레이를 다룹니다."
---

# 설치와 에이전트

시작되지 않거나 연결되지 않는 tapflow 에이전트, `tapflow doctor`의 실패 항목, 예상하지 못한 설정을 읽는 릴레이의 문제 해결 방법을 안내합니다. 에이전트를 시작하고 연결하는 방법은 [에이전트 설정](/ko/operate/agents)을 참고하세요.

## 설치한 뒤 릴레이가 시작되지 않음 {#install-scripts-blocked}

`tapflow start`나 `tapflow relay start`가 `Could not locate the bindings file`을 출력하고 중지되면 패키지 매니저가 tapflow에 필요한 설치 스크립트를 차단한 것입니다. npm 12 이상과 pnpm 10 이상은 설치 스크립트를 기본으로 차단하지만 설치는 성공으로 끝납니다.

이 스크립트는 릴레이의 데이터베이스 드라이버를 내려받고 기기를 조작하는 프로그램에 실행 권한을 줍니다. 에이전트만 실행하는 Mac에서는 이 스크립트 없이도 에이전트가 시작되지만 iOS 시뮬레이터가 제대로 동작하지 않습니다. tapflow를 설치할 때 아래 명령으로 허용하세요. 이미 잘못 설치했다면 같은 명령을 실행해 복구할 수 있습니다.

::: code-group

```sh [npm]
npm install -g tapflow \
  --allow-scripts=better-sqlite3,@tapflowio/ios-agent,@tapflowio/android-agent,@tapflowio/audiotap-helper
```

```sh [pnpm]
pnpm add -g --force tapflow \
  --allow-build=better-sqlite3 \
  --allow-build=@tapflowio/ios-agent \
  --allow-build=@tapflowio/android-agent \
  --allow-build=@tapflowio/audiotap-helper
```

:::

pnpm 명령은 pnpm 10.4 이상에서 사용할 수 있습니다. pnpm 10.0~10.3을 사용한다면 pnpm부터 업데이트하세요.

tapflow를 업데이트할 때도 `npm update -g tapflow` 대신 이 명령을 사용하세요. npm은 옵션을 넣어 실행한 명령에만 허용을 적용합니다. npm과 pnpm이 `tapflow`와 `protobufjs`를 차단했다고 계속 표시할 수 있습니다. 이 두 스크립트가 없어도 tapflow는 정상으로 동작하므로 함께 표시되는 명령은 실행하지 않아도 됩니다.

## 릴레이가 데이터베이스 모듈을 불러오지 못함 {#database-module}

릴레이가 `Could not load the database module`을 출력하고 중지되면 메시지에 사용 중인 시스템이 표시되고 끝의 괄호 안에 이유가 나옵니다. 릴레이에는 x64와 arm64의 macOS, Linux, Windows용 모듈이 들어 있습니다. Linux에서는 glibc 2.34 이상이나 musl이 필요합니다.

사용 중인 시스템이 여기에 해당하면 설치된 파일이 빠졌거나 손상된 것입니다. tapflow를 다시 설치하세요.

Debian 11이나 32비트 ARM Linux 같은 다른 시스템에서는 npm으로 이 모듈의 버전 12를 tapflow와 함께 설치하세요. 릴레이는 자체 모듈을 불러올 수 없을 때 이 모듈을 사용합니다.

```sh
npm install -g tapflow better-sqlite3@12
```

npm 12 이상에서는 `--allow-scripts=better-sqlite3`를 추가하세요. 이 버전은 Node.js 메이저 버전마다 따로 빌드되므로 Node.js를 다른 메이저 버전으로 바꾼 뒤에는 명령을 다시 실행하세요.

릴레이가 `Node.js 22.14 or later is required`를 출력하고 중지되면 Node.js를 업데이트하세요.

## 에이전트가 시작할 때 중지됨 {#agent-connection-issues}

<a id="에이전트-연결-문제"></a>

### AGENT ALREADY RUNNING {#agent-already-running}

이 머신에서 그 플랫폼의 tapflow 에이전트가 이미 실행 중이면 `tapflow agent start`가 **AGENT ALREADY RUNNING**을 출력하고 중지됩니다. 실행 중인 에이전트를 그대로 쓰면 됩니다. 그 에이전트는 시작할 때 정해진 기기를 이미 제공하며 여러 사람이 각자 기기에서 동시에 테스트할 수 있습니다. 한 머신에서는 플랫폼마다 에이전트를 하나만 실행할 수 있으며 다른 macOS 계정이 시작한 에이전트도 마찬가지입니다. 새 에이전트를 시작하려면 먼저 실행 중인 에이전트를 중지하세요.

### CLAIM LEFT BY ANOTHER ACCOUNT {#claim-left-by-another-account}

실행 중인 에이전트는 없지만 다른 macOS 계정으로 실행했던 에이전트가 `/tmp`에 파일을 남겼고 현재 계정은 파일을 삭제할 수 없습니다. 메시지에 표시된 파일(`/tmp/tapflow-agent-ios.sock` 또는 `/tmp/tapflow-agent-android.sock`)을 그 계정으로 삭제하거나 `sudo rm`으로 삭제하세요. 그런 다음 에이전트를 다시 시작하세요.

### NO PLATFORM AVAILABLE {#no-platform-available}

Linux와 Windows에서는 에이전트가 Android만 실행하는데 `PATH`에서 `adb`를 찾지 못했습니다. `tapflow doctor android`를 실행하고 `adb` 항목의 안내를 따르세요([아래](#adb-not-found)).

## 에이전트가 릴레이에 연결되지 않음 {#agent-cannot-connect-to-the-relay}

<a id="에이전트가-릴레이에-연결되지-않음"></a>

에이전트가 연결되지 않으면 `tapflow agent start`가 **IOS CONNECTION FAILED** 또는 **ANDROID CONNECTION FAILED**와 이유를 출력하고 종료합니다. 한 플랫폼이 이미 연결되어 있다면 다른 플랫폼의 연결 실패는 경고로만 출력되고 에이전트는 계속 실행됩니다. 아래에서 출력된 이유를 찾으세요.

| 출력된 이유 | 할 일 |
|---|---|
| `connect ECONNREFUSED`, `relay handshake timed out after 10000ms` 또는 다른 네트워크 오류 | 릴레이가 실행 중인지, `--relay`에 릴레이 호스트의 주소와 포트가 지정되어 있는지, 이 머신에서 그 주소에 접근할 수 있는지 확인하세요. |
| `relay rejected the WebSocket upgrade (HTTP …)` | 그 주소의 서버가 응답했지만 WebSocket 연결을 거부했습니다. 포트가 맞는지, 에이전트와 릴레이 사이에 프록시가 있다면 그 설정을 확인하세요. |
| `Unauthorized: agents need a PAT with 'agent' scope` | 토큰이 없거나 잘못되었거나 만료 또는 폐기되었습니다. 릴레이 호스트에서 `localhost`로 연결하는 경우가 아니면 **Agent** 유형 토큰(스코프 `agent`)이 필요합니다. 토큰을 만들어 `--token`으로 넘기세요([다른 호스트의 릴레이에 연결](/ko/operate/agents#remote-relay-authentication)). |
| `Unauthorized: this agent token's owner is no longer an Admin` | 토큰을 만든 팀원이 더 이상 Admin이 아닙니다. Admin이 새 **Agent** 유형 토큰을 만듭니다. |
| `Forbidden` 또는 `Forbidden: this token lacks the 'view' scope needed for device sessions` | 토큰이 **Agent** 유형이 아닙니다. 예를 들어 API 유형 토큰(스코프 `view, builds:write`)일 수 있습니다. 유형을 **Agent**로 지정해 토큰을 만드세요. |

명령이 **INVALID CONFIG**와 함께 `--relay must start with ws:// or wss://`를 출력하면 주소에 스킴이 없거나 잘못 지정된 것입니다. 일반 HTTP를 제공하는 릴레이에는 `ws://`를 사용하고 HTTPS를 제공하는 릴레이에는 `wss://`를 사용하세요. `tapflow relay start`가 출력하는 에이전트 명령과 대시보드의 **Agent** 토큰 대화상자에 있는 명령에는 이미 릴레이의 스킴이 지정되어 있습니다. 일반 HTTP를 제공하는 릴레이의 경우 `tapflow relay start`는 릴레이 호스트 주소를 넣을 자리에 `<host>`를 출력하므로 주소로 바꾸세요.

### 연결된 뒤 계속 재연결함 {#agent-keeps-reconnecting}

한 번 연결된 에이전트는 연결이 끊길 때마다 스스로 재연결을 시도합니다. 시도 사이에는 최대 30초를 기다리며 `relay disconnected (…) — reconnecting in …`을 로그에 남깁니다. 잠깐 연결이 끊긴 경우에는 아무 조치도 필요하지 않습니다.

연결이 끊길 때 `Unauthorized: this token was revoked or has expired, or its owner was removed`가 로그에 남고 이후 모든 시도가 `reconnect failed: … agents need a PAT with 'agent' scope`와 함께 실패한다면 에이전트가 다시 연결되지 않습니다. 토큰이 폐기 또는 만료되었거나 소유자가 삭제된 것입니다. 팀원이 비밀번호 재설정을 마치면 그 팀원의 토큰이 모두 폐기됩니다([비밀번호 재설정 후 토큰이 작동하지 않음](/ko/troubleshooting/accounts#tokens-revoked-by-reset)). 에이전트를 중지하고 새 **Agent** 유형 토큰으로 시작하세요.

## `tapflow doctor` 검사가 실패함 {#tapflow-doctor-failures}

<a id="tapflow-doctor-실패"></a>

기기를 실행하는 머신에서 `tapflow doctor`를 실행하세요. 실패(`✗`)하거나 경고(`⚠`)가 표시된 각 항목 뒤에는 조치 방법이 나옵니다. 실패 항목이 있을 때만 doctor가 **SOME CHECKS FAILED**를 출력하고 종료합니다. 아래 항목은 출력된 안내 외에 더 확인해야 합니다.

### Port 4000 {#port-4000}

포트 4000을 사용하는 프로세스가 있으면 `Port 4000` 검사가 실패합니다. doctor는 릴레이에 설정된 포트와 관계없이 포트 4000을 확인합니다.

- 이 Mac에서 릴레이가 포트 4000으로 실행 중이면 이 실패는 그 릴레이 때문입니다. 이 항목을 무시하거나 릴레이를 중지한 상태에서 doctor를 실행하세요. doctor가 제안하는 `lsof -ti:4000 | xargs kill`은 실행하지 마세요. 릴레이가 중지됩니다.
- 그 밖의 경우에는 이 머신에서 포트 4000으로 릴레이를 실행하려 할 때만 이 항목을 확인하면 됩니다. `lsof -i :4000`으로 포트를 사용하는 프로세스를 찾아 중지할지 결정하세요.

### Xcode {#xcode}

<a id="xcode-not-found-—-xcode가-설치되어-있지-않은-경우"></a>
<a id="xcode-not-found-—-xcode는-설치되어-있지만-xcode-select가-설정되지-않은-경우"></a>

`Xcode` 검사가 실패하면 다음 세 메시지 중 하나가 표시됩니다.

| 메시지 | 할 일 |
|---|---|
| `Install Xcode from https://developer.apple.com/xcode/ or the Mac App Store. Or run: tapflow setup ios` | Mac App Store에서 Xcode를 설치하세요. `tapflow setup ios`를 실행하면 App Store 페이지를 열고 설치가 끝날 때까지 기다립니다. |
| `Xcode is installed but xcode-select is not configured. Run: sudo xcode-select -s …` | 출력된 명령을 실행하세요. 명령에는 `xcodes`로 설치한 `/Applications/Xcode-27.0.0.app`처럼 doctor가 찾은 Xcode가 지정되어 있습니다. |
| `Xcode is selected but not set up. Run: sudo xcodebuild -license accept && sudo xcodebuild -runFirstLaunch` | 출력된 명령을 실행하세요. 라이선스에 동의하고 Xcode의 최초 실행을 마칩니다. |

`tapflow doctor`를 다시 실행해 검사가 통과하는지 확인하세요.

### Linux 또는 Windows의 iOS {#all-ios-checks-fail}

<a id="ios-항목이-모두-실패함"></a>

iOS 시뮬레이터는 macOS에서만 실행됩니다. Linux 또는 Windows에서 `tapflow doctor`를 인자 없이 실행하면 iOS 항목이 표시되지 않고 `tapflow doctor ios`를 실행하면 `iOS testing requires macOS.` 경고가 하나 표시됩니다. iOS 에이전트는 Mac에서 실행하세요.

### Simulator {#no-simulator-is-running}

<a id="실행-중인-시뮬레이터가-없는-경우"></a>

시뮬레이터가 실행 중일 필요는 없습니다. 누군가 기기를 열면 에이전트가 시뮬레이터를 부팅합니다. `Simulator` 항목은 Mac에 시뮬레이터가 하나도 없을 때만 경고를 표시합니다(`No simulator available. Run: tapflow setup ios`). 시뮬레이터 도구가 응답하지 않으면 `Could not query simulators. Is Xcode installed?`와 함께 검사가 실패하며 보통 위의 `Xcode` 검사도 실패합니다.

에이전트에서 사용할 수 있는 시뮬레이터를 확인하고 직접 부팅하려면 다음 명령을 실행하세요.

```sh
tapflow devices
tapflow boot "iPhone 16 Pro"
```

### adb {#adb-not-found}

`adb` 항목은 경고를 표시하거나 실패할 수 있습니다.

- `adb (not in PATH)`는 경고입니다. `adb`가 Android SDK에는 있지만 `PATH`에는 없어서 `tapflow agent start`가 Android를 건너뜁니다. 새 터미널을 열거나 `exec $SHELL`을 실행한 뒤 `tapflow doctor`를 다시 실행하세요. 여전히 경고가 표시되면 셸 프로필(`~/.zshrc` 또는 `~/.bashrc`)의 `PATH`에 SDK의 `platform-tools` 디렉터리를 추가하고 새 터미널을 여세요. macOS에서 SDK가 기본 위치에 있다면 다음과 같이 설정합니다.

  ```sh
  export ANDROID_HOME=$HOME/Library/Android/sdk
  export PATH=$PATH:$ANDROID_HOME/platform-tools
  ```

  Linux에서 기본 SDK 위치는 `~/Android/Sdk`입니다.

  ```sh
  export ANDROID_HOME=$HOME/Android/Sdk
  export PATH=$PATH:$ANDROID_HOME/platform-tools
  ```

  Windows에서는 환경 변수의 사용자 `Path`에 SDK의 `platform-tools` 디렉터리를 추가한 뒤 새 터미널을 여세요.

- `adb not found. Run: tapflow setup android`는 실패입니다. doctor가 `PATH`와 Android SDK 모두에서 `adb`를 찾지 못했습니다. `tapflow setup android`를 실행하세요.

## `tapflow init`이 CONFIG KEPT를 출력함 {#tapflow-init-says-config-kept}

<a id="tapflow-init이-config-kept라고-합니다"></a>

설치 디렉터리에 이미 `tapflow.config.json`이 있어서 `tapflow init`이 파일을 유지하고 `AGENTS.md`의 tapflow 절만 만들거나 업데이트했습니다. tapflow 전용 디렉터리에 `CLAUDE.md`가 없었다면 `AGENTS.md`를 불러오는 `CLAUDE.md`도 만들었습니다. `@AGENTS.md`가 없는 `CLAUDE.md`가 이미 있으면 init은 그 파일을 그대로 두고 그 줄을 추가하라고 안내합니다. 설정을 새로 바꾸려면 `tapflow init --force`를 실행하세요. 설정 하나를 변경하려면 파일을 편집하세요.

## 릴레이가 예상하지 못한 설정이나 데이터베이스를 사용함 {#the-relay-is-using-a-configuration-or-database-you-did-not-expect}

<a id="릴레이가-예상과-다른-설정이나-db를-씁니다"></a>

`tapflow start`와 `tapflow relay start`는 사용하는 설치 디렉터리, 설정 파일, 데이터 디렉터리를 출력합니다. 명령은 `TAPFLOW_HOME`에 지정된 설치 디렉터리를 사용합니다. `TAPFLOW_HOME`이 설정되지 않았다면 현재 디렉터리에 설치된 tapflow가 있을 경우 그 디렉터리를 사용하고 그렇지 않으면 `~/.tapflow`를 사용합니다([명령이 사용하는 설치 디렉터리](/ko/operate/configure#which-install-a-command-uses)). 그래서 이전 설치가 있는 디렉터리에서 명령을 실행하면 그 설치를 사용합니다. 설치 디렉터리를 직접 선택하려면 `TAPFLOW_HOME`을 설정하세요.

- `TAPFLOW_HOME is …, which does not exist`: 변수가 존재하지 않는 디렉터리를 가리킵니다. 디렉터리를 만들거나 변수를 수정하거나 `tapflow init`을 실행하세요.
- `Failed to parse tapflow.config.json — using defaults`: 파일이 유효한 JSON이 아니어서 릴레이가 파일 전체를 무시합니다. 파일을 수정하고 다시 시작하세요.
