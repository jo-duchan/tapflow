---
title: 오디오
description: "QA 세션에서 iOS 시뮬레이터와 Android 에뮬레이터의 소리를 브라우저로 듣습니다. 기기를 실행하는 Mac에서는 소리가 나지 않습니다(Android는 macOS 14.2 이상에서 gRPC로 연결된 에뮬레이터일 때)."
---

# 오디오

[QA 세션](/ko/testing/qa-session)에서 테스트하는 동안 브라우저 탭으로 기기 소리를 들으며 화면과 함께 앱의 소리도 확인할 수 있습니다. 앱 소리, 웹 오디오(예: 앱 내 브라우저에서 재생하는 동영상), 시스템 소리가 모두 들립니다.

<a id="기본-켜짐"></a>

## 기본으로 켜짐 {#on-by-default}

오디오는 iOS 시뮬레이터와 gRPC로 연결된 Android 에뮬레이터에서 기본으로 켜져 있습니다. 실제 Android 기기와 gRPC 없이 연결된 에뮬레이터에서는 브라우저로 소리가 나오지 않습니다([기기 구분 방법](/ko/testing/device-controls#rotate-android)). 소리는 기기를 사용하는 사람의 브라우저 탭에서만 재생됩니다.

<a id="볼륨"></a>

대시보드에는 음량이나 음소거 컨트롤이 없습니다. 소리를 끄려면 브라우저 탭을 음소거하세요. iOS에서는 브라우저의 소리가 시뮬레이터의 음량을 따릅니다.

<a id="요구-사항"></a>

## 플랫폼 지원 {#platform-support}

| | iOS | Android |
|---|---|---|
| 지원 여부 | 지원 | gRPC로 연결된 에뮬레이터 |
| 소리 캡처 방식 | Mac의 시뮬레이터 프로세스에서 캡처합니다(Core Audio process taps) | 에뮬레이터의 오디오 스트림에서 캡처합니다 |
| Mac 자체 스피커 | 소리가 나지 않습니다 | macOS 14.2 이상에서는 소리가 나지 않고 이전 버전에서는 소리가 납니다 |

<a id="에이전트-mac은-조용합니다"></a>

## Mac에서 소리가 나지 않습니다 {#the-agent-mac-stays-quiet}

오디오가 켜져 있으면 iOS 시뮬레이터는 기기를 실행하는 Mac에서 항상 소리가 나지 않습니다. gRPC로 연결된 Android 에뮬레이터는 macOS 14.2 이상에서 소리가 나지 않습니다. 그 이전 버전이거나 gRPC 없이 연결된 에뮬레이터는 Mac 스피커로도 소리가 나오므로 Mac의 음량을 낮추세요. 그러면 여럿이 함께 쓰거나 아무도 없는 Mac에서도 소음이 생기지 않습니다. tapflow는 기기 소리만 끄며 Mac의 다른 앱 소리는 평소대로 납니다.

## 제한 사항 {#limits}

- 네트워크가 혼잡하면 tapflow가 영상보다 소리를 먼저 버리도록 되어 있어 화면이 계속 움직이는 동안 소리가 끊길 수 있습니다.
- [녹화](/ko/testing/screenshots-and-recordings#recordings) 영상에는 소리가 담기지 않습니다.

## 설정(운영자) {#setup-operator}

오디오는 macOS 권한을 한 번 허용하는 것 말고는 설정할 것이 없습니다. tapflow 에이전트 하나에서 오디오를 끄려면 그 에이전트를 `TAPFLOW_AUDIO=off`로 시작하세요.

```bash
TAPFLOW_AUDIO=off tapflow agent start
```

그 에이전트에서는 두 플랫폼 모두 오디오가 꺼지고 영상에는 영향이 없습니다. Mac에서 나는 소리도 달라집니다. iOS 시뮬레이터는 더 이상 음소거되지 않아 Mac 스피커로 소리가 나옵니다. tapflow가 시작하는 Android 에뮬레이터는 소리 없이 실행됩니다.

<a id="권한-최초-1회"></a>

### 권한(최초 1회) {#permission-one-time}

macOS의 오디오 녹음 권한은 iOS 시뮬레이터 소리를 캡처할 때와 Android 에뮬레이터 소리가 Mac 스피커로 나오지 않게 할 때 쓰입니다. 처음 필요할 때 macOS가 기기를 실행하는 Mac에서 권한을 요청하므로 대시보드 사용자가 아니라 그 Mac 앞에 있는 사람이 허용합니다.

`tapflow start`와 `tapflow agent start`는 시작할 때 권한을 요청합니다. 이때 Mac 앞에서 허용해 두면 첫 기기 부팅 때 요청을 놓치지 않습니다. `tapflow setup ios`를 터미널에서 실행하면 지금 권한을 요청할지 먼저 묻고 동의하면 요청합니다.

<a id="문제-해결"></a>

## 문제 해결 {#troubleshooting}

**브라우저에서 소리가 나지 않습니다**

- 브라우저 탭이 음소거되어 있지 않은지 확인하고 iOS에서는 시뮬레이터의 음량이 올라가 있는지도 확인하세요. Android에서 **Rotate**로 세로와 가로만 전환되는 기기는 브라우저로 소리가 나오지 않습니다.
- 그래도 소리가 나지 않으면 운영자에게 `TAPFLOW_AUDIO`가 `off`로 설정되어 있지 않은지, 기기를 실행하는 Mac에서 오디오 녹음 권한을 허용했는지 확인해 달라고 요청하세요. 권한을 허용한 뒤에는 `tapflow agent start`로 tapflow 에이전트를 다시 시작해야 합니다.

**Mac에서 에뮬레이터 소리가 납니다(Android)**

- macOS 14.2 이전 버전에서는 정상적인 동작입니다. Mac의 음량을 낮추세요.

## 관련 문서 {#related}

- [QA 세션](/ko/testing/qa-session#features): 세션에서 할 수 있는 일을 안내합니다.
- [스트림 품질](/ko/operate/streaming-quality): 스트림 프로필과 영상 튜닝 방법을 안내합니다.
