---
title: 소개
description: tapflow는 Appetize와 BrowserStack App Live를 대체할 수 있는 오픈소스 자체 호스팅 도구입니다. 운영자가 Mac 한 대를 설정하면 팀원은 클라우드 테스트 서비스에 빌드를 올리지 않고 브라우저에서 iOS 시뮬레이터와 Android 에뮬레이터로 앱을 테스트할 수 있습니다. tapflow를 사용하는 세 가지 방법과 릴레이, 에이전트, 대시보드, 빌드, MCP 서버, 플로우, 세션도 설명합니다.
---

# 소개

tapflow는 팀원 누구나 브라우저에서 iOS와 Android 앱을 테스트할 수 있는 오픈소스 도구입니다. 팀에서 이미 사용하는 Mac에서 시뮬레이터와 에뮬레이터를 실행하므로 앱 빌드를 클라우드 테스트 서비스에 올리지 않습니다.

<a id="testing-paths"></a>

tapflow로 테스트하는 방법은 세 가지이며 어느 방법부터 시작해도 됩니다.

- [수동 QA](/ko/testing): 팀원이 브라우저에서 기기를 직접 조작합니다.
- [AI 에이전트 QA](/ko/ai-agents): AI 에이전트가 MCP로 기기를 조작합니다.
- [자동화 QA](/ko/automation): 저장한 테스트 플로우를 AI 모델 없이 자동으로 실행합니다.

<VideoPlayer src="/media/tapflow-demo.mp4" poster="/demo-thumbnail.png" />

## tapflow를 사용하는 이유 {#왜-tapflow인가요}
| 다른 방법 | 그 방법의 문제점 |
|----------|---------|
| Appetize / BrowserStack | 유료 클라우드 서비스이며 앱 빌드를 서비스에 올려야 합니다 |
| 실제 기기 | 구매 비용과 분실 위험, 관리 부담이 있습니다 |
| 로컬에서 시뮬레이터와 에뮬레이터 실행 | 팀원마다 플랫폼별 개발 환경이 필요합니다. iOS에는 Mac의 Xcode가, Android에는 Android SDK가 필요합니다 |

## 운영자와 팀원 {#who-does-what}

tapflow를 설치하고 기기를 실행하는 Mac을 준비하는 일은 한 사람만 하면 됩니다. 다른 팀원은 모두 브라우저로 접속합니다.

팀에서 Tailscale로 접속한다면 팀원도 각자 컴퓨터에 Tailscale을 설치해야 합니다.

| 구분 | 하는 일 | 시작하기 |
|---|---|---|
| 운영자 | tapflow를 설치하고 설정합니다. 기기를 실행하는 Mac을 준비하고 첫 Admin 계정을 만듭니다. 이후 Admin이 팀원을 초대합니다. | [빠른 시작](/ko/get-started/quick-start) |
| 팀원(PO, PM, 디자이너, 백엔드 엔지니어, QA) | 초대를 수락해 계정을 만들고 브라우저에서 앱 빌드를 테스트합니다. | [팀원 시작 가이드](/ko/get-started/teammates) |

::: aside
QA, Developer, Admin 역할의 팀원도 빌드를 올릴 수 있습니다. CI에서 올릴 수도 있습니다.
:::

## 핵심 개념 {#핵심-개념}
- **릴레이**는 브라우저의 대시보드와 tapflow 에이전트를 잇는 중앙 서버입니다. 대시보드를 제공하고 계정과 업로드한 빌드를 관리하며 기기 화면을 브라우저로 스트리밍하고 브라우저의 입력을 기기에 전달합니다.

  팀마다 Mac, Linux 서버 또는 Docker에서 릴레이 하나를 운영합니다. 조작과 화면이 느려지지 않도록 기기를 실행하는 Mac과 같은 로컬 네트워크(LAN)에 두세요.
- **에이전트**는 iOS 시뮬레이터와 Android 에뮬레이터를 실행하고 그 화면을 릴레이로 스트리밍하는 tapflow 프로세스입니다.

  보통 Mac에서 실행합니다. Android만 쓴다면 Windows나 Linux에서도 실행할 수 있으며 둘 다 커뮤니티에서 지원합니다([시스템 요구사항 → Windows](/ko/operate/requirements#windows), [시스템 요구사항 → Linux](/ko/operate/requirements#linux) 참고).
  ::: aside
  이 문서에서 "에이전트"는 항상 tapflow 에이전트를 뜻합니다. Claude Code 같은 AI 도구는 구분해서 "AI 에이전트"라고 부릅니다.
  :::
- **대시보드**는 팀이 브라우저에서 빌드를 관리하고 앱을 테스트하는 웹 화면입니다.

  릴레이가 대시보드를 직접 제공하므로 따로 배포할 것이 없습니다.
- **빌드**는 시뮬레이터나 에뮬레이터에서 테스트하려고 tapflow에 올리는 앱 패키지입니다.

  iOS는 시뮬레이터용 `.app.zip`, `.tar.gz`, `.tgz`, Android는 `.apk`를 지원합니다. 실제 기기용 `.ipa`는 지원하지 않습니다. 올린 빌드는 대시보드의 빌드 보관함인 **App Center**에 나타납니다.
  ::: aside
  tapflow의 App Center는 Microsoft App Center와 관련이 없습니다.
  :::
- **MCP 서버**는 AI 에이전트를 MCP로 tapflow의 기기에 연결하는 프로그램(`@tapflowio/mcp-server`)입니다.

  AI 에이전트는 이 서버로 테스트 중에 기기를 조작할 수 있습니다. [AI 에이전트 QA](/ko/ai-agents)를 참고하세요.
- **플로우**는 YAML로 쓴 재사용할 수 있는 테스트 시나리오입니다. 버튼 탭, 텍스트 입력, 화면 요소 확인처럼 수행할 단계를 나열합니다.

  플로우는 수동 QA에서 저장하거나 AI 에이전트가 저장할 수 있고 직접 작성할 수도 있습니다. 어떻게 만들었든 AI 모델 없이 재생합니다. [자동화 QA](/ko/automation)를 참고하세요.
- **세션**은 한 사람이나 AI 에이전트 또는 플로우 실행이 기기를 조작하는 기간입니다.

  한 세션이 기기를 점유하는 동안에는 다른 누구도 그 기기를 조작하기 시작할 수 없습니다. 수동 QA에서 기기를 조작하는 브라우저 화면을 QA 세션이라고 부릅니다.

## 동작 원리 {#동작-원리}
가장 간단한 구성은 Mac 한 대를 사용하는 것입니다. `tapflow start`로 Mac에서 릴레이와 에이전트를 함께 실행하고 팀원은 브라우저에서 Mac의 주소를 엽니다.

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

팀원은 브라우저에서 대시보드를 열고 App Center에서 빌드를 골라 QA 세션을 시작합니다. 클릭과 키 입력은 릴레이를 거쳐 기기에 전달되고 기기 화면은 브라우저로 스트리밍됩니다.

팀이 커지면 같은 LAN의 별도 호스트에서 릴레이를 실행하고 기기를 실행할 Mac을 더 연결할 수 있습니다. tapflow는 클라우드 서비스에서 릴레이를 실행하는 구성을 지원하지 않습니다. 각 에이전트가 릴레이에 먼저 연결하므로 기기를 실행하는 Mac에는 인바운드 방화벽 규칙이 필요하지 않습니다.

```mermaid
flowchart TD
    B["브라우저 (팀)"]
    R["릴레이 호스트<br/>Mac, Linux 또는 Docker<br/>같은 LAN"]
    A1["기기를 실행하는 Mac 1<br/>iOS · Android"]
    A2["기기를 실행하는 Mac 2<br/>iOS · Android"]
    More["기기를 실행하는 Mac N<br/>iOS · Android"]

    B <-->|HTTP · WebSocket| R
    A1 -->|연결 시작| R
    A2 -->|연결 시작| R
    More -.->|연결 시작| R
```

::: info 브라우저 지원
화면은 H.264 동영상 스트림으로 전달됩니다. 브라우저가 H.264를 디코딩하지 못하면(보통 WebGL2를 쓸 수 없을 때) iOS 시뮬레이터는 JPEG 스트림으로 바꿔 표시하고 Android 에뮬레이터는 표시할 수 없습니다. [시스템 요구사항](/ko/operate/requirements#dashboard)을 참고하세요.
:::

## 다음 단계 {#next-steps}

- [빠른 시작](/ko/get-started/quick-start): 운영자로서 Mac에 tapflow를 설치하고 빌드 화면을 처음 탭하기까지의 과정을 안내합니다.
- [팀원 시작 가이드](/ko/get-started/teammates): 팀원에게 tapflow 주소나 초대 링크를 받았다면 이 가이드부터 보세요.
- [AI에게 tapflow 물어보기](/ko/get-started/ask-ai): 설치하지 않았어도 평소 쓰는 AI 도구에 tapflow에 대해 물어보는 방법을 안내합니다.
