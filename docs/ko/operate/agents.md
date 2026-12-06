---
title: 에이전트 설정
description: "기기를 실행하는 Mac에서 tapflow 에이전트를 실행하세요. 에이전트를 시작하고 **Agent** 유형 토큰으로 다른 호스트의 릴레이에 연결하는 방법과 에이전트가 iOS, Android, Mac의 잠자기에 관해 수행하는 작업을 안내합니다."
---

# 에이전트 설정

tapflow 에이전트는 보통 Mac에서 시뮬레이터와 에뮬레이터를 시작하고 릴레이로 스트리밍하는 프로세스입니다. 에이전트가 릴레이에 연결하므로 에이전트를 실행하는 머신에는 인바운드 방화벽 규칙이 필요하지 않습니다.

에이전트를 시작하기 전에 머신에 [시스템 요구사항](/ko/operate/requirements)에 나열된 항목이 필요합니다. iOS에는 Xcode와 시뮬레이터 런타임이, Android에는 Android SDK와 AVD가 필요합니다. `tapflow setup`은 필요한 항목 대부분을 설치합니다([환경 준비](/ko/operate/environment-setup)).

<a id="에이전트-시작"></a>

## 에이전트 시작 {#start-the-agent}

릴레이가 같은 Mac에서 실행 중이면 옵션이 필요하지 않습니다. 에이전트는 릴레이 포트의 `ws://localhost`에 연결합니다. 포트는 기본으로 4000이며 `tapflow.config.json` 또는 `TAPFLOW_PORT`로 다른 포트를 설정할 수 있습니다. `relay.url`이 설정되어 있으면 대신 그 주소에 연결합니다(아래 `--relay` 참고).

```sh
tapflow agent start
```

릴레이가 다른 호스트에서 실행 중이면 주소와 **Agent** 유형 토큰을 넘기세요(스코프 `agent`, [아래 참고](#remote-relay-authentication)). `192.168.x.x`는 릴레이 호스트의 LAN 주소를 나타냅니다.

```sh
tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
```

릴레이 호스트의 `localhost`에 연결할 때만 토큰이 필요하지 않습니다. 릴레이가 실행되는 Mac에서 에이전트를 실행하더라도 Mac의 LAN 주소나 터널로 연결하면 토큰이 필요합니다.

| 옵션 | 기본값 | 설명 |
|--------|---------|-------------|
| `--relay` | `relay.url`, 없으면 `ws://localhost:<port>` | 릴레이 주소입니다. `ws://` 또는 `wss://`로 시작합니다. 이 옵션이 없으면 에이전트는 `tapflow.config.json` 또는 `TAPFLOW_RELAY_URL`의 `relay.url`을 사용합니다. 주소가 `http://` 또는 `https://`이면 에이전트가 시작되지 않으므로 `--relay`로 `ws://` 또는 `wss://` 주소를 넘기세요. |
| `--platform` | 사용 가능한 모든 플랫폼 | `ios`, `android`, `all` 중 하나입니다. iOS는 Mac에서, Android는 `PATH`에 `adb`가 있는 모든 환경에서 사용할 수 있습니다. |
| `--device` | 모든 기기 | 이름이나 ID가 정확히 일치하는 기기만 제공하려면 지정하세요. iOS 시뮬레이터와 Android AVD에 사용할 수 있습니다. |
| `--token` | 없음 | 릴레이 호스트의 `localhost`가 아닌 주소로 연결할 때 사용하는 **Agent** 유형 토큰입니다. `TAPFLOW_AGENT_TOKEN`도 사용할 수 있으며 둘 다 설정하면 옵션이 우선합니다. |

한 머신에서는 플랫폼마다 에이전트를 최대 하나만 실행할 수 있습니다. 이미 에이전트가 실행 중인 플랫폼에서 에이전트를 시작하면 **AGENT ALREADY RUNNING**을 출력하고 중지합니다.

플랫폼은 차례로 연결됩니다. 첫 플랫폼의 연결이 실패하면 명령이 해당 플랫폼의 **CONNECTION FAILED** 배너와 원인을 출력하고 `1`로 종료됩니다. 다른 플랫폼이 연결된 뒤에 연결이 실패하면 실패 내용을 경고로 출력하고 연결된 플랫폼은 계속 실행됩니다.

Mac에서는 에이전트가 시작할 때 macOS에 오디오 녹음 권한을 요청합니다. `TAPFLOW_AUDIO=off`로 설정하면 권한 요청을 건너뜁니다([오디오](/ko/testing/audio#permission-one-time)).

에이전트는 자신을 서비스로 설치하지 않습니다. 계속 실행하려면 PM2나 launchd 같은 프로세스 관리자를 사용하세요. Ctrl+C를 누르면 `0`, `SIGTERM`을 받으면 `143`으로 종료됩니다.

::: tip 유선 LAN 권장
기기를 실행하는 Mac과 릴레이 호스트를 같은 유선 LAN에 연결하세요. Wi-Fi에서는 신호 강도와 관계없이 Mac의 스트림이 버벅일 수 있습니다([스트림이 지연되거나 버벅임](/ko/troubleshooting/streaming#stream-lag)).
:::

<a id="원격-릴레이-인증"></a>

## 다른 호스트의 릴레이에 연결 {#remote-relay-authentication}

릴레이 호스트에서 실행하는 에이전트가 루프백(`localhost`)으로 연결할 때는 토큰이 필요하지 않습니다. 같은 Mac에서 LAN 주소로 연결하거나 터널로 연결하는 경우를 포함해 그 밖의 모든 연결에는 토큰이 필요합니다. 토큰을 사용하면 네트워크의 다른 컴퓨터가 에이전트를 사칭해 테스트 세션에 화면을 보내는 일을 막을 수 있습니다. 사무실 밖에서 브라우저로 릴레이에 접속하는 방법은 [외부 접속](/ko/operate/external-access)을 참고하세요.

<a id="토큰-발급"></a>

### 토큰 만들기 {#create-a-token}

**Agent** 유형 토큰은 스코프가 `agent`인 개인 액세스 토큰(PAT)입니다. 대시보드에서 **Settings → Tokens → New token**을 열고 유형을 **Agent**로 설정하세요. Admin만 **Agent** 유형 토큰을 만들 수 있습니다. 성공 화면에는 이 릴레이에 사용할 수 있는 `tapflow agent start` 명령이 표시되므로 Mac에서 실행하세요.

토큰을 만든 팀원이 팀의 Admin인 동안에만 토큰을 사용할 수 있습니다. Admin이 아니게 되거나 팀에서 제거되면 릴레이가 그 토큰을 사용하는 모든 에이전트의 연결을 끊습니다. 다시 연결하려면 Admin이 새 토큰을 만들어야 합니다.

<a id="토큰-전달"></a>

### 토큰 넘기기 {#pass-the-token}

`--token`으로 토큰을 넘기거나 에이전트 환경에 `TAPFLOW_AGENT_TOKEN`을 설정하고 `--token`을 생략하세요.

```sh
tapflow agent start --relay ws://192.168.x.x:4000
```

에이전트가 시작할 때 토큰이 없거나 만료 또는 폐기되어 릴레이가 토큰을 거부하면 에이전트는 원인과 토큰을 만드는 방법을 출력하고 종료합니다.

### 연결이 끊긴 경우 {#when-the-connection-drops}

에이전트는 실행 중인 동안 자동으로 다시 연결을 시도합니다. 재시도 간격은 1, 2, 4, 8, 16초로 늘어나고 이후에는 30초입니다. 릴레이는 기본으로 에이전트의 세션을 15초 동안 유지하므로(`TAPFLOW_AGENT_GRACE_MS`) 연결이 잠깐 끊겨도 세션이 끝나지 않습니다. 에이전트가 연결된 동안 토큰이 폐기되어도 에이전트는 종료되지 않습니다. 릴레이가 연결을 끊으면 에이전트는 계속 연결을 시도합니다.

## 에이전트가 제공하는 기기 {#devices-the-agent-offers}

<a id="시뮬레이터-확인"></a>

<a id="list-available-simulators"></a>

에이전트가 제공할 수 있는 시뮬레이터와 AVD를 확인하려면 다음 명령을 실행하세요.

```sh
tapflow devices
```

<a id="여러-시뮬레이터-동시-사용"></a>

<a id="multiple-simulators"></a>

에이전트는 머신의 모든 시뮬레이터와 AVD를 제공하거나 `--device`로 지정한 기기만 제공합니다. 대시보드의 Mac 카드에는 제공하는 전체 기기 중 실행 중이 아닌 기기 수가 표시됩니다. `2/4 slots`는 네 대 중 두 대가 실행 중이 아니라는 뜻입니다. 동시에 실행할 수 있는 기기 수는 Mac의 메모리와 CPU에 따라 다릅니다([Mac 리소스 확장](/ko/operate/scaling)).

자동화 실행(플로우 실행과 AI 에이전트)이 계속 실행하는 기기 수는 기본으로 Mac마다 제한됩니다([설정 파일](/ko/reference/configuration)의 `TAPFLOW_MAX_AUTOMATED_DEVICES`). 팀원이 여는 세션에는 이 제한이 적용되지 않습니다.

팀원이 기기에서 세션을 열면 에이전트가 기기를 시작합니다.

## iOS {#ios}

<a id="사전-요구사항"></a>

<a id="prerequisites"></a>

Xcode나 시뮬레이터 런타임이 없으면 `tapflow setup ios`를 실행하세요. setup은 Xcode를 직접 설치할 수 없으며 App Store를 엽니다([환경 준비](/ko/operate/environment-setup#ios)).

<a id="트러블슈팅"></a>

<a id="troubleshooting"></a>

## Android {#android}

<a id="사전-요구사항-1"></a>

<a id="prerequisites-1"></a>

에이전트는 Android의 부팅이 끝날 때까지 기다린 뒤 에뮬레이터를 스트리밍합니다. Mac에서는 기본으로 에뮬레이터 내부가 아닌 Mac에서 프레임을 H.264로 인코딩하며 초당 최대 30프레임을 사용합니다(`TAPFLOW_ANDROID_FPS`로 변경 가능). 이 인코더를 실행할 수 없으면 에이전트는 에뮬레이터 내부에서 인코딩하는 대체 경로로 스트리밍합니다.

<a id="avd-생성"></a>

### AVD 만들기 {#create-an-avd}

머신에 AVD가 없으면 `tapflow setup android`가 android-35 `google_apis` 이미지로 최대 네 개를 만듭니다. `tapflow-compact`, `tapflow-phone`, `tapflow-large`, `tapflow-tablet`입니다([환경 준비](/ko/operate/environment-setup#android)). AVD가 하나라도 있으면 만들지 않습니다. 직접 만들려면 Android Studio의 Device Manager를 사용하세요([가상 기기 만들기 및 관리](https://developer.android.com/studio/run/managing-avds)).

::: warning google_apis 이미지 사용
테스트한 `google_apis` 시스템 이미지를 사용하세요. `google_apis_playstore` 이미지는 테스트하지 않았으며 비정상 종료된 적이 있습니다.
:::

<a id="트러블슈팅-1"></a>

<a id="troubleshooting-1"></a>

## 기기가 표시되지 않는 경우 {#if-a-device-does-not-show-up}

기기가 표시되지 않거나 시작되지 않으면 `tapflow doctor`를 실행하고([환경 준비](/ko/operate/environment-setup#tapflow-doctor)) [문제 해결](/ko/troubleshooting)을 참고하세요.

<a id="스트림-품질"></a>

## 스트림 품질 {#stream-quality}

스트림 해상도는 세션을 시작한 사람이 릴레이에 접속한 방식에 따라 정해집니다. 디코더는 브라우저마다 따로 고릅니다. [스트림 품질](/ko/operate/streaming-quality)을 참고하세요.

<a id="호스트-디스플레이와-절전"></a>

## 호스트 디스플레이와 잠자기 {#host-display-and-sleep}

Mac에서는 에이전트가 연결된 동안 Mac이 잠자기 상태로 전환되지 않으며 기본으로 디스플레이도 켜진 상태를 유지합니다. 디스플레이가 잠자기 상태가 되면 macOS가 시뮬레이터의 렌더링과 인코딩 속도를 낮춰 스트림이 느려집니다.

디스플레이가 잠자기 상태로 전환되도록 하려면 `TAPFLOW_ALLOW_DISPLAY_SLEEP`에 `1`처럼 비어 있지 않은 값을 설정하세요. 그래도 Mac은 스스로 잠자기 상태로 전환되지 않습니다.
