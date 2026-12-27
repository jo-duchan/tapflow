---
title: AI 에이전트 Flow Capture
description: AI 에이전트가 기기에서 진행한 테스트를 재사용 가능한 플로우로 저장할 수 있습니다. tapflow는 기기를 초기화하고 AI 모델 없이 플로우를 재생하며 재생이 통과해야만 플로우를 반환합니다.
---

# AI 에이전트 Flow Capture

AI 에이전트 Flow Capture로 Claude Code 같은 AI 에이전트가 기기에서 진행한 테스트를 재사용 가능한 플로우로 저장할 수 있습니다. 플로우는 tapflow의 YAML 형식으로 작성한 UI 테스트입니다([플로우 레퍼런스](/ko/automation/flows)). `tapflow flow run`을 사용해 CI에서 회귀 테스트로 실행할 수 있습니다([CI에서 플로우 실행](/ko/automation/ci)).

tapflow는 플로우를 반환하기 전에 검증합니다. `tapflow flow run`과 같은 방식으로 기기를 초기화하고 AI 모델 없이 플로우를 재생해 재생에 성공한 플로우만 반환합니다.

## 재생 시 확인하는 항목 {#what-the-replay-checks}

<a id="how-steps-are-named"></a>

다음 두 가지를 모두 충족해야 재생에 성공합니다.

- **요소 기반 단계가 대상 요소를 찾는지.** AI 에이전트가 탭한 요소를 셀렉터로 다시 찾을 수 있으면 tapflow는 그 탭을 요소 기반 단계로 저장합니다. 재생할 때는 그 요소가 나타날 때까지 기본으로 최대 10초 기다립니다(`tapflow flow run`의 `--timeout`).
- **기대 요소가 모두 화면에 있는지.** 기대 요소는 AI 에이전트가 단계 뒤에 확인하도록 선택한 요소입니다. 로그인한 뒤 나타나는 "Welcome back" 제목이 그 예입니다. tapflow는 기대 요소를 각각 `assertVisible` 단계로 플로우에 추가합니다.

tapflow는 대시보드의 [Flow Capture](/ko/testing/flow-capture)와 같은 방식으로 자체 확인도 추가합니다. Verify는 초기화한 기기에서 플로우를 두 번 재생합니다([검증](#verify)). 두 재생에서 똑같이 화면을 바꾼 탭과 길게 누르기마다 터치 뒤 화면 확인(`expect`)이 붙습니다. 터치로 나타난 요소나 사라진 요소를 확인합니다. OK 버튼으로 닫힌 알림이 사라진 요소의 예입니다. 이후 실행에서 탭이 화면을 그렇게 바꾸지 않으면 실패합니다([터치 뒤 화면 확인](/ko/automation/flows#expected-effects)).

재생할 때 다음 항목은 확인하지 않습니다.

- **좌표 기반 단계가 실제로 조작한 요소.** 다시 찾을 수 없는 요소를 탭하거나 tapflow가 스크롤로 바꿀 수 없는 스와이프를 하면 화면 좌표로 저장합니다. 재생할 때는 그 좌표에 어떤 요소가 있는지 확인하지 않고 실행합니다.
- **기대 요소나 터치 뒤 화면 확인으로 드러나지 않는 화면 변화.** 플로우에 둘 다 없거나 모든 기대 요소가 각 단계 전부터 화면에 있었다면 단계가 화면을 어떻게 바꿨는지 확인하지 않습니다. 이때 플로우에 경고가 붙습니다([헤더 주석 읽기](#header-comment)).

## 사용 방법 {#how-to-use}

::: warning 검증 시 기기 초기화
tapflow는 재생하기 전에 검증할 기기를 초기화합니다. 보통 테스트를 진행한 기기입니다. iOS에서는 초기화할 때 기기에 있는 모든 앱의 키체인, 개인정보 보호 권한, 클립보드와 시뮬레이션 위치가 지워지므로 다른 앱에서도 로그아웃될 수 있습니다. 다른 앱의 로그인 상태를 유지할 필요가 없는 기기를 AI 에이전트가 사용하도록 하세요.
:::

테스트와 플로우 저장을 한 요청으로 AI 에이전트에게 맡기고 테스트가 성공하면 화면에 무엇이 나타나야 하는지도 적으세요. 예를 들면 다음과 같습니다.

> 로그인을 테스트하고 Welcome back 제목이 나타나는지 확인한 다음 테스트를 플로우로 저장해 줘.

한 요청으로 맡겨야 하는 이유는 MCP 서버가 캡처를 연 뒤의 동작만 기록하기 때문입니다. 성공했을 때 나타날 요소를 적으면 AI 에이전트가 그 요소를 기대 요소로 골라 플로우가 확인하게 할 수 있습니다. AI 에이전트는 다음 순서로 작업한 뒤 플로우를 YAML로 알려 줍니다.

```text
connect_device (capture: true) → 캡처 열기
install_app / launch_app       → 앱 설치 및 실행(캡처 중 한 번 실행해야 함)
query_ui_tree, tap, type_text  → 테스트 진행(탭, 입력, 앱 실행이 단계가 됨)
list_captured_steps            → 번호가 매겨진 단계와 각 단계에서 선택할 수 있는 기대 요소 확인
capture_flow                   → 기기 초기화, 선택한 단계 재생, 통과하면 YAML 받기
```

### 1. 캡처 열기 {#start}

AI 에이전트는 `connect_device`에 `capture: true`를 전달해 캡처를 엽니다. 이후 MCP 서버는 AI 에이전트가 해당 기기에서 하는 동작을 기록합니다.

- MCP 서버마다 캡처는 한 번에 하나만 유지됩니다. AI 에이전트가 새 캡처를 열면 MCP 서버는 기기에 관계없이 이전 캡처를 폐기합니다.
- 플로우는 첫 테스트 단계 전에 앱을 실행하므로 AI 에이전트는 캡처 중에 `launch_app`이나 `buildId`로 빌드를 실행하는 `run_flow`를 사용해 앱을 최소 한 번 실행해야 합니다. 앱을 설치하는 것만으로는 부족합니다.
- Verify와 같은 상태에서 테스트를 시작하려면 AI 에이전트가 `capture: true`에 `reset: true`와 `buildId`를 더할 수 있습니다. 꺼진 기기는 먼저 `boot_device`로 부팅해야 합니다. 이렇게 캡처를 열면 tapflow가 Verify와 같은 방식으로 기기를 초기화하고 그 빌드를 설치한 뒤 캡처를 시작합니다. 앱 실행은 그 뒤에도 AI 에이전트가 `launch_app`으로 해야 합니다. 초기화나 설치에 실패하면 캡처가 열리지 않고 이미 열려 있던 캡처는 그대로 남습니다. iOS에서는 이 초기화가 다른 사람의 앱을 포함해 기기의 모든 앱에서 키체인과 권한 허용을 지웁니다. 그래서 MCP 서버는 AI 에이전트에게 플로우를 요청받았을 때만 `reset`을 쓰도록 안내합니다.

### 2. 테스트 진행 {#walk-the-path}

AI 에이전트는 캡처하지 않을 때와 같은 방식으로 테스트를 진행합니다. MCP 서버는 탭, 스와이프, 텍스트 입력, 키, 버튼, 앱 실행, 네트워크 전환과 AI 에이전트가 `run_flow`로 실행하는 각 플로우의 단계를 기록하지만 설치는 기록하지 않습니다.

AI 에이전트가 `set_network`로 기기의 네트워크를 전환하면 플로우에 [`setNetwork`](/ko/automation/flows#going-offline) 단계로 기록됩니다. 선택한 범위가 시작되는 지점에서 기기가 이미 오프라인이었다면 플로우도 그 지점에서 기기를 오프라인으로 전환합니다.

캡처 중인 기기에서 AI 에이전트는 필드를 탭한 뒤 `type_text`로 입력합니다. 필드가 보안 입력 필드가 아니라고 보고해야 입력값이 플로우에 평문으로 남고 그렇지 않으면 시크릿이 되기 때문입니다([시크릿](#secrets)). 캡처 중에는 MCP 서버가 문자를 입력하는 키의 `press_key`를 거부하고 텍스트를 입력하거나 그런 키를 누르는 단계가 있으면 `run_flow` 호출 전체를 거부합니다.

캡처는 AI 에이전트가 한 동작만 기록하므로 필드 값 확인(`assertField`)과 `assertNotVisible` 단계(스피너처럼 사라져야 하는 요소를 확인)를 스스로 만들지 않고 단계에 `timeout`을 따로 주지도 않습니다. MCP 서버는 AI 에이전트에게 캡처하는 동안 이런 확인 단계를 넣고 필요하면 그 단계에 `timeout`을 지정하도록 안내합니다. AI 에이전트가 화면을 읽은 뒤 그 단계를 `run_flow`로 실행하면 캡처가 다른 동작처럼 기록하므로 Verify도 그 단계를 재생합니다. 그 `run_flow`에서 단계가 실패하면 AI 에이전트는 그 단계를 플로우에서 빼고 이유를 알리도록 안내받습니다.

### 3. 단계 선택 {#choose-steps}

AI 에이전트는 기록한 단계 중 플로우에 넣을 단계를 선택합니다. `list_captured_steps`로 목록을 확인하고 범위를 선택한 뒤 테스트에 필요 없는 단계는 제외합니다. 기대 요소도 선택하고 시크릿에 이름을 붙입니다([시크릿](#secrets)). `capture_flow`에는 YAML이 아니라 단계와 기대 요소의 번호를 전달하므로 플로우에는 AI 에이전트가 기기에서 실행한 동작만 들어갑니다.

`list_captured_steps`는 단계마다 새로 나타난 요소를 기대 요소 후보로 보여 줍니다. 새로 나타난 요소가 없으면 화면의 모든 요소를 후보로 제시하고 각각에 `before`를 붙입니다. 이런 요소는 단계 전부터 화면에 있었으므로 그 요소가 보인다는 사실만으로는 그 단계가 화면을 바꿨는지 알 수 없습니다([재생 시 확인하는 항목](#what-the-replay-checks)).

### 4. 검증 {#verify}

`capture_flow`는 선택한 단계로 플로우를 만들고 검증합니다. `tapflow flow run`과 같은 방식으로 기기를 초기화한 뒤([Flow Capture의 초기화](/ko/testing/flow-capture#range)) CI와 같은 엔진으로 플로우를 재생합니다. 재생이 통과하면 AI 에이전트가 YAML을 받습니다. YAML은 탭한 요소마다 대시보드의 [Flow Capture](/ko/testing/flow-capture)와 같은 방식으로, 초기화한 기기의 화면을 기준으로 셀렉터를 정합니다. AI 에이전트가 `text`로 탭했다면 이 셀렉터는 대개 탭할 때 쓴 셀렉터와 같습니다. 식별자나 라벨로 탭했다면 대개 다릅니다. tapflow는 YAML을 반환하기 전에 기기를 다시 초기화하고 플로우를 한 번 더 재생합니다. 셀렉터가 달라졌다면 이 재생에서 새 셀렉터를 씁니다. 두 재생 모두 탭과 길게 누르기가 화면을 어떻게 바꾸는지 지켜보며 두 번 모두 본 변화가 그 단계의 터치 뒤 화면 확인이 됩니다. 두 번째 재생이 실패하면 YAML에는 AI 에이전트의 셀렉터가 남고 실패한 단계부터는 터치 뒤 화면 확인을 첫 재생만으로 정하며 결과에 그 사실이 적힙니다. 지켜보는 동안 재생마다 터치 하나에 몇 초가 더 걸립니다. 화면을 한 번 읽는 데 몇 초가 걸리는 Android에서는 더 오래 걸립니다. AI 에이전트가 `run_flow`로 실행한 단계에는 직접 쓴 셀렉터가 그대로 남습니다. 첫 재생이 실패하면 AI 에이전트가 실패한 단계의 번호와 원인을 받습니다. 재생하는 기기의 [지켜보기 페이지](/ko/ai-agents/mcp-server#watch-the-device)에는 초기화와 재생의 각 단계가 시작되는 대로 Verify 행 아래에 결과와 함께 표시됩니다. 통과한 Verify 행에서는 페이지를 열어 두는 동안 YAML을 복사하거나 내려받을 수 있습니다. 다른 기기에서 재생하면 캡처 중인 기기의 지켜보기 페이지에도 단계 없이 Verify 행과 결과가 표시됩니다.

스위치나 체크박스를 켜거나 끈 탭은 탭 직전과 직후에 읽은 UI 트리에서 상태가 바뀐 것이 보이고, 그 스위치가 AI 에이전트가 고른 요소이거나 그 요소 안에 있거나 그 요소를 감싸고 있으면 `turnOn`이나 `turnOff`로 기록합니다([스위치와 체크박스](/ko/automation/flows#switches-and-checkboxes)). 0.38 이상의 tapflow 에이전트가 필요하며 CI가 쓰는 `tapflow`도 이 단계를 지원하는 버전이어야 합니다.

[네트워크 제어](/ko/testing/network-control)로 기기를 오프라인 상태로 만들었다면 초기화할 때 다시 온라인 상태로 바꿉니다. iOS에서는 키보드도 첫 번째 언어로 되돌립니다. 기기를 실행하는 tapflow 에이전트가 전체 초기화를 지원하지 않는 이전 버전이면 tapflow는 재생 전에 앱 데이터만 지우고 `capture_flow` 결과에 앱 데이터만 지웠다고 표시합니다. 전체 초기화를 사용하려면 tapflow 에이전트를 업데이트하세요.

검증은 AI 에이전트가 `capture_flow`에 전달한 세션의 기기에서 진행하며 보통 캡처 중인 기기를 사용합니다. 같은 플랫폼의 다른 기기에서 검증하려면 AI 에이전트가 그 기기에 연결한 세션을 전달하며 이때는 그 기기를 초기화합니다. 두 기기가 모두 화면 크기를 보고하고 크기가 다르면 좌표 기반 단계가 있는 플로우는 첫 단계 전에 거부됩니다.

검증에 실패해도 캡처는 열린 상태로 유지되며 AI 에이전트는 두 가지 방법으로 다시 시도할 수 있습니다.

- 실패한 단계를 제외하고 다시 검증합니다. 그러면 플로우가 그 단계의 동작을 더 이상 하지 않으므로 실수로 한 탭처럼 테스트에 필요 없는 단계에 적합합니다. 헤더 주석에는 실패한 뒤 제외한 단계로 표시됩니다.
- 검증할 때 기기가 초기화되었으므로 같은 캡처에서 앱 실행부터 단계를 다시 진행합니다. 그런 다음 새 단계를 선택합니다.

### 5. 플로우 저장 {#save}

앱 저장소의 `.tapflow/flows/` 아래에 YAML을 저장합니다([파일 위치 규약](/ko/automation/flows#파일-위치-규약)). AI 에이전트에게 파일을 작성하도록 요청하거나 AI 에이전트의 답변에서 YAML을 복사할 수 있습니다. 그런 다음 CI 작업에 `tapflow flow run`을 추가합니다([CI에서 플로우 실행](/ko/automation/ci)). 시크릿이 있는 플로우는 실행할 때 `--secret`으로 값을 전달합니다([시크릿](#secrets)).

저장한 플로우는 이미 재생을 통과한 상태입니다. 플로우를 변경하려면 [캡처한 플로우 편집](#edit-a-captured-flow)에 따라 편집한 플로우를 다시 재생해 확인한 뒤 유지하세요.

플로우는 앱 데이터 삭제(`clearState`)와 앱 실행부터 시작하므로 실행할 때마다 앱 데이터 컨테이너가 비워집니다. iOS에서 `clearState`는 앱의 키체인 항목을 남깁니다. `tapflow flow run`은 기기 초기화로 이것까지 지우지만 `run_flow`는 지우지 않습니다. 플로우에는 빌드의 bundle ID도 `appId`로 저장됩니다. 다른 bundle ID를 가진 빌드에서 플로우를 실행하면 `tapflow flow run`은 플로우를 건너뛰고 그 사실을 출력하며 `buildId`를 지정한 `run_flow`는 플로우를 거부합니다.

## 헤더 주석 읽기 {#header-comment}

YAML 맨 위의 주석에는 플로우를 만든 방법과 제외한 단계가 적혀 있습니다. 리뷰어는 AI 에이전트의 답변 없이도 파일에서 주석을 읽을 수 있습니다.

```yaml
# Captured from an AI agent's session over MCP, verified on try 1: 8 steps recorded.
# Left out by the agent: #2, #3

name: sign-in
appId: com.example.app
steps:
  - clearState
  - launchApp
  - tapOn:
      id: email
  - inputText: qa@example.com
  - tapOn:
      id: password
  - inputText:
      secret: APP_PASSWORD
  - tapOn: Sign in
  - assertVisible:
      label: Welcome back
      exact: true
```

| 주석 | 의미 |
|---|---|
| `Captured from an AI agent's session over MCP, verified on try N: M steps recorded.` | N번째 시도에서 검증을 통과했으며 캡처에서 M개 단계를 기록했습니다. |
| `Outside the range (a–b): ...` | 선택한 범위 밖의 단계입니다. |
| `Left out by the agent: ...` | AI 에이전트가 제외한 단계입니다. |
| `Left out after they failed in an earlier Verify (dropped-after-verify-failure): ...` | 이전 검증에서 실패해 AI 에이전트가 제외한 단계입니다. |
| `Fragile: #N reason` | 캡처에서 좌표 기반 단계로 저장한 탭이나 스와이프의 번호(#N)와, 요소로 저장하지 못한 이유입니다. `state-name`은 상태를 말하는 이름으로만 찾을 수 있는 스위치의 `turnOn`이나 `turnOff`이며, 반대 상태로 시작한 실행에서는 그 스위치를 찾지 못합니다. AI 에이전트가 `run_flow`에 작성한 좌표 기반 단계는 표시하지 않습니다. |
| `Not named by an element whose name holds a typed secret: ...` | 요소에 시크릿 값이 표시되어 tapflow가 다른 방법으로 대상을 찾은 탭입니다. |
| `Left out, a step holding a typed secret: ...` | 시크릿 값이 들어 있어 tapflow가 제외한 단계입니다. |
| `The touch was seen to hit another element than the agent named: ...` | 기기에서 확인한 터치 대상이 AI 에이전트가 지정한 요소와 다르며, 탭 전에 읽은 UI 트리에서 두 대상이 각각 하나의 요소로 특정됐습니다. 플로우에는 AI 에이전트가 지정한 대상이 유지됩니다. 숨겨진 오버레이가 대상을 가리고 있을 수 있습니다. |
| `Written by the agent (run_flow), not observed: N blocks` | AI 에이전트가 직접 작성하고 `run_flow`로 실행한 단계 블록의 수입니다. |
| `Warning: no expectation — the flow checks only that each step could be done` | 플로우에 기대 요소와 터치 뒤 화면 확인이 없거나 각 단계 전에 이미 화면에 있던 기대 요소만 있습니다. 재생할 때 단계가 변경한 내용은 확인하지 않습니다. |
| `Warning: N of M steps left out` | AI 에이전트가 `drop`으로 N개 단계를 제외했습니다. N이 3 이상이거나 기록한 동작의 절반 이상이면 경고가 나타납니다. 범위 밖의 단계는 세지 않습니다. |

주석은 리뷰어가 읽는 용도입니다. `tapflow flow run`과 `run_flow`는 주석을 무시합니다.

## 시크릿 {#secrets}

tapflow는 플로우 파일에 시크릿 값을 기록하지 않습니다. 플로우에는 `inputText: { secret: NAME }` 단계만 남습니다. `tapflow flow run`을 실행할 때 `--secret NAME`으로 값을 전달합니다([플로우 레퍼런스의 시크릿](/ko/automation/flows#secrets)).

- 포커스된 필드가 보안 입력 필드가 아니라고 보고할 때만 입력한 텍스트가 플로우에 평문으로 남습니다. 아무것도 보고하지 않는 필드를 비롯한 그 밖의 모든 경우에는 텍스트를 시크릿으로 취급합니다. 텍스트에 Tab이나 Return, 또는 같은 캡처의 다른 곳에서 시크릿으로 입력한 값이 들어 있으면 그 텍스트 전체가 시크릿입니다.
- AI 에이전트는 `capture_flow`의 `secrets` 인자로 시크릿에 이름을 붙입니다. 이름이 없는 시크릿은 보안 입력 필드에 입력했다면 `PASSWORD`, 그렇지 않으면 `SECRET`이 됩니다. 두 번째 시크릿은 `PASSWORD_2` 또는 `SECRET_2`가 되며 이후에도 같은 방식으로 이름을 붙입니다.
- 이름은 영문자나 `_`로 시작하고 영문자, 숫자, `_`만 포함합니다. 이름 하나에는 값을 하나만 지정할 수 있습니다. 따라서 서로 다른 값을 입력한 두 단계에 같은 이름을 지정하면 `capture_flow`가 거부합니다.
- 시크릿 값은 검증할 때만 사용합니다. YAML과 AI 에이전트가 받는 결과 어디에도 나타나지 않습니다.
- tapflow는 시크릿 값을 표시하는 요소(예: AI 에이전트가 방금 입력한 토큰을 보여 주는 복사 버튼)를 기대 요소로 쓰지 않고 탭 대상을 찾는 데도 쓰지 않습니다. 대신 화면 좌표 같은 다른 방법으로 탭 대상을 찾거나 단계를 제외하고 헤더 주석에 그 단계를 적습니다.

## 캡처한 플로우 편집 {#edit-a-captured-flow}

CI에서 실패한 플로우처럼 고쳐야 할 플로우는 YAML을 직접 편집하거나 AI 에이전트에게 편집을 요청하세요. `assertField`처럼 캡처가 스스로 만들지 않는 확인은 편집이 아니라 캡처하는 동안 넣습니다([테스트 진행](#walk-the-path)).

편집한 뒤에는 플로우를 남기기 전에 확인하세요. 시크릿을 입력하지 않는 플로우라면 AI 에이전트에게 편집한 플로우를 확인해 달라고 요청하세요. AI 에이전트는 다음 순서로 확인하도록 MCP 서버의 안내를 받습니다.

1. `connect_device`에 `capture: false`를 전달해 캡처를 종료합니다. 캡처가 열린 동안 MCP 서버는 캡처 중인 기기에서 텍스트를 입력하는 `run_flow`를 거부합니다.
2. flaky 단계를 잡기 위해 `run_flow`로 플로우를 두 번 재생하고 두 번 모두 성공한 경우에만 플로우를 유지합니다.

플로우에서 시크릿을 입력한다면 AI 에이전트가 편집 결과를 확인할 수 없습니다. AI 에이전트는 `run_flow`로 확인하는데 `run_flow`는 시크릿을 받지 않기 때문입니다. 편집한 플로우는 `tapflow flow run`에 `--secret`을 지정해 직접 확인하거나 테스트를 다시 캡처하세요.

## 플랫폼 지원 {#platform-support}

캡처와 검증은 iOS와 Android에서 작동합니다. 릴레이와 tapflow 에이전트가 0.34 이상이면 기기는 좌표로 탭했을 때 실제로 터치를 받은 요소도 보고합니다. 그러면 tapflow는 더 많은 탭을 요소 기반 단계로 저장하고 좌표 기반 단계는 더 적게 저장합니다. 이전 버전에서는 tapflow가 AI 에이전트가 탭 직전에 읽은 UI 트리에서 탭한 요소를 찾고 그러지 못하면 좌표로 저장합니다.

| | iOS | Android |
|---|---|---|
| 캡처와 검증 | 지원 | 지원 |
| 좌표 탭을 실제로 받은 요소 보고(0.34 이상) | 캡처를 연 뒤 시작한 앱에서 보고합니다. | 에뮬레이터에 마지막으로 설치하거나 실행한 앱에서 에뮬레이터의 gRPC 채널로 보낸 터치를 보고합니다. |

iOS에서는 캡처를 연 뒤 앱을 실행해야 탭한 요소를 보고받습니다. iOS 앱은 시작할 때 접근성(손쉬운 사용) 설정을 읽으므로 이미 실행 중이던 앱은 탭한 요소를 보고할 수 없습니다. AI 에이전트는 앱을 다시 설치하거나 `launch_app`에 실행 인자를 지정해 다시 실행할 수 있습니다. 보고가 없으면 tapflow는 탭 전에 읽은 UI 트리에서 탭한 요소를 찾거나 좌표를 유지합니다.

## 제한 사항 {#limits}

- 캡처는 MCP 서버 프로세스의 메모리에만 존재합니다. MCP 서버는 캡처를 디스크나 로그에 기록하지 않으며 릴레이도 저장하지 않습니다.
- AI 에이전트가 기기에 연결된 동안 캡처가 유지됩니다. MCP 서버는 `disconnect_device` 후 한 시간이 지나면 캡처를 폐기합니다. AI 에이전트가 그 시간 안에 같은 기기에 다시 연결하면 다음 `disconnect_device`부터 한 시간을 다시 셉니다. MCP 서버는 새 캡처를 열거나 `capture: false`로 캡처를 종료하거나 MCP 서버 프로세스를 종료할 때도 캡처를 폐기합니다.
- 캡처는 `assertField`, `assertNotVisible` 단계와 단계별 타임아웃을 스스로 만들지 않습니다. MCP 서버는 AI 에이전트에게 캡처하는 동안 확인 단계를 넣고 필요하면 `timeout`을 지정해 `run_flow`로 실행하도록 안내합니다([테스트 진행](#walk-the-path)).
- AI 에이전트가 실행 인자를 지정해 앱을 실행했다면 플로우의 `launchApp`에는 인자가 포함되지 않습니다. `list_captured_steps`에 이 내용이 표시됩니다.

## 문제 해결 {#troubleshooting}

| 증상 | 원인과 해결 방법 |
|---|---|
| `no capture is open — connect_device with capture: true, then use the device` | 열린 캡처가 없습니다. AI 에이전트가 캡처를 열지 않았거나 MCP 서버가 캡처를 버렸습니다([제한 사항](#limits)). 캡처를 열고 테스트를 다시 진행하세요. |
| `the flow launches the app, and no build was launched while capturing` | AI 에이전트가 캡처 중에 앱을 실행하지 않았습니다. `launch_app`으로 앱을 실행한 뒤 다시 검증하세요. |
| `cannot reset the app of build ... so it was not verified` | 릴레이에서 빌드나 bundle ID를 찾지 못해 tapflow가 앱을 초기화하지 못했습니다. 초기화 없이 통과한 플로우는 CI에서 실패할 수 있으므로 tapflow는 검증하지 않습니다. `list_builds`로 실행한 빌드가 릴레이에 남아 있는지 확인한 뒤 다시 검증하세요. |
| `the device's reset failed for ..., so the flow was not verified` | 초기화 중 일부가 실패했습니다. 다시 시도하거나 기기를 재부팅하세요. |
| `verified: false`와 `refused: [...]` | AI 에이전트가 선택한 항목 중 유효하지 않은 항목이 있습니다. 각 코드는 표 아래에 나열되어 있습니다. 선택을 변경하고 `capture_flow`를 다시 호출하세요. |
| `run_flow`가 `while a capture is open, type with type_text`와 함께 거부됨 | 캡처 중에는 `type_text`로 입력하세요. 편집한 플로우를 재생하려면 먼저 `capture: false`로 캡처를 종료하세요. |
| `press_key` 또는 `run_flow`가 `while a capture is open, only keys that type no character are pressed`와 함께 거부됨 | `type_text`로 문자를 입력하세요. |

거부 코드는 다음과 같습니다.

- `bad-range`: 범위가 단계 목록을 벗어나거나 `from`이 `to`보다 뒤에 있습니다.
- `out-of-range`: 해당 번호의 단계가 없습니다.
- `failed-block`: 해당 단계가 `run_flow`에서 실패한 지점이나 그 뒤에 있습니다.
- `no-candidate`: 해당 단계의 기대 요소 목록에 지정한 번호가 없거나 단계가 제외되었습니다.
- `not-secret`: 시크릿이 아닌 단계나 목록 밖의 번호에 이름을 지정했습니다.
- `bad-secret-name`: 이름이 명명 규칙을 지키지 않습니다([시크릿](#secrets)).
- `secret-name-taken`: 서로 다른 두 값에 같은 이름을 지정했습니다.
- `nothing-done`: 플로우에서 앱 실행 외에 다른 동작을 하지 않습니다.

## 관련 문서 {#related}

- [MCP 서버](/ko/ai-agents/mcp-server): 설치와 AI 에이전트 연결, 사용 가능한 도구를 안내합니다.
- [Flow Capture](/ko/testing/flow-capture): 팀원이 대시보드에서 직접 진행한 단계를 플로우로 저장하는 방법을 안내합니다.
- [플로우 레퍼런스](/ko/automation/flows): 플로우 파일 구조와 플로우 실행, 시크릿을 안내합니다.
- [플로우 실행 기록 (Flow Runs)](/ko/automation/runs): 플로우 실행 결과와 상태, 실행 기록을 안내합니다.
