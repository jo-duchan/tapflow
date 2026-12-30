---
title: 네트워크 제어
description: "QA 세션에서 기기를 오프라인으로 전환하고 다시 온라인으로 복구해 오프라인 배너와 재시도를 확인합니다. iOS에서는 기기를 실행하는 Mac에 네트워크 확장을 한 번 설치해야 합니다."
---
# 네트워크 제어

브라우저에서 [QA 세션](/ko/testing/qa-session)의 기기를 오프라인으로 전환하고 다시 온라인으로 복구할 수 있습니다. 오프라인 배너와 재시도처럼 연결이 없을 때만 나타나는 동작을 확인할 때 사용합니다. 오프라인으로 전환되는 기기는 선택한 기기뿐입니다. 같은 Mac에서 실행 중인 다른 기기와 Mac 자체의 네트워크는 계속 동작합니다.

**tapflow는 기기의 새 연결을 막을 수 없으면 기기를 오프라인으로 전환하지 않습니다.** 요청이 그대로 나가는데 앱에만 오프라인이라고 알리면 화면만 오프라인이 되어 앱이 오프라인에서 어떻게 동작하는지 확인할 수 없기 때문입니다. 이때 tapflow는 오프라인 전환을 거부하고 버튼의 툴팁에 이유를 표시합니다. 오프라인이어도 통과하는 연결은 [아래](#what-is-cut-and-what-is-not)에 있습니다.

## 사용 방법 {#how-to-use}

iOS에서는 운영자가 Mac에 네트워크 확장을 한 번 설치해 두어야 합니다([설정](#setup-operator)).

1. iOS에서는 **Launch app**으로 앱을 여세요. tapflow는 자신이 실행한 앱에만 오프라인 상태를 알리고 그 앱에 열려 있던 연결을 닫습니다.
2. [QA 세션](/ko/testing/qa-session)의 툴바에서 **Take device offline**을 누릅니다.
3. 화면을 열거나 당겨서 새로고침하는 등 앱이 서버에 새 요청을 보내게 한 뒤 오프라인에서 어떻게 동작하는지 확인합니다.
4. **Bring device online**을 눌러 네트워크를 복구합니다.

확인을 마치면 **Bring device online**을 누르세요. iOS에서는 세션을 나가도 기기가 온라인으로 돌아옵니다. Android에서는 그렇지 않습니다. 에뮬레이터는 세션에서 다시 시작되거나(재시작 포함) `tapflow flow run`이 실행 전에 기기를 초기화할 때까지 오프라인으로 남습니다.

같은 확인을 자동으로 반복하려면 [Flow Capture](/ko/testing/flow-capture#switching-the-network)로 테스트한 과정을 플로우로 만들거나 [`setNetwork`](/ko/automation/flows#going-offline) 단계를 직접 작성하세요. AI 에이전트는 MCP 서버의 [`set_network`](/ko/ai-agents/mcp-server#tools-input) 도구로 네트워크를 전환합니다.

<a id="무엇이-끊기고-무엇이-남는가"></a>

## 차단되는 연결과 차단되지 않는 연결 {#what-is-cut-and-what-is-not}

기기가 오프라인인 동안 기기가 새로 여는 연결은 실패합니다. iOS에서는 세 가지가 계속 통과합니다. Mac 자체의 루프백 주소로 가는 연결([Localhost는 차단되지 않습니다](#localhost-is-not-cut)), UDP(53번 포트)로 하는 DNS 조회, 그리고 Mac이 시뮬레이터의 것인지 판단하지 못한 드문 연결입니다.

버튼을 누르기 전에 이미 열려 있던 연결은 플랫폼마다 다르게 처리합니다.

- **iOS**: tapflow가 실행한 앱 안에서만 기존 연결을 닫습니다. 시뮬레이터의 Safari 같은 다른 앱은 기존 연결을 그대로 쓸 수 있습니다.
- **Android**: 에뮬레이터가 비행기 모드로 바뀌어 기기 전체의 기존 연결이 끊어집니다.

따라서 오프라인 동작은 버튼을 누른 뒤에 보낸 요청으로 확인하세요. 이미 전송 중이던 짧은 요청은 끊기기 전에 끝날 수 있고 iOS에서는 WebView나 다른 앱이 보내던 요청은 끊기지 않습니다. 그래서 기기가 아직 온라인인 것처럼 보일 수 있습니다.

<a id="로컬호스트는-끊기지-않습니다"></a>

## Localhost는 차단되지 않습니다 {#localhost-is-not-cut}

<Badge type="info" text="iOS 전용" />

iOS에서는 기기가 오프라인이어도 시뮬레이터의 앱이 Mac의 루프백 주소에서 실행 중인 Metro 같은 개발 서버에 접속할 수 있습니다. 디버그 빌드를 연결한 상태로 오프라인 동작을 확인할 수 있습니다.

## 플랫폼 지원 {#platform-support}

| | iOS | Android |
|---|---|---|
| 오프라인 전환 방식 | Mac의 tapflow 네트워크 확장이 시뮬레이터의 새 연결을 차단합니다 | 에뮬레이터가 비행기 모드로 전환됩니다 |
| 설정 | 운영자가 Mac에 네트워크 확장을 한 번 설치합니다([아래](#setup-operator)) | 없음 |

## 제한 사항 {#limits}

::: warning iOS에서는 WebView에 오프라인 상태를 알리지 않습니다
iOS에서는 WebView 안의 화면에 기기의 오프라인 상태를 알리지 않으므로 이 알림을 기다리는 배너가 나타나지 않습니다. WebView에 이미 열려 있던 연결도 끊기지 않습니다. tapflow는 자신이 실행한 앱 안에서만 열린 연결을 닫는데 WebView의 네트워크는 별도 프로세스에서 동작하기 때문입니다. 새 연결은 실패하지만 새 요청이 기존 연결을 사용하면 성공할 수 있습니다.

WebView 화면을 확인하려면 앱을 종료하고 기기를 오프라인으로 전환한 뒤 **Launch app**으로 앱을 여세요. 이때는 WebView가 사용할 기존 연결이 없으므로 요청이 실패합니다. Mac 자체로 보내는 요청은 예외입니다([Localhost는 차단되지 않습니다](#localhost-is-not-cut)).
:::

::: tip 실제 기기와 오류 코드가 다를 수 있습니다
앱에 표시되는 오류는 비행기 모드의 실제 기기에서 발생하는 오류와 다를 수 있습니다. iOS 시뮬레이터에서 `URLSession`이 `NSURLErrorNotConnectedToInternet` (`-1009`) 대신 `NSURLErrorNetworkConnectionLost` (`-1005`)를 보고하고 저수준 소켓의 `connect()`가 `EBADF`로 실패한 사례가 있습니다. 이는 예시이며 전체 목록은 아닙니다. 앱이 특정 오류 코드에 따라 다르게 동작한다면 실제 기기에서도 비행기 모드로 그 동작을 확인하세요.
:::

## 설정(운영자) {#setup-operator}

<a id="ios는-네트워크-확장이-필요합니다"></a>

### iOS에는 네트워크 확장이 필요합니다 {#ios-needs-the-network-extension}

iOS에서 네트워크를 제어하려면 시뮬레이터를 실행하는 Mac에 tapflow 네트워크 확장을 한 번 설치해야 합니다. 시뮬레이터는 Mac의 네트워크를 그대로 쓰고 끌 수 있는 무선 장치가 따로 없습니다. 그래서 확장은 시뮬레이터가 아니라 Mac에 설치합니다. 확장은 tapflow에 포함되어 있습니다. 설치와 승인 방법, 확장이 Mac에서 보는 정보, 제거 방법은 [iOS 네트워크 확장](/ko/operate/network-extension)을 참고하세요.

## 문제 해결 {#troubleshooting}

<a id="버튼이-이유를-말할-때"></a>

### 버튼에 이유가 표시되는 경우 {#when-the-button-says-why}

tapflow가 기기의 네트워크를 변경할 수 없으면 버튼 이름이 바뀌고 버튼에 마우스를 올렸을 때 이유가 표시됩니다. 이름이 <strong>Retry:</strong>로 시작하면 다시 눌러서 해결될 수 있습니다. 이름이 **— unavailable**로 끝나면 다시 눌러도 같은 결과가 나옵니다.

| 툴팁 문구 | 해결 방법 |
|---|---|
| **Launch an app through tapflow so it is told too.** | **Launch app**으로 앱을 여세요. 기기의 트래픽은 이미 차단되어 있지만 앱에는 tapflow가 실행한 경우에만 오프라인 상태를 알립니다. |
| **Restart the device so tapflow can set it up.** | [기기를 재시작하세요](/ko/testing/device-controls#restart). 기기가 부팅될 때 네트워크 제어가 설정되지 않았습니다. |
| **tapflow could not confirm the change — try again.** | 버튼을 다시 누르세요. 기기가 부팅 중이거나 기기 연결이 잠시 끊어지면 발생합니다. |
| **tapflow could not read the network state — try again.** | 버튼을 다시 누르세요. tapflow가 아직 Android 기기의 네트워크 상태를 읽지 못했습니다. 기기가 부팅 중이거나 기기 연결이 끊어지면 발생합니다. |
| **The device did not change when tapflow asked — try again, or use another device.** | 버튼을 다시 누르세요. 문제가 계속되면 다른 기기를 쓰세요. |
| **tapflow cannot tell this app it is off the network.** | 다시 눌러도 같은 결과가 나옵니다. 다른 앱으로 시도하고 운영자에게 Mac에서 `tapflow doctor ios`의 `Network hook` 줄을 확인해 달라고 요청하세요. |
| **This Mac is not set up to take devices off the network — see the network control guide.** | 운영자에게 네트워크 확장 설치를 요청하세요([설정](#setup-operator)). |
| **It went back on the network on its own.** | 처음부터 다시 확인하세요. 아래 안내를 참고하세요. |

기기가 8초 안에 응답하지 않으면 **The device did not answer. Its network state is unchanged as far as tapflow can tell.** 안내가 표시됩니다. 버튼을 다시 누르세요.

**The device went back on the network before you took it off. Anything checked while it was offline needs checking again.** 안내가 표시되면 확인하는 동안 기기가 스스로 온라인으로 돌아온 것이므로 처음부터 다시 확인하세요. 원인은 [오프라인이던 기기가 스스로 온라인으로 돌아왔습니다](/ko/operate/network-extension#network-stopped)를 참고하세요.

## 관련 문서 {#related}

- [QA 세션](/ko/testing/qa-session#features): 세션에서 할 수 있는 일을 안내합니다.
- [iOS 네트워크 확장](/ko/operate/network-extension): 확장의 설치, 승인, 제거와 문제 해결 방법을 안내합니다.

<!-- Old ids of sections that moved to another page. Not shown; a visit to one of these ids is sent on to
     data-moved-to (theme/MovedAnchors.vue). docsMoves checks that every target exists. -->
<div class="moved-anchors" hidden>
<a id="무엇을-신뢰하게-되는가" data-moved-to="/ko/operate/network-extension#무엇을-신뢰하게-되는가"></a>
</div>
