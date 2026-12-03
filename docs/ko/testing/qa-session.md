---
title: QA 세션
description: "브라우저에서 시뮬레이터나 에뮬레이터를 사용합니다. Mac과 기기를 선택하고 빌드를 실행한 뒤 세션을 나가거나 돌아올 수 있습니다. 세션에서 사용할 수 있는 모든 기능과 각 기능의 페이지를 안내합니다."
---

# QA 세션

QA 세션에서는 브라우저로 iOS 시뮬레이터나 Android 에뮬레이터에서 빌드를 테스트할 수 있습니다. 기기는 팀에서 tapflow용으로 설정한 Mac에서 실행되며 화면을 보면서 마우스와 키보드로 조작할 수 있습니다. [App Center](/ko/testing/app-center)에서 빌드의 **Start QA**를 클릭하면 세션이 시작됩니다. Mac과 기기를 차례로 선택하면 tapflow가 기기에 빌드를 설치합니다.

## 세션 시작 {#start-a-session}

### Mac 선택 {#select-mac}

**Select Mac**에는 빌드의 플랫폼에 맞는 기기가 있는 Mac마다 카드가 표시됩니다. 카드에는 Mac 이름, 부하 상태를 나타내는 점, 실행 중이 아닌 기기 수(`2/4 slots` 등), CPU와 RAM 사용량이 표시됩니다. 가능하면 녹색 점이 표시된 Mac을 선택하세요.

| 상태 표시 점 | 의미 |
|---|---|
| 녹색 | CPU와 RAM 사용량이 70% 미만 |
| 노란색 | CPU 또는 RAM 사용량이 70% 이상 80% 이하 |
| 빨간색 | CPU 또는 RAM 사용량이 80% 초과 |
| 회색 | 최근 사용량 보고가 없습니다. 보고가 끊긴 경우에는 카드에 **Stale**이 표시됩니다. |

CPU 또는 RAM 사용량이 한도를 넘은 Mac은 선택할 수 없습니다. 운영자가 변경하지 않았다면 한도는 80%입니다. 카드가 비활성화되며 마우스를 올리면 <strong>This Mac is currently overloaded. Try again later.</strong>가 표시됩니다. 다른 Mac을 선택하거나 잠시 후 다시 시도하세요. **Starting a device**가 표시된 카드는 선택할 수 있습니다. RAM 사용량만 한도를 넘은 Mac도 그 Mac의 기기 하나가 실행 중이면 선택할 수 있습니다.

Mac은 한 번에 기기 하나만 시작하므로 선택한 기기가 꺼져 있으면 차례를 기다려야 할 수 있습니다. 이때 정보 카드에 <strong>Another device is starting on this Mac. Yours starts next…</strong>가 표시됩니다. Mac의 메모리가 심각하게 부족하면 <strong>This Mac is low on memory. Yours starts when it frees up…</strong>가 표시됩니다. 기기는 최대 60초를 기다린 뒤 그대로 시작합니다.

### 기기 선택 {#select-device}

세션을 시작하려면 **Select device**에서 기기를 클릭하세요. 각 기기의 라벨에서 선택할 수 있는지 확인할 수 있습니다.

- **Booted**: 실행 중이며 사용 중이 아닙니다.
- **Available**: 꺼져 있으며 사용 중이 아닙니다. 선택하면 기기가 시작됩니다.
- **In use**: 팀원이 사용 중이므로 선택할 수 없습니다. AI 에이전트나 플로우 실행에서 사용하는 기기에는 **AI agent is driving it** 또는 **Flow runner is driving it**이 표시됩니다.
- **Your session is waiting for you**: 이 기기에서 자신의 세션 연결이 끊어진 상태입니다. 기기를 선택하면 앱을 떠났을 때의 상태로 이어서 사용할 수 있습니다.
- **Waiting for … to return**: 팀원의 연결이 끊어져 기기가 팀원을 기다리고 있습니다. 라벨에는 남은 시간이 대략 몇 분인지 표시됩니다. 확인 후 기기를 이어받을 수 있지만 팀원의 세션이 끝나고 테스트하던 앱 상태가 사라집니다. 기기를 이어받은 뒤 남은 시간 안에 원래 팀원이 돌아오면 그 팀원에게 지금 누가 기기를 쓰고 있는지 표시됩니다.
- **Not enough memory to start**: Mac의 RAM 사용량이 한도를 넘어 기기를 시작할 수 없습니다. tapflow가 이미 시작한 기기는 선택할 수 있습니다.

기기를 찾으려면 <strong>Search device…</strong>에 입력하세요. Admin이 기기에 지정한 이름이나 원래 이름으로 검색할 수 있습니다. OS 버전 필터로 목록을 좁힐 수 있으며 기본값은 **Any version**입니다. **Any version**을 선택하면 OS 버전별로 기기가 묶여 최신 버전부터 표시되고 버전을 알 수 없는 기기는 맨 아래 **Other**에 표시됩니다.

새 세션을 시작할 때마다 빌드를 새로 설치하고 앱 데이터를 지웁니다. 기기에 있는 다른 앱의 데이터는 유지됩니다. 다른 앱을 포함해 기기 전체를 먼저 지우려면 기기를 선택하기 전에 **Full reset**을 켜세요. **Full reset**은 한 세션에 적용되며 기기를 선택하면 자동으로 꺼집니다. Mac이 초기화를 지원할 때만 표시됩니다.

실행 중인 기기에 **Most services off**가 표시된다면 대부분의 백그라운드 서비스를 끈 상태로 자동 실행에서 시작한 기기입니다. 기기를 재시작할 때까지 이 상태가 유지됩니다. 서비스가 필요하면 기기를 선택하고 툴바에서 재시작하세요.

### 앱 시작 {#launch}

기기가 시작되면 빌드가 자동으로 설치됩니다. 기기 오른쪽의 정보 카드에는 **Starting device…**, <strong>Installing app…</strong>과 같은 진행 상황이 표시됩니다. 설치가 끝나면 툴바에 재생 버튼(**Launch app**)이 나타납니다. 버튼을 클릭해 앱을 여세요. [기기 조작](/ko/testing/device-controls#launch-the-app)을 참고하세요.

## 세션 나가기 {#leave-a-session}

<a id="limits"></a>

상단의 경로 탐색에는 `app name › build › Mac › device`가 표시됩니다. 세션을 나가려면 앞쪽 항목을 클릭하세요. 기기 화면을 나가면 기기가 종료되므로 팀원이 바로 사용할 수 있습니다. 기기에 [Flow Capture](/ko/testing/flow-capture)로 기록한 단계도 삭제되므로 나가기 전에 플로우를 내보내세요.

브라우저 탭을 닫거나 연결이 끊어져도 기기가 바로 종료되지는 않습니다. 다음 절을 참고하세요.

## 세션으로 돌아가기 {#return-to-a-session}

기기를 선택하면 주소 표시줄의 URL이 세션을 가리킵니다. 세션이 유지되는 동안 URL을 새로고침하거나 다시 열면 기기를 다시 선택하지 않고 같은 기기로 돌아갈 수 있습니다. 같은 빌드가 기기에 남아 있다면 다시 설치하지 않으므로 로그인 같은 앱 상태도 유지됩니다. 연결이 잠시 끊겼다가 복구되어도 마찬가지입니다.

연결이 끊어지거나 탭을 닫으면 기기가 5분 동안 기다린 뒤 종료됩니다. 운영자는 대기 시간을 변경할 수 있습니다. 기기가 기다리는 동안에는 두 가지 방법으로 돌아갈 수 있습니다.

- 같은 URL을 엽니다.
- App Center 또는 기기 목록 위에 표시되는 **Your session on … was interrupted** 알림에서 **Resume**을 클릭합니다. 같은 계정으로 로그인했다면 다른 브라우저에서도 돌아갈 수 있습니다. 기기를 바로 종료하려면 **End**를 클릭하세요.

URL로 돌아가면 대시보드가 상황에 따라 다음 내용을 표시합니다.

| 상황 | 표시 내용 |
|---|---|
| 연결이 끊어진 동안 새로고침했습니다. | **Returning to your session on …** 알림이 표시됩니다. 약 45초 안에 이전 연결이 정리되면 세션이 이어집니다. 기다리는 동안 다른 기기를 선택할 수 있습니다. |
| 다른 탭에서 세션이 아직 열려 있습니다. | 같은 알림이 표시됩니다. 다른 탭을 닫으면 이 탭에서 세션이 이어집니다. 약 45초가 지나도 다른 탭이 열려 있으면 알려 줍니다. |
| 기기가 종료되었거나 더 이상 기다리지 않아 이전 세션이 끝났습니다. | **Start … again?** 대화상자가 표시됩니다. 다시 시작하면 빌드를 처음부터 설치합니다. |
| 팀원이 기기를 사용하기 시작했습니다. | 누가 사용 중인지 알리는 알림과 기기 목록이 표시됩니다. |
| 기기가 기다리는 동안 AI 에이전트가 기기를 사용 중입니다. | AI 에이전트가 사용 중이라는 알림이 표시됩니다. 사용이 끝나면 세션을 이어갈 수 있지만 Flow Capture 단계는 삭제됩니다. |
| 기기를 실행하는 Mac이 연결되어 있지 않습니다. | <strong>Waiting for the Mac running your device to come back.</strong>이 표시됩니다. 약 45초 안에 Mac이 돌아오지 않으면 기기를 더 이상 사용할 수 없다는 알림이 표시됩니다. |

Simulator.app을 종료하는 등 tapflow 밖에서 기기를 종료했다면 돌아왔을 때 tapflow가 기기를 다시 시작하고 빌드를 다시 설치합니다. tapflow 밖에서 이미 기기를 다시 시작했다면 tapflow가 다시 시작된 것을 알 수 없어 빌드를 다시 설치하지 않습니다. 기기에서 직접 삭제한 앱도 돌아왔을 때 다시 설치하지 않습니다. 기기를 밖에서 다시 시작했거나 앱을 직접 삭제한 경우 빌드를 새로 설치하려면 툴바에서 기기를 재시작하세요. 재시작하면 [Flow Capture](/ko/testing/flow-capture) 단계가 삭제되므로 먼저 플로우를 내보내세요.

## 기기 목록 정리 {#organize-devices}

운영자가 기기를 추가하거나 삭제하면 기기 목록이 자동으로 갱신됩니다. 누군가 사용 중인 기기를 삭제하면 세션이 끝날 때 목록에서 사라집니다. 변경은 1분 안팎이면 반영됩니다. 목록이 바뀌지 않으면 운영자에게 문의하세요.

- **Favourites**: 기기 카드의 별표를 클릭하면 기기가 목록 상단의 **Favourites** 그룹으로 이동합니다. 즐겨찾기는 개인별로 관리됩니다.
- **Rename**(Admin): 카드의 **⋯** 메뉴에서 **Rename**을 선택하세요. 모든 사람의 목록에 새 이름이 표시되고 그 아래에 원래 이름이 작은 글씨로 표시됩니다. 원래 이름으로 돌아가려면 이름을 비운 채 저장하세요.
- **Hide**(Admin): **⋯** 메뉴에서 **Hide**를 선택하면 모든 사람의 목록에서 기기가 사라집니다. 다시 표시하려면 **Show hidden**을 켜고 **⋯** 메뉴에서 **Show**를 선택하세요.

이름을 바꾸거나 숨겨도 대시보드 목록만 변경됩니다. Mac의 시뮬레이터와 에뮬레이터는 그대로 유지되며 AI 에이전트와 플로우 실행에서는 숨긴 기기를 원래 이름으로 계속 사용합니다.

## 세션에서 할 수 있는 일 {#features}

| 기능 | 할 수 있는 일 |
|---|---|
| [터치와 제스처](/ko/testing/device-controls#touch-and-gestures) | 클릭으로 탭하고 드래그로 스와이프합니다. Option(Alt)을 누른 채 드래그하면 핀치할 수 있습니다. |
| [텍스트 입력](/ko/testing/device-controls#typing) | 기기 화면을 한 번 클릭한 뒤 입력합니다. |
| [앱 시작](/ko/testing/device-controls#launch-the-app) | **Launch app**으로 설치된 빌드를 실행합니다. |
| [기기 버튼](/ko/testing/device-controls#device-buttons) | iOS는 툴바의 **Home**이나 기기 프레임의 측면 버튼을, Android는 **Home**, **Back**, **Recent Apps**, **Volume Up**, **Volume Down**, **Power**를 누릅니다. |
| [소프트웨어 키보드](/ko/testing/device-controls#software-keyboard) | iOS 화면 키보드를 표시하거나 숨깁니다. |
| [회전](/ko/testing/device-controls#rotate) | 기기를 시계 방향으로 90도 회전합니다. 실제 Android 기기나 tapflow가 gRPC 없이 다루는 에뮬레이터는 세로와 가로 방향 사이에서만 전환됩니다. |
| [접기와 펼치기](/ko/testing/device-controls#fold) | 자세가 두 가지인 폴더블 Android 에뮬레이터나 iPhone Duo(Xcode 27.1 이상, Apple silicon Mac)를 접거나 펼칩니다. |
| [기기 재시작](/ko/testing/device-controls#restart) | 기기를 재시작합니다. 테스트 중인 빌드는 다시 설치되며 다른 앱의 데이터는 유지됩니다. |
| [클립보드](/ko/testing/device-controls#clipboard) | 기기와 컴퓨터 사이에서 텍스트를 복사하고 붙여넣습니다. Android는 gRPC로 연결된 에뮬레이터에서만 됩니다. 컴퓨터로 복사하려면 HTTPS나 `localhost` 같은 루프백 주소가 필요합니다. |
| [딥 링크](/ko/testing/deep-links) | URL로 앱의 특정 화면을 엽니다. |
| [네트워크 제어](/ko/testing/network-control) | 기기를 오프라인으로 전환하고 다시 연결합니다. iOS는 운영자가 네트워크 확장을 한 번 설치해야 합니다. |
| [오디오](/ko/testing/audio) | 브라우저에서 기기 소리를 듣습니다. Android는 gRPC로 연결된 에뮬레이터에서만 됩니다. |
| [스크린샷](/ko/testing/screenshots-and-recordings#screenshots) | 기기 화면을 PNG로 다운로드합니다. |
| [녹화](/ko/testing/screenshots-and-recordings#recordings) | 기기 화면을 동영상으로 녹화하고 팀과 공유합니다. |
| [댓글](/ko/testing/comments) | 빌드에 메모와 이미지를 남깁니다. |
| [Flow Capture](/ko/testing/flow-capture) | 세션에서 탭하고 스와이프하고 입력한 내용을 플로우 YAML로 저장합니다. |
| [키보드 단축키](#keyboard-shortcuts) | 자주 쓰는 동작을 키 조합 하나로 실행합니다. |

버튼은 기기 왼쪽의 툴바에 용도별로 묶여 있습니다. Mac에서 지원하지 않는 기능의 버튼은 표시되지 않습니다.

## 정보 카드 {#info-card}

기기 오른쪽의 정보 카드에서 세션 상태를 확인할 수 있습니다.

- **Focus**: 키 입력이 기기로 전달되는 동안 **On**으로 바뀌고 녹색으로 표시됩니다.
- **fps**: 수신 중인 초당 프레임 수이며 **Active**나 **Idle**과 함께 표시됩니다. 화면이 정지해 있을 때는 숫자가 낮아도 정상입니다.
- **Steps**: [Flow Capture](/ko/testing/flow-capture) 설정에서 단계를 기록하면 **On**, 기록하지 않으면 **Off**가 표시됩니다. **Settings → Default**의 **Flow Capture** 카드에서 설정을 변경할 수 있습니다.
- **Smooth** / **Standard**: 현재 브라우저에 적용되는 스트림 프로필입니다. **Standard**를 클릭하면 Smooth로 전환하는 데 필요한 사항을 안내하는 대화상자가 열립니다. 프로필은 [스트림 품질](/ko/operate/streaming-quality)을 참고하세요.

화면 오른쪽 패널의 탭에는 [댓글](/ko/testing/comments)(**Comments**)과 [녹화](/ko/testing/screenshots-and-recordings#recordings)(**Recordings**)가 있습니다.

## 키보드 단축키 {#keyboard-shortcuts}

자주 쓰는 동작에는 단축키가 있습니다. <kbd>⌘</kbd> <kbd>K</kbd>로 [딥 링크](/ko/testing/deep-links) 입력란을 열고 <kbd>⌘</kbd> <kbd>S</kbd>로 [스크린샷](/ko/testing/screenshots-and-recordings#screenshots)을 찍으며 <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>Y</kbd>로 [녹화](/ko/testing/screenshots-and-recordings#recordings)를 시작하거나 중지합니다. 대시보드의 텍스트 필드에 커서가 있거나 **Capture flow** 대화상자가 열려 있으면 단축키가 작동하지 않습니다. 전체 단축키는 [키보드 단축키](/ko/reference/keyboard-shortcuts#qa-session)를 참고하세요.

기타 키 입력은 기기 화면을 클릭한 뒤 기기로 전달됩니다.

## 문제 해결 {#troubleshooting}

세션이 끝나 돌아갈 수 없으면 대시보드에 이유를 알리는 알림이 표시되고 Mac 목록으로 돌아갑니다. 탭을 닫았거나 연결이 잠시 끊어진 경우에는 [세션으로 돌아가기](#return-to-a-session)를 참고하세요.

| 알림 | 원인과 해결 방법 |
|---|---|
| <strong>`The agent disconnected — this session ended.`</strong> | Mac의 연결이 끊어졌습니다. 새 세션을 시작하려면 Mac을 다시 선택하세요. |
| **This device is already open in another browser session.** | 팀원이나 자신의 다른 브라우저 세션에서 기기를 사용 중입니다. 자신의 이전 탭이라면 [세션으로 돌아가기](#return-to-a-session)를 참고하세요. |
| **That Mac is too busy to start a session.** | Mac의 CPU 또는 RAM 사용량이 한도를 넘었습니다. 다른 Mac을 선택하거나 잠시 기다리세요. |

스트림이 멈추거나 지연되면 [스트림과 세션 문제 해결](/ko/troubleshooting/streaming)을 참고하세요.

## 관련 문서 {#related}

- [App Center](/ko/testing/app-center): 빌드를 선택하고 리뷰 상태를 변경하는 방법을 안내합니다.
- [기기 조작](/ko/testing/device-controls): 터치, 버튼, 회전, 클립보드 등 기기 조작 방법을 안내합니다.
- [스트림 품질](/ko/operate/streaming-quality): 스트림 프로필과 그 차이를 안내합니다.
