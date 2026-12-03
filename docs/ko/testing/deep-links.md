---
title: 딥 링크
description: "툴바 버튼이나 ⌘K로 QA 세션 기기에서 URL을 사용해 앱의 특정 화면을 엽니다."
---

# 딥 링크

딥 링크는 `myapp://settings`처럼 앱의 특정 화면을 여는 URL입니다. QA 세션에 딥 링크를 입력하면 첫 화면부터 차례로 탭하지 않고 확인하려는 화면으로 바로 이동할 수 있습니다.

<!-- Video slot: once the clip is in docs/public/media/, replace this comment with <VideoPlayer src="/media/FILE.mp4" poster="/media/FILE.png" />. -->

## 사용 방법 {#how-to-use}

시작하기 전에 URL을 처리할 앱이 기기에 설치되어 있고 그 URL을 처리하도록 설정되어 있어야 합니다. `myapp://` 같은 커스텀 스킴은 앱이 등록해 두어야 합니다. iOS에서 `https` 링크는 유니버설 링크로 설정되어 있어야 앱이 열립니다. Android에서는 그 링크의 인텐트 필터가 있는 앱이면 받을 수 있습니다. Android가 검증한 App Link는 어느 앱으로 열지 묻지 않고 바로 열립니다. tapflow는 설치와 설정 어느 쪽도 확인하지 않습니다. 설치가 끝났는지 확인하려면 먼저 [앱을 한 번 실행](/ko/testing/device-controls#launch-the-app)하세요.

1. 툴바의 링크 아이콘(<strong>Deeplink</strong>)을 누르거나 <kbd>⌘</kbd> <kbd>K</kbd>를 누릅니다.
2. 입력란(<strong>Deeplink URL</strong>)에 URL을 입력합니다. 입력란은 열 때마다 비어 있습니다.
3. <kbd>Enter</kbd> 또는 **Open**을 누릅니다.

<strong>Deeplink opened</strong>는 기기가 URL을 받아들이면 표시됩니다. 어떤 화면이 열렸는지는 tapflow가 확인하지 않으므로 기기 화면에서 직접 확인하세요. 어떤 화면을 열지는 URL을 처리하는 앱이 정합니다. Android에서는 URL을 처리하는 앱이 없어도 이 알림이 나타날 수 있습니다. 기기가 URL을 열지 못하면 알림에 기기가 반환한 오류 메시지가 표시됩니다.

## 플랫폼 지원 {#platform-support}

| | iOS | Android |
|---|---|---|
| 지원 | 지원 | 지원 |

두 플랫폼 모두 휴대전화에서 링크를 탭할 때처럼 기기가 URL을 처리할 앱을 고릅니다.

## 제한 사항 {#limits}

- 커서가 대시보드의 텍스트 필드에 있거나 **Capture flow** 대화상자가 열려 있으면 <kbd>⌘</kbd> <kbd>K</kbd>가 작동하지 않습니다.

## 문제 해결 {#troubleshooting}

- **Deeplink opened가 표시됐지만 원하는 화면이 열리지 않습니다.** 어떤 화면을 열지는 앱이 정하므로 앱 개발자에게 이 URL을 처리하는지 문의하세요. Android에서는 URL을 처리하는 앱이 없어도 **Deeplink opened**가 나타나므로 앱이 설치되어 있고 그 URL을 처리하도록 설정되어 있는지도 확인하세요.
- **`no booted device` 또는 `No booted device` 오류가 표시됩니다.** 기기가 아직 부팅 중이라면 정보 카드의 진행 메시지가 사라진 뒤 다시 시도하세요. 세션 연결이 끊어졌다면 [세션으로 돌아가기](/ko/testing/qa-session#return-to-a-session)를 참고하세요.
- **세션 연결이 계속 끊어집니다.** [스트림과 세션](/ko/troubleshooting/streaming)을 참고하세요.

## 관련 문서 {#related}

- [QA 세션](/ko/testing/qa-session): 세션에서 사용할 수 있는 기능과 키보드 단축키를 안내합니다.
- [기기 조작](/ko/testing/device-controls): 앱 실행 방법과 기기 버튼을 안내합니다.
