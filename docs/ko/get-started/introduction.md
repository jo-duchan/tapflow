---
title: 소개
description: tapflow는 Appetize와 BrowserStack App Live를 대체하는 오픈소스 셀프 호스팅 도구입니다. 운영자가 Mac 한 대에 tapflow를 설정하면 팀원은 브라우저에서 iOS 시뮬레이터와 Android 에뮬레이터로 앱을 테스트할 수 있고 빌드를 클라우드 테스트 서비스에 올리지 않습니다. tapflow를 쓰는 세 가지 방법을 소개하고 릴레이, 에이전트, 대시보드, 빌드, MCP 서버, 플로우, 세션의 뜻도 설명합니다.
---

# 소개

tapflow는 팀원 누구나 브라우저에서 iOS와 Android 앱을 테스트할 수 있는 오픈소스 도구입니다. 시뮬레이터와 에뮬레이터는 팀이 이미 가진 Mac에서 돌아가므로 앱 빌드를 클라우드 테스트 서비스에 올리지 않습니다.

<a id="testing-paths"></a>

tapflow로 테스트하는 방법은 세 가지이고 어느 것으로 시작해도 됩니다.

- [수동 QA](/ko/testing): 팀원이 브라우저에서 기기를 조작합니다.
- [AI 에이전트 QA](/ko/ai-agents): AI 에이전트가 MCP로 기기를 조작합니다.
- [자동화 QA](/ko/automation): 저장한 플로우를 AI 모델 없이 재생합니다.

<VideoPlayer src="/media/tapflow-demo.mp4" poster="/demo-thumbnail.png" />

## tapflow를 쓰는 이유 {#왜-tapflow인가요}

| 솔루션 | 문제점 |
|----------|---------|
| Appetize / BrowserStack | 구독료가 들고 앱 빌드를 외부 클라우드에 올려야 합니다. |
| 실제 기기 | 기기 구입 비용이 들고 분실 위험과 관리 부담이 있습니다. |
| Xcode / Android Studio 직접 사용 | 팀원마다 개발 환경이 필요합니다. iOS는 Mac과 Xcode, Android는 Android Studio가 있어야 합니다. |

## 운영자와 팀원 {#who-does-what}

tapflow를 쓰는 사람은 두 종류입니다. 운영자 한 명이 tapflow를 설치하고 나머지 팀원은 아무것도 설치할 필요가 없습니다.

| 사용자 | 하는 일 | 시작하기 |
|---|---|---|
| 운영자 | Mac에 tapflow를 설치하고 실행합니다. 관리자 계정을 만들고 빌드를 올린 뒤 팀원을 초대합니다. | [빠른 시작](/ko/get-started/quick-start) |
| 팀원(PO, PM, 디자이너, 백엔드 엔지니어, QA) | 운영자가 보낸 주소를 열어 로그인하고 브라우저에서 빌드를 테스트합니다. | [팀원 시작 가이드](/ko/get-started/teammates) |

## 핵심 개념

- **릴레이**는 대시보드와 에이전트 사이에 있는 서버입니다. 대시보드를 제공하고 계정과 업로드한 빌드를 저장하며 브라우저와 에이전트 사이에서 기기 화면과 사용자 입력을 전달합니다. 팀에 하나만 실행합니다.
- **에이전트**는 iOS 시뮬레이터와 Android 에뮬레이터를 실행하고 화면을 릴레이에 보내는 tapflow 프로세스입니다. 보통 Mac에서 실행합니다. Android만 사용한다면 Windows에서도 실행할 수 있습니다([시스템 요구사항](/ko/operate/requirements#windows) 참고).
  ::: aside
  "에이전트"는 항상 tapflow 에이전트를 뜻하고, Claude Code처럼 MCP로 기기를 조작하는 AI 도구는 "AI 에이전트"라고 부릅니다.
  :::
- **대시보드**는 브라우저에서 여는 tapflow 화면입니다. 릴레이가 대시보드를 제공하므로 별도로 배포할 필요가 없습니다.
- **빌드**는 테스트할 앱 파일이며 시뮬레이터나 에뮬레이터용으로 빌드한 것이어야 합니다. iOS는 `.app.zip` 또는 `.tar.gz`/`.tgz`, Android는 `.apk` 파일을 씁니다. 실제 기기용 `.ipa`는 쓸 수 없습니다. 빌드는 대시보드의 빌드 목록인 **App Center**에 올립니다.
  ::: aside
  tapflow의 App Center는 Microsoft App Center와 무관합니다.
  :::
- **MCP 서버**(`@tapflowio/mcp-server`)는 AI 에이전트가 tapflow의 기기를 조작할 때 쓰는 프로그램입니다. [AI 에이전트 QA](/ko/ai-agents)를 참고하세요.
- **플로우**는 탭, 입력, 화면에 있어야 할 요소 같은 단계를 순서대로 적은 YAML 파일입니다. AI 모델 없이 재생됩니다. 수동 QA나 AI 에이전트가 저장할 수도 있고 직접 작성할 수도 있습니다. [자동화 QA](/ko/automation)를 참고하세요.
- **세션**은 사람이나 AI 에이전트, 플로우 실행 하나가 기기 한 대를 쓰는 단위입니다. 세션이 잡고 있는 기기는 다른 사람이 고를 수 없습니다. 수동 QA에서 브라우저로 기기를 조작하는 화면은 QA 세션이라고 부릅니다.

## 작동 방식 {#동작-원리}

가장 단순한 구성은 Mac 한 대입니다. `tapflow start`를 실행하면 그 Mac에서 릴레이와 에이전트가 함께 실행됩니다. 팀원은 브라우저에서 그 Mac의 주소를 엽니다.

```mermaid
flowchart LR
    B["브라우저 (팀)"]
    subgraph M["Mac 한 대 (tapflow start)"]
        R["릴레이"]
        A["에이전트<br/>iOS 시뮬레이터<br/>Android 에뮬레이터"]
    end

    B <-->|HTTP · WebSocket| R
    R <--> A
```

팀이 커지면 릴레이를 별도 호스트에서 실행하고 에이전트를 실행하는 Mac을 더 연결합니다.

```mermaid
flowchart TD
    B["브라우저 (팀)"]
    R["릴레이 호스트<br/>Mac 또는 Linux, 같은 LAN"]
    A1["에이전트 Mac 1<br/>iOS · Android"]
    A2["에이전트 Mac 2<br/>iOS · Android"]
    More["에이전트 Mac N<br/>iOS · Android"]

    B <-->|WebSocket| R
    R <-->|WebSocket outbound| A1
    R <-->|WebSocket outbound| A2
    R -.->|WebSocket outbound| More
```

1. 에이전트가 릴레이에 아웃바운드 연결을 하므로 에이전트 Mac에는 인바운드 방화벽 규칙이 필요하지 않습니다.
2. 팀원은 브라우저에서 대시보드를 열고 App Center에서 빌드를 골라 QA 세션을 시작합니다.
3. 클릭과 키 입력이 실시간으로 기기에 전달되고 기기 화면은 브라우저로 스트리밍됩니다.

::: info 플랫폼별 스트리밍 형식
- **iOS** 시뮬레이터: 최대 30fps H.264 스트림(오래된 브라우저에서는 JPEG)
- **Android** 에뮬레이터: 기본 30fps H.264 스트림

화질과 지연 시간은 두 플랫폼에서 다를 수 있습니다. 해상도는 세션을 시작한 사람이 릴레이에 접속하는 방식에 따라 정해지고 디코더는 브라우저마다 따로 고릅니다. [스트림 품질](/ko/operate/streaming-quality)을 참고하세요.
:::

## 다음 단계 {#next-steps}

- [빠른 시작](/ko/get-started/quick-start): 운영자가 Mac에 tapflow를 설치하고 빌드 화면을 처음 누르기까지의 과정을 따라갑니다.
- [팀원 시작 가이드](/ko/get-started/teammates): 팀원에게 tapflow 주소나 초대 링크를 받았다면 여기서 시작하세요.
