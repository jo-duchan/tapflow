---
title: 기기 조작
description: "QA 세션에서 마우스와 키보드로 기기 조작하기: 터치와 제스처, 입력, 앱 실행, 기기 버튼, 소프트웨어 키보드, 회전, 접기, 재시작, 클립보드."
---

# 기기 조작

[QA 세션](/ko/testing/qa-session)에서는 마우스와 키보드로 기기를 조작합니다. 기기 왼쪽의 툴바에 버튼이 있으며 버튼 위에 마우스를 올리면 이름과 단축키가 표시됩니다. 단축키가 없는 버튼에는 이름만 표시됩니다.

## 터치와 제스처 {#touch-and-gestures}

- **Tap**: 기기 화면을 클릭합니다.
- **Swipe**: 클릭한 채 드래그합니다.
- **Pinch**: Option(Alt)을 누른 채 드래그합니다. 키를 누르면 두 손가락의 위치가 표시되고 드래그하면 두 손가락이 벌어지거나 오므려집니다. 키나 마우스 버튼을 놓으면 핀치가 끝납니다.

## 입력 {#typing}

키 입력을 기기에 보내려면 기기 화면을 한 번 클릭합니다. 그러면 정보 카드의 **Focus**가 **On**으로 바뀌고 녹색으로 표시됩니다. 키 입력을 더 이상 보내지 않으려면 툴바를 포함해 기기 바깥의 아무 곳이나 클릭합니다.

## 앱 실행 {#launch-the-app}

기기가 켜지면 빌드가 자동으로 설치됩니다. 설치가 끝나면 툴바 맨 위에 ▶ 아이콘이 있는 **Launch app** 버튼이 나타납니다. 버튼을 눌러 앱을 열고 앱이 닫힌 뒤 다시 열려면 버튼을 한 번 더 누릅니다.

## 기기 버튼 {#device-buttons}

| 플랫폼 | 버튼 |
|---|---|
| iOS | 툴바의 **Home** (<kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>U</kbd>), 기기 프레임에 표시된 측면 버튼 |
| Android | 툴바의 **Home**, **Back**, **Recent Apps**, **Volume Up**, **Volume Down**, **Power** |

iOS에서는 기기 프레임에 표시된 측면 버튼을 클릭해 전원이나 음량 버튼 등을 누릅니다. 마우스 버튼을 누르고 있으면 측면 버튼도 계속 눌린 상태를 유지합니다.

## 소프트웨어 키보드 {#software-keyboard}

<Badge type="info" text="iOS 전용" />

툴바의 키보드 버튼(**Software keyboard**, <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>K</kbd>)으로 iOS 시뮬레이터의 화면 키보드를 표시하거나 숨길 수 있습니다. 키보드에 가려지는 레이아웃을 확인할 때 사용합니다. iOS는 하드웨어 키를 누를 때마다 화면 키보드를 숨기므로 키를 입력하거나 **Home**을 누르면 키보드가 닫힐 수 있습니다. 기기가 8초 안에 응답하지 않으면 <strong>The device did not answer. The software keyboard is where it was, as far as tapflow can tell.</strong>이 표시됩니다.

## 회전 {#rotate}

<strong>Rotate</strong>(<kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>O</kbd>)를 누르면 기기가 회전합니다. 단축키를 누르고 있어도 한 번만 회전합니다. 회전 방식은 플랫폼에 따라 다르며 Android에서는 기기 종류에 따라서도 다릅니다.

### iOS에서 회전 {#rotate-ios}

<Badge type="info" text="iOS 전용" />

<a id="rotate-iphone-duo"></a>

iPhone Duo를 포함한 iOS 시뮬레이터는 **Rotate**를 누를 때마다 시계 방향으로 90도 회전합니다. 네 번 누르면 원래 방향으로 돌아오므로 왼쪽과 오른쪽 가로 방향을 모두 확인할 수 있습니다. 프레임이 먼저 회전하고 화면이 뒤따릅니다. 휴대전화와 마찬가지로 새 방향을 지원하는 앱은 화면을 그 방향에 맞춰 회전하고 지원하지 않는 앱은 옆으로 누운 상태를 유지합니다.

방향은 기기에 유지되며 기기를 보는 모든 사람에게 같은 방향으로 표시됩니다. tapflow는 세션이 시작되거나 끝날 때 방향을 바꾸지 않으므로 페이지를 새로고침하거나 팀원이 기기를 넘겨받아도 기기는 마지막으로 둔 방향 그대로입니다. 단, [Flow Capture](/ko/testing/flow-capture)나 `tapflow flow run`으로 플로우를 재생하기 전에 기기를 초기화할 때는 먼저 기기를 세로로 세웁니다.

누군가 Xcode의 DeviceHub나 Simulator.app에서 시뮬레이터를 회전하면 tapflow는 세션이 시작될 때나 다음에 **Rotate**를 누를 때 새 방향을 반영하고 그 방향에서 회전합니다. iPhone Duo는 이렇게 바뀐 방향이 약 6초 안에 tapflow에 표시됩니다.

### Android에서 회전 {#rotate-android}

<Badge type="info" text="Android 전용" />

**Rotate**를 몇 번 눌러 보면 Android 기기가 어느 쪽인지 알 수 있습니다. iOS처럼 90도씩 회전하는 기기가 있고 세로와 가로 사이에서만 전환되는 기기가 있습니다. 세로와 가로만 오가는 기기는 실제 Android 기기이거나 gRPC(에뮬레이터 제어 연결) 없이 연결된 에뮬레이터입니다. 기기 종류는 운영자에게 물어보세요.

**gRPC로 연결된 에뮬레이터.** 버튼을 누를 때마다 에뮬레이터가 시계 방향으로 90도 회전하며 프레임이 먼저 돌고 앱은 iOS와 같은 방식으로 반응합니다. tapflow는 세션이 시작되거나 끝날 때 방향을 바꾸지 않습니다. 다만 tapflow가 에뮬레이터를 직접 시작할 때와 플로우를 재생하기 전에 기기를 초기화할 때는 먼저 에뮬레이터를 세로로 세웁니다. 대시보드의 스크린샷과 녹화 영상에는 페이지에 보이는 방향 그대로 담깁니다.

**실제 Android 기기와 gRPC 없이 연결된 에뮬레이터.** 버튼을 누를 때마다 세로와 가로 사이에서 전환됩니다. 세션이 시작되면 기기를 세로로 세우고 가로로 둔 채 세션을 나가면 다시 세로로 돌려 놓습니다.

tapflow는 Android 가상 기기(Android Virtual Device, AVD)를 처음 인식할 때 그 AVD의 회전 잠금을 한 번 끕니다. 그 뒤에 직접 설정한 잠금은 그대로 둡니다.

## 접기와 펼치기 {#fold}

두 가지 자세를 지원하는 폴더블 Android 에뮬레이터와 iPhone Duo 시뮬레이터에는 툴바에 접기 버튼이 있습니다. 버튼을 누를 때마다 **Folded**와 **Unfolded** 사이에서 전환되며 버튼 위에 마우스를 올리면 **Unfold: Folded to Unfolded**처럼 버튼을 눌렀을 때 일어날 동작이 표시됩니다. 기기가 바뀌는 동안에는 버튼에 로딩 표시가 나타납니다. 폴더블 Android 에뮬레이터는 세션이 시작될 때마다 펼쳐진 상태로 시작합니다.

### iPhone Duo 접기 {#fold-iphone-duo}

<Badge type="info" text="iOS 전용" />

iPhone Duo를 접거나 펼치는 데는 4~6초가 걸립니다. 그동안 기기 화면에 **Folding...** 또는 <strong>Unfolding...</strong>이 표시되며 새 화면이 켜지면 서서히 나타납니다. 기기를 펼치면 완전히 열립니다(180도).

Xcode의 DeviceHub에서 접어도 tapflow에 반영됩니다. 보통 4~6초 뒤에 표시되며 기기를 30초 넘게 사용하지 않은 상태였다면 최대 약 10초가 걸립니다.

iPhone Duo 시뮬레이터는 Xcode 27.1 이상에 포함되어 있으며 시뮬레이터 안에서 tapflow의 입력 헬퍼를 실행할 수 있는 Apple silicon Mac이 필요합니다. 조건을 충족하지 않으면 iPhone Duo가 기기 목록에서 빠지거나 선택할 때 오류가 발생합니다.

## 기기 재시작 {#restart}

<strong>Restart the device</strong>를 누르면 확인 창(**Restart this device?**)이 열립니다. 재시작하면 다음과 같이 바뀌므로 [Flow Capture](/ko/testing/flow-capture)로 저장할 플로우가 있으면 먼저 내보내세요.

- 기기에서 열려 있던 모든 항목이 닫히고 화면에 띄워 둔 상태가 사라집니다.
- 기기가 다시 켜지면 테스트 중인 빌드가 다시 설치되며 그 앱의 데이터가 삭제됩니다.
- 다른 앱과 데이터는 유지됩니다.
- Flow Capture가 이 기기에서 기록한 단계가 삭제됩니다.
- [네트워크 제어](/ko/testing/network-control)로 오프라인으로 전환한 기기가 다시 온라인 상태가 됩니다.

**Restart**를 누르면 기기가 종료된 뒤 다시 부팅됩니다.

기기의 데이터를 모두 지우려면 기기를 선택하기 전에 **Full reset**을 켜세요([QA 세션](/ko/testing/qa-session#select-device) 참고).

## 클립보드 {#clipboard}

<strong>Focus</strong>가 **On**으로 표시되는 동안 컴퓨터와 기기 사이에서 클립보드를 사용할 수 있습니다.

- **기기에서 컴퓨터로**: 기기에서 텍스트를 선택하고 <kbd>⌘</kbd> <kbd>C</kbd>(또는 <kbd>Ctrl</kbd> <kbd>C</kbd>)를 눌러 컴퓨터 클립보드에 복사합니다. <kbd>C</kbd> 대신 <kbd>X</kbd>를 누르면 잘라냅니다.
- **컴퓨터에서 기기로**: 기기의 입력 필드에서 <kbd>⌘</kbd> <kbd>V</kbd>(또는 <kbd>Ctrl</kbd> <kbd>V</kbd>)를 눌러 컴퓨터에서 복사한 텍스트를 붙여넣습니다.

Android에서 컴퓨터와 기기 사이의 클립보드 공유는 gRPC로 연결된 에뮬레이터에서만 됩니다. 실제 Android 기기나 gRPC 없이 연결된 에뮬레이터에서는 기기 안에서만 복사하고 붙여넣을 수 있으며 **Clipboard needs the emulator gRPC backend — this device pastes on-device only**가 표시됩니다.

대시보드를 `localhost` 같은 루프백 주소가 아닌 `http://` 주소로 열면 기기에서 복사한 텍스트가 기기에만 남고 <strong>Copied on the device. Serving the dashboard over HTTPS also brings it to your clipboard.</strong>이 표시됩니다. 브라우저는 HTTPS나 `localhost`, `127.0.0.1` 같은 루프백 주소로 연 페이지에서만 컴퓨터 클립보드 쓰기를 허용하기 때문입니다. 운영자에게 HTTPS 설정을 요청하세요.

## 플랫폼 지원 {#platform-support}

| 기능 | iOS | Android |
|---|---|---|
| 탭, 스와이프, 핀치, 입력 | 지원 | 지원 |
| 기기 버튼 | Home, 기기 프레임의 측면 버튼 | Home, Back, Recent Apps, Volume Up, Volume Down, Power |
| 소프트웨어 키보드 버튼 | 지원 | 미지원 |
| 회전 | 시계 방향으로 90도씩 네 방향 | gRPC로 연결된 에뮬레이터: 시계 방향으로 90도씩 회전. 실제 Android 기기와 gRPC 없이 연결된 에뮬레이터: 세로와 가로 전환 |
| 접기와 펼치기 | iPhone Duo(Xcode 27.1 이상, Apple silicon Mac) | 두 가지 자세를 지원하는 폴더블 에뮬레이터 |
| 재시작 | 지원 | 지원 |
| 컴퓨터와 클립보드 공유 | 지원 | gRPC로 연결된 에뮬레이터 |

## 제한 사항 {#limits}

- 단축키에는 <kbd>⌘</kbd>(Command)를 사용합니다. 클립보드 단축키에서만 <kbd>Ctrl</kbd>도 사용할 수 있습니다.
- 커서가 대시보드의 텍스트 필드에 있거나 **Capture flow** 대화상자가 열려 있으면 단축키가 작동하지 않습니다.
- 대시보드에서 텍스트를 선택한 상태로 <kbd>⌘</kbd> <kbd>C</kbd>를 누르면 기기가 아닌 브라우저에서 복사합니다.
- 기기에 붙여넣는 텍스트는 1MB로 제한됩니다. 이보다 크면 **That text is too large to send to the device**가 표시됩니다.

## 문제 해결 {#troubleshooting}

- **키 입력이 기기에 전달되지 않습니다.** 기기 화면을 한 번 클릭하고 **Focus**가 **On**으로 표시되는지 확인하세요.
- **기기에서 복사한 텍스트가 컴퓨터 클립보드에 없습니다.** [클립보드](#clipboard)에서 설명한 대로 대시보드를 `localhost` 같은 루프백 주소가 아닌 `http://` 주소로 열면 복사한 텍스트가 기기에만 남습니다. Android에서는 기기가 gRPC로 연결된 에뮬레이터인지 확인하세요. <strong>The device did not copy anything — is something selected?</strong>이 표시되면 기기에서 텍스트를 선택했는지 확인하세요.
- **The device is taking too long — try again**이 복사하거나 붙여넣은 뒤 표시됩니다. 기기가 5초 안에 응답하지 않았습니다. 다시 시도하세요.
- <strong>The device was not restarted.</strong>이 이유와 함께 표시됩니다. **Restart**를 다시 누르세요.
- <strong>The device has not answered the restart yet.</strong>이 표시됩니다. 기기가 나중에 응답하면 tapflow가 재시작을 마칩니다. 아무 변화가 없으면 **Restart**를 다시 누르세요.
- **기기 목록에 iPhone Duo가 없습니다.** 운영자에게 Mac에 Xcode 27.1 이상이 설치되어 있는지 확인하고 에이전트 로그에서 `not offering` 줄을 찾아보라고 요청하세요. 그 줄에 이유가 나와 있습니다.
- **iPhone Duo를 선택할 때 `cannot be used on this Mac` 오류가 발생합니다.** 이 Mac에서 tapflow의 입력 헬퍼를 사용할 수 없습니다. 시뮬레이터가 입력 헬퍼를 거부했거나 60초 안에 준비되지 않았습니다. 메시지 뒤에 나오는 이유를 운영자에게 전달하세요.
- **스트림이 늦게 따라오거나 입력이 늦게 전달됩니다.** [스트림과 세션](/ko/troubleshooting/streaming#stream-lag)을 참고하세요.

## 관련 문서 {#related}

- [QA 세션](/ko/testing/qa-session): 세션 시작 방법과 기능 목록, 키보드 단축키를 안내합니다.
- [딥 링크](/ko/testing/deep-links): URL로 앱의 특정 화면을 여는 방법을 안내합니다.
- [HTTPS(보안 컨텍스트)](/ko/reference/configuration#https-secure-context): 클립보드에 필요한 HTTPS 설정을 안내합니다.
