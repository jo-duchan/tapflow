---
title: 스트림과 세션
description: "지연되거나 버벅이거나 흐리게 보이는 스트림과 저절로 종료되거나 시작할 수 없는 세션을 다룹니다. Wi-Fi와 AWDL, Mac 부하, 디스플레이 잠자기, HTTPS를 사용하지 않을 때의 해상도 제한을 살펴봅니다."
---

# 스트림과 세션

지연되거나 버벅이거나 흐리게 보이는 스트림과 저절로 종료되거나 시작할 수 없는 세션의 문제 해결 방법을 안내합니다.

## 스트림이 지연되거나 버벅임 {#stream-lag}

다음 세 가지를 순서대로 확인하세요. 기기를 실행하는 Mac과 릴레이 호스트 사이의 네트워크, 그 Mac의 CPU 또는 메모리 부족 여부, 디스플레이의 잠자기 상태 전환 여부입니다.

### 머신이 Wi-Fi로 연결됨 {#prefer-a-wired-lan}

<a id="lan-유선-권장"></a>

릴레이와 기기를 서로 다른 머신에서 실행하면 화면은 기기를 실행하는 Mac에서 릴레이 호스트로 전달되므로 두 머신 사이의 연결이 스트림 품질을 좌우합니다. 두 머신을 모두 이더넷으로 LAN에 연결하세요. Wi-Fi도 작동하지만 지연과 지터가 늘어나며 Mac에서는 아래와 같이 일정한 주기로 멈칫거릴 수 있습니다.

### Wi-Fi에서 초당 약 두 번 멈칫거림(AWDL) {#periodic-hitching-every-0-5s-on-wi-fi-awdl}

<a id="wi-fi에서-약-0-5초-주기로-끊기는-경우-awdl"></a>

스트림이 초당 약 두 번씩 일정한 주기로 멈칫거리고 기기를 실행하는 Mac 또는 릴레이 호스트가 Wi-Fi를 사용하는 Mac이라면 AWDL(Apple Wireless Direct Link)이 원인일 가능성이 큽니다. AWDL은 AirDrop, AirPlay, Handoff, Sidecar에서 사용하는 무선 연결입니다. AWDL이 활성화된 동안 Mac의 Wi-Fi는 한 번에 약 90 ms씩 채널을 벗어나며 그때마다 스트림이 멈칫거립니다.

AWDL은 이더넷 트래픽에 영향을 주지 않으므로 유선으로 연결하면 이 멈칫거림이 사라집니다. Mac에서 Wi-Fi를 계속 사용해야 한다면 **System Settings**에서 AWDL을 시작하는 기능을 끄세요. 아래 설정에는 관리자 권한이 필요하지 않으며 나중에 모두 다시 켤 수 있습니다.

- **AirDrop**: **No One**으로 설정합니다.
- **AirPlay Receiver**: 끕니다(General → AirDrop & Handoff).
- **Handoff**: 끕니다(같은 위치).
- **Bluetooth**: 끕니다. Bluetooth 키보드, 마우스, 헤드폰도 연결이 끊깁니다.

확인하려면 그 Mac에서 10 ms마다 라우터에 ping을 보내세요. 관리자 권한이 필요하며 `sudo ping -i 0.01` 뒤에 라우터 주소를 붙여 실행합니다. AWDL이 활성화되어 있으면 응답 시간이 톱니 모양으로 오르내립니다. 유선 연결에서 이 패턴이 사라진다면 AWDL이 원인일 가능성이 큽니다. macOS가 나중에 AWDL을 다시 활성화할 수 있으므로 멈칫거림이 다시 나타나면 확인하세요.

::: tip AWDL 직접 끄기
`sudo ifconfig awdl0 down`을 실행하면 다음에 재시작하거나 AirDrop을 사용할 때까지 AWDL이 꺼집니다. 관리자 권한이 필요하므로 위 설정이나 유선 연결을 사용하는 것이 좋습니다.
:::

### Mac의 CPU 또는 메모리가 부족함 {#host-cpu-ram-pressure}

<a id="호스트-cpu·ram-부족"></a>

기기를 실행하는 Mac의 CPU 또는 메모리가 부족하면 스트림이 지연됩니다. 특히 메모리가 부족할 때 그렇습니다. 대시보드 사이드바에서 **Mac Resources**를 열어 그 Mac의 CPU와 RAM을 확인하세요([Mac 사용량 살펴보기](/ko/operate/scaling#monitoring)). 부하를 낮추려면 그 Mac에서 동시에 실행하는 기기 수를 줄이거나 릴레이를 다른 머신에서 실행하거나 Mac을 추가하세요([Mac 리소스 확장](/ko/operate/scaling)).

### 디스플레이가 잠자기 상태로 전환됨 {#display-sleep}

<a id="디스플레이-절전"></a>

Mac의 디스플레이가 꺼질 때마다 스트림이 느려진다면 에이전트를 실행할 때 `TAPFLOW_ALLOW_DISPLAY_SLEEP`을 설정했는지 확인하세요. 이 변수를 설정하지 않으면 에이전트는 릴레이에 처음 연결할 때부터 중지될 때까지 유휴 상태에서 Mac과 디스플레이가 잠자기 상태로 전환되지 않게 합니다(`caffeinate -di`). 디스플레이가 잠자기 상태에 들어가면 시뮬레이터와 에뮬레이터가 느려지기 때문입니다. 변수를 설정하면 에이전트는 Mac만 잠자기 상태로 전환되지 않게 합니다. 디스플레이를 켜 두려면 이 변수 없이 에이전트를 시작하세요([호스트 디스플레이와 잠자기](/ko/operate/agents#host-display-and-sleep)).

## 스트림이 흐림 {#blurry-or-low-resolution-stream-on-lan}

<a id="lan에서-화면이-흐리거나-해상도가-낮은-경우"></a>

기본적으로 해상도 제한은 세션을 시작하는 사람의 연결 방식에 따라 달라지며 세션을 지켜보는 모든 사람에게 같은 스트림이 표시됩니다.

- LAN에서 일반 HTTP로 연결: 긴 변 기준 최대 1280 px.
- LAN에서 HTTPS로 연결하거나 `localhost`로 연결: 기기의 네이티브 해상도.
- LAN 외부에서 연결: HTTPS를 사용해도 기본으로 긴 변 기준 최대 1000 px.

Android 에뮬레이터가 대체 경로인 scrcpy로 스트리밍할 때는 위 제한이 모두 적용되지 않습니다.

LAN에서 제한을 없애려면 릴레이에 HTTPS를 설정하세요([HTTPS](/ko/operate/https)). HTTPS 없이 제한을 높이려면 에이전트에 `TAPFLOW_MAX_SIZE_LAN`을 설정하세요. 이미지가 클수록 일반 HTTP로 연결한 브라우저의 디코딩 부하가 커집니다. 브라우저별 디코더(**Smooth** 또는 **Standard**)와 전체 설정은 [스트림 품질](/ko/operate/streaming-quality)을 참고하세요.

## 세션이 저절로 종료되거나 시작되지 않음 {#session-issues}

<a id="세션-관련"></a>

### 기기가 종료됨 {#session-ends-automatically}

<a id="세션이-자동으로-종료됨"></a>

대시보드에서 기기 화면을 나가면 기기가 즉시 종료됩니다. 탭을 닫거나 연결이 끊기면 5분 동안 돌아오기를 기다린 뒤 기기가 종료됩니다([세션 나가기](/ko/testing/qa-session#leave-a-session), [세션으로 돌아가기](/ko/testing/qa-session#return-to-a-session)). 세션을 열어 둔 상태라면 입력이 없어도 시간이 지나 종료되지 않습니다.

5분을 바꾸려면 릴레이를 실행하는 셸이나 서비스의 환경 변수로 `IDLE_TIMEOUT_MS`에 밀리초 값을 숫자로만 써서(예: `600000`) 설정하고 릴레이를 다시 시작하세요. 데이터 디렉터리의 `.env`에 넣으면 반영되지 않습니다. 릴레이는 값의 앞부분에 있는 숫자만 읽습니다. `1e6`은 1밀리초로 읽히고 숫자로 읽을 수 없는 값을 넣으면 기기가 거의 즉시 종료됩니다.

### 세션이 종료되었거나 시작할 수 없다는 알림이 표시됨 {#session-notices}

세션을 시작할 수 없거나 세션이 종료되면 대시보드의 알림에 이유가 표시됩니다. 에이전트 연결이 끊겼거나 다른 브라우저에 기기가 열려 있거나 Mac의 부하가 너무 큰 경우입니다. 각 알림과 조치 방법은 [QA 세션 문제 해결](/ko/testing/qa-session#troubleshooting)을 참고하세요.
