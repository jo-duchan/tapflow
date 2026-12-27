---
title: Mac 리소스 확장
description: "Mac을 추가해 더 많은 기기를 동시에 실행하는 방법과 Mac 한 대가 실행하는 기기 수를 정하는 규칙을 안내합니다. Mac Resources 페이지에서 각 Mac의 CPU와 RAM 사용량을 살펴보고 에이전트를 이름으로 구분하는 방법도 다룹니다."
---

# Mac 리소스 확장 {#scaling-mac-resources}

<a id="mac-리소스-확장"></a>

같은 릴레이에 Mac을 추가하면 더 많은 시뮬레이터와 에뮬레이터를 동시에 실행할 수 있습니다. 각 Mac에서는 tapflow 에이전트를 따로 실행하고 그 Mac의 기기는 팀원이 QA 세션에서 고르는 목록에 추가됩니다. [배포 방식 선택](/ko/operate/deployment)에서 설명한 것처럼 모든 Mac을 릴레이와 같은 LAN에 둡니다. 그렇지 않으면 기기의 탭, 스와이프, 스트림이 지연될 수 있습니다.

## Mac 추가 {#adding-a-second-mac}

<a id="mac-추가"></a>

1. 새 Mac에 릴레이와 같은 버전의 tapflow를 설치한 뒤(릴레이 호스트에서 `tapflow --version`으로 확인한 버전으로 `npm install -g tapflow@<version>`) `tapflow setup`으로 실행할 플랫폼을 준비합니다([환경 준비](/ko/operate/environment-setup)). npm 12 이상에서는 설치 명령에 [이 명령](/ko/troubleshooting/install-and-agents#install-scripts-blocked)의 `--allow-scripts` 옵션을 추가하세요.
2. Admin이 **Settings → Tokens**에서 **Agent** 유형 토큰(스코프 `agent`)을 만듭니다([에이전트 설정](/ko/operate/agents#remote-relay-authentication)).
3. 새 Mac에서 에이전트를 시작할 때는 `localhost`가 아닌 릴레이 호스트의 LAN 주소를 사용합니다. 새 Mac에서 `localhost`는 그 Mac 자신을 가리킵니다.

   ```sh
   tapflow agent start --relay ws://192.168.x.x:4000 --token tflw_pat_xxxxxxxx
   ```

   릴레이에서 [HTTPS](/ko/operate/https)를 제공하면 `wss://`와 릴레이의 호스트 이름을 사용합니다. 에이전트는 Mac에서 실행할 수 있는 모든 플랫폼에서 시작합니다. 하나만 실행하려면 `--platform ios` 또는 `--platform android`를 추가합니다.

에이전트가 릴레이로 먼저 연결하므로 새 Mac에는 외부에서 들어올 포트를 열 필요가 없습니다. 연결이 완료되면 QA 세션의 기기 목록에 새 Mac의 기기가 표시됩니다. 팀원이 기기를 고르면 부팅됩니다.

## Mac 한 대에서 실행할 수 있는 기기 수 {#simulators-per-mac}

<a id="mac당-디바이스-수"></a>

tapflow는 Mac 한 대의 기기 수를 고정해 두지 않습니다. 시뮬레이터와 에뮬레이터는 기기마다 메모리와 CPU를 사용합니다. 사용량이 많은 Mac이 기기를 더 맡지 않도록 tapflow는 다음 세 가지 규칙을 적용합니다.

- **CPU나 RAM이 제한을 넘은 Mac**: 팀원이 그 Mac에서 세션을 시작할 수 없습니다. 기본 제한은 80%입니다. RAM만 제한을 넘었다면 이미 실행 중인 기기는 고를 수 있습니다. Mac에서 기기를 부팅하는 동안에는 부팅 때문에 CPU 사용량이 올라가므로 세션 시작을 판단할 때 CPU 사용량을 보지 않습니다([Mac 선택](/ko/testing/qa-session#select-mac)). 제한은 릴레이 호스트의 `TAPFLOW_RESOURCE_THRESHOLD_PERCENT`로 변경합니다.
- **한 번에 하나씩 부팅**: Mac은 한 번에 기기 하나를 부팅합니다. 다만 팀원이 고른 기기는 최대 1분만 기다리고 그 뒤에는 다른 기기가 아직 부팅 중이어도 부팅합니다. 플로우 실행은 기다렸다가 스스로 다시 시도합니다. AI 에이전트는 Mac이 사용 중이니 30초쯤 뒤에 다시 시도하라는 안내를 받습니다.
- **플로우 실행과 AI 에이전트가 띄워 두는 기기**: 플로우 실행과 AI 에이전트는 Mac 한 대에서 메모리 용량(GB)의 절반만큼 기기를 동시에 실행해 둘 수 있습니다. 최소 1대, 최대 8대입니다. Android 에뮬레이터는 2대로 계산합니다. 예를 들어 16GB Mac에서는 8대까지이므로 iOS 시뮬레이터 8대, Android 에뮬레이터 4대, 시뮬레이터 4대와 에뮬레이터 2대 중 한 가지로 채울 수 있습니다. 이 수는 상한일 뿐이며 위의 CPU·RAM 제한은 그대로 적용됩니다. 이 수는 릴레이 호스트의 `TAPFLOW_MAX_AUTOMATED_DEVICES`로 변경합니다. 팀원이 연 세션은 집계하지 않습니다.

두 변수는 [릴레이](/ko/reference/configuration#relay-variables)에서 확인할 수 있습니다. 팀원이 고를 수 있는 Mac이 없는 일이 잦다면 Mac을 추가합니다.

## Mac 사용량 살펴보기 {#monitoring}

<a id="모니터링"></a>

<a id="mac-resources"></a>

대시보드 사이드바에서 **Mac Resources**를 열면 각 Mac의 CPU와 RAM 사용량을 시간에 따라 살펴볼 수 있습니다. 세션이 거부되기 전에 어느 Mac이 제한에 가까워지는지도 확인할 수 있습니다. 모든 역할이 이 페이지를 열 수 있습니다.

| 항목 | 표시 내용 |
|---|---|
| **Macs** 목록 | 현재 연결되어 있거나 최근 30일 이내에 사용량이 기록된 Mac을 이름으로 표시합니다. 에이전트가 연결된 Mac에는 초록색 점이 표시됩니다. Mac을 고르면 차트를 볼 수 있습니다. |
| <strong>CPU %</strong>와 <strong>RAM %</strong> 차트 | 선택한 기간의 Mac 사용량과 현재 값을 표시합니다. |
| 기간 | **1h**, **6h**, **24h**(기본값), **7d** 중에서 고릅니다. |

릴레이는 Mac마다 매분 값 하나를 저장하고 30일 동안 보관합니다. 한 Mac에서 iOS와 Android 에이전트를 모두 실행해도 목록에는 한 번 표시됩니다.

## 에이전트 이름 {#agent-names}

<a id="에이전트-이름"></a>

각 에이전트에는 Mac의 호스트 이름이 부여됩니다. Mac의 호스트 이름은 보통 `.local`로 끝납니다. 에이전트 이름을 바꾸려면 **System Settings → General → Sharing → Local hostname**에서 이름을 변경한 뒤 에이전트를 다시 시작합니다. 이전 이름은 30일간의 사용량 기록이 만료될 때까지 **Mac Resources**에 남습니다.

연결된 에이전트와 기기 목록을 보려면 릴레이 호스트에서 [`tapflow status`](/ko/reference/cli#tapflow-status)를 실행하세요. 릴레이는 릴레이 호스트에서 실행한 이 명령에만 응답합니다. `--relay`를 언제 지정하는지는 CLI 레퍼런스에 있습니다. Docker에서 실행하는 릴레이는 이 명령에 응답할 수 없습니다. 이때는 대시보드의 **Mac Resources**에서 연결된 Mac을, [QA 세션](/ko/testing/qa-session#select-device)의 기기 목록에서 기기와 사용 중인 기기를 확인하세요.

```text
  Connecting to ws://localhost:4000…

  ● agent  ◉ in use  ○ idle

  ● mac-mini-office.local  (iOS)
      ○  iPhone 16 Pro
      ○  iPhone 15

  ● mac-mini-lab.local  (iOS)
      ◉  iPhone 14

  ● mac-mini-lab.local  (Android)
      ○  tapflow-phone

  3 agent(s) · 4 device(s) · 1 active session(s)
```

두 플랫폼을 모두 실행하는 Mac은 이름 뒤에 `(iOS)` 또는 `(Android)`가 붙어 두 번 표시됩니다. 사용 중인 기기는 `◉`로 표시되며 AI 에이전트나 플로우 실행이 사용 중이면 사용자와 클라이언트도 함께 표시됩니다([`tapflow status`](/ko/reference/cli#tapflow-status)).

## 관련 문서 {#related}

- [에이전트 설정](/ko/operate/agents): 에이전트를 시작하는 방법과 에이전트가 제공하는 기기를 안내합니다.
- [배포 방식 선택](/ko/operate/deployment): 릴레이와 Mac을 어디에 두는지 안내합니다.
- [QA 세션](/ko/testing/qa-session#select-mac): 팀원이 제한을 넘은 Mac을 고를 때 표시되는 내용을 안내합니다.
