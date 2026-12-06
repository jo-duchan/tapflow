---
title: 키보드 단축키
description: "tapflow 대시보드의 모든 키보드 단축키: QA 세션 동작(딥 링크, 스크린샷, 녹화, 회전, 홈, 소프트웨어 키보드, 핀치, 클립보드), 기기에서 입력하기, 사이드바, Mac Resources 차트."
---

# 키보드 단축키

대시보드 단축키를 사용할 수 있는 위치별로 정리합니다. <kbd>⌘</kbd>는 Command, <kbd>⇧</kbd>는 Shift, <kbd>⌥</kbd>는 Option 키입니다. 클립보드와 사이드바에서만 <kbd>⌘</kbd> 대신 <kbd>Ctrl</kbd>을 사용할 수 있습니다.

## QA 세션 {#qa-session}

대시보드의 텍스트 필드에 포커스가 있거나 **Capture flow** 대화상자가 열려 있으면 다음 단축키는 작동하지 않습니다.

| 단축키 | 동작 | 플랫폼 |
|---|---|---|
| <kbd>⌘</kbd> <kbd>K</kbd> | [딥 링크](/ko/testing/deep-links) 입력란을 엽니다. | iOS, Android |
| <kbd>⌘</kbd> <kbd>S</kbd> | [스크린샷](/ko/testing/screenshots-and-recordings#screenshots)을 찍습니다. | iOS, Android |
| <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>Y</kbd> | [녹화](/ko/testing/screenshots-and-recordings#recordings)를 시작하거나 중지합니다. | iOS, Android |
| <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>O</kbd> | 화면을 [회전](/ko/testing/device-controls#rotate)합니다. | iOS, Android |
| <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>U</kbd> | [홈 버튼](/ko/testing/device-controls#device-buttons)을 누릅니다. | iOS |
| <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>K</kbd> | [소프트웨어 키보드](/ko/testing/device-controls#software-keyboard)를 표시하거나 숨깁니다. | iOS |
| <kbd>⌥</kbd> + 드래그 | [핀치](/ko/testing/device-controls#touch-and-gestures)합니다. | iOS, Android |
| <kbd>⌘</kbd>/<kbd>Ctrl</kbd> <kbd>C</kbd>·<kbd>X</kbd>·<kbd>V</kbd> | [클립보드](/ko/testing/device-controls#clipboard): <kbd>C</kbd>와 <kbd>X</kbd>는 기기에서 선택한 텍스트를 컴퓨터로 복사하거나 잘라내고 <kbd>V</kbd>는 컴퓨터의 클립보드를 기기에 붙여 넣습니다. 기기 화면에 포커스가 있을 때만 작동합니다([기기에서 입력하기](#typing-on-the-device)). 기기에서 컴퓨터로 복사하려면 HTTPS나 `localhost`로 접속해야 합니다([클립보드](/ko/testing/device-controls#clipboard)). | iOS, gRPC를 사용하는 Android 에뮬레이터 |

## 기기에서 입력하기 {#typing-on-the-device}

기기 화면을 클릭하면 기기 화면에 포커스가 생깁니다. 포커스가 있는 동안에는 위 단축키가 아닌 모든 키를 기기에 전달하고 <kbd>⇧</kbd>, <kbd>Ctrl</kbd>, <kbd>⌘</kbd>는 조합 키로 전달합니다. 이때 정보 카드의 **Focus** 표시등이 초록색으로 바뀝니다. 기기 밖의 아무 곳이나 클릭하면 포커스가 해제됩니다.

## 대시보드 {#dashboard}

| 단축키 | 동작 |
|---|---|
| <kbd>⌘</kbd>/<kbd>Ctrl</kbd> <kbd>B</kbd> | 사이드바를 표시하거나 숨깁니다. 텍스트 필드에서도 작동합니다. 기기 화면에 포커스가 있으면 이 키 입력이 기기에도 전달됩니다. |

## Mac Resources 차트 {#mac-resources-charts}

[Mac Resources](/ko/operate/scaling#mac-resources) 페이지에서 차트에 포커스가 있을 때 다음 키가 작동합니다. <kbd>Esc</kbd>는 포커스가 없어도 작동합니다.

| 키 | 동작 |
|---|---|
| <kbd>←</kbd> <kbd>→</kbd> (또는 <kbd>↓</kbd> <kbd>↑</kbd>) | 이전 또는 다음 측정값으로 이동합니다. |
| <kbd>Home</kbd> / <kbd>End</kbd> | 가장 오래된 측정값 또는 최신 측정값으로 이동합니다. |
| <kbd>Esc</kbd> | 측정값을 숨깁니다. |

## 관련 문서 {#related}

- [기기 조작](/ko/testing/device-controls): 터치, 제스처, 기기 버튼, 클립보드를 자세히 안내합니다.
- [QA 세션](/ko/testing/qa-session): 세션에서 할 수 있는 일을 안내합니다.
