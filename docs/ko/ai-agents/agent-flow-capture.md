---
title: AI 에이전트 Flow Capture
description: AI 에이전트가 MCP로 기기에서 확인한 경로를 플로우 YAML로 저장합니다. MCP 서버가 AI 에이전트의 탭과 텍스트 입력을 기록하며 capture_flow가 CI와 같은 방식으로 기기를 초기화하고 플로우를 재생합니다. 재생을 통과한 경우에만 플로우를 반환합니다.
status: experimental
---

# AI 에이전트 Flow Capture

AI 에이전트 Flow Capture를 사용하면 Claude Code 같은 AI 에이전트가 기기에서 확인한 경로를 [플로우](/ko/automation/flows) YAML로 저장할 수 있습니다. CI는 이 플로우를 회귀 테스트로 실행합니다.

tapflow는 플로우를 반환하기 전에 `tapflow flow run`과 같은 방식으로 기기를 초기화하고 플로우를 재생합니다. 재생을 통과한 플로우만 반환하며 재생에는 AI 모델을 사용하지 않습니다.

이 기능은 팀원이 대시보드에서 사용하는 [Flow Capture](/ko/testing/flow-capture)를 확장해 [MCP 서버](/ko/ai-agents/mcp-server)로 작업하는 AI 에이전트도 사용할 수 있게 합니다.

## 사용 방법 {#how-to-use}

AI 에이전트에게 "로그인 화면을 테스트하고 확인한 경로를 플로우로 저장해 줘"처럼 요청하세요. 요청은 사용자가 하고 도구는 AI 에이전트가 `get_testing_guide`에서 배운 순서대로 호출합니다. 아래 단계는 AI 에이전트가 하는 일입니다. 알아 두면 AI 에이전트의 작업을 따라가다가 단계가 거부됐을 때 무엇을 바꿀지 알려 줄 수 있습니다.

```text
connect_device (capture: true) → 캡처 열기
install_app / launch_app       → 앱 설치와 실행 (캡처 중 한 번은 실행해야 함)
query_ui_tree, tap, type_text  → 경로를 따라 조작 (모두 기록됨)
list_captured_steps            → 번호가 매겨진 단계와 각 단계에서 확인할 수 있는 항목 보기
capture_flow                   → 기기를 초기화하고 선택한 단계를 재생한 뒤 통과하면 YAML 받기
```

::: warning 검증 시 기기가 초기화됩니다
`capture_flow`는 재생하기 전에 검증에 사용하는 기기를 초기화합니다. iOS에서는 기기에 있는 모든 앱의 키체인, 개인정보 권한, 클립보드와 위치가 초기화되어 다른 앱에서 로그아웃됩니다. 다른 앱의 로그인 상태를 유지하지 않아도 되는 기기를 AI 에이전트가 사용하도록 하세요([제한 사항](#limits)).
:::

### 1. 캡처 열기 {#start}

AI 에이전트가 `connect_device`에 `capture: true`를 전달해야 캡처가 열리며 그 세션이 기록됩니다. 결과의 `capture.observing`은 좌표 탭이 어떤 요소에 닿았는지를 기기가 알려 주는지 나타냅니다. 기기가 보고한다면 탭을 좌표 대신 그 요소에 대한 탭으로 저장할 수 있습니다([단계 이름을 정하는 방법](#how-steps-are-named)). 보고하지 않는다면 `capture.note`에 이유가 표시됩니다.

- MCP 서버 하나는 캡처 하나를 유지합니다. 새 캡처를 열면 이전 캡처가 어느 기기에 있든 삭제됩니다.
- AI 에이전트는 캡처 중에 앱을 한 번 이상 실행해야 합니다. `launch_app`으로 실행하거나 `buildId`를 지정한 `run_flow`에서 `launchApp` 단계를 실행하면 됩니다. 설치만 한 것은 실행으로 인정하지 않습니다. 모든 플로우는 앱 실행으로 시작하므로 실행한 빌드가 없으면 `capture_flow`가 요청을 거부합니다.

### 2. 경로 따라 조작 {#walk-the-path}

캡처가 열려 있는 동안 MCP 서버는 그 세션에서 AI 에이전트가 하는 일을 기록합니다.

- `element`를 지정한 `tap`: AI 에이전트가 지정한 셀렉터를 함께 기록합니다.
- 좌표로 실행한 `tap`: 좌표와 기기가 보고한 터치 대상을 함께 기록합니다. `swipe`는 시작점과 끝점을 기록합니다.
- `type_text`로 입력한 텍스트, `query_ui_tree`로 읽은 화면, 키, 버튼, 앱 실행도 기록합니다. 설치는 기록하지 않습니다.
- `run_flow`의 단계: AI 에이전트가 직접 작성한 단계 블록 하나로 기록합니다.

캡처가 열려 있는 동안에는 입력한 내용이 비밀번호일 수 있으므로 캡처 세션에서 텍스트를 입력하는 도구가 다르게 동작합니다.

- `type_text`는 입력한 텍스트를 반환하지 않습니다. 대신 길이와 입력한 필드, 필드가 텍스트를 숨기는지 나타내는 값(`secure`)을 반환합니다. `into`에는 필드의 식별자가 들어갑니다. 식별자가 없으면 `(no id)`, 포커스가 있는 단일 필드가 없으면 `null`이 들어갑니다. `type_text`는 필드를 찾기 위해 입력 직전에 직접 화면을 읽으며 읽기에 실패하면 결과에 `into`가 없습니다.
- `run_flow`는 `inputText` 단계가 있는 플로우를 실행하지 않습니다. 캡처가 비밀번호와 일반 텍스트를 구분할 수 있도록 `type_text`로 입력해야 합니다.
- `press_key`와 `run_flow`의 `pressKey`는 문자를 입력하지 않는 키만 받습니다. 사용할 수 있는 키는 `Enter`, `Return`, `Backspace`, `Delete`, `Escape`, `Tab`, 화살표 키, `Home`, `End`, `PageUp`, `PageDown`입니다.

### 3. 단계 선택 {#choose-steps}

`list_captured_steps`는 기록된 단계를 1부터 번호를 매겨 보여줍니다. 각 단계에는 다음 정보가 있습니다.

- `step`: 플로우에 들어갈 단계의 형태
- `origin`: 단계 이름의 출처
- `fragile`: 요소가 아닌 좌표로 재생되는 이유
- `expect`: 단계가 끝난 뒤 확인할 수 있는 요소

기대 조건은 재생할 때 단계가 끝난 뒤 화면에 있는지 확인하는 요소입니다. 플로우는 이 조건으로 단계가 실제로 동작했는지 확인합니다. `expect`는 그 단계에서 새로 화면에 나타난 요소를 후보로 제공하고 이미 있던 요소는 후보에서 빼고 그 개수를 `alreadyShown`에 담습니다. 단계에서 새로 나타난 요소가 없으면 대신 화면의 모든 요소를 후보로 제공하며 각각 `before`로 표시합니다. 이 요소들도 선택할 수 있지만 단계 실행 전부터 있던 요소로는 단계의 동작을 증명할 수 없습니다. 기대 조건이 모두 `before`로 표시된 플로우는 기대 조건이 없는 것으로 간주하며 [헤더 주석](#header-comment)에 경고가 표시됩니다.

AI 에이전트는 단계와 기대 조건을 선택한 뒤 `capture_flow`를 호출합니다. YAML을 받는 인자가 없으므로 플로우의 모든 단계는 AI 에이전트가 실행했거나 기기가 관찰한 단계입니다.

| 인자 | 의미 |
|---|---|
| `sessionId` | 검증할 세션입니다. 캡처 세션이나 같은 플랫폼을 사용하는 다른 기기의 세션을 지정합니다 |
| `name` | 플로우 이름 |
| `from`, `to` | 포함할 단계의 번호 범위입니다. 생략하면 모든 단계를 포함합니다 |
| `drop` | 제외할 단계 번호 |
| `expect` | 단계가 끝난 뒤 확인할 요소입니다. `{ step, candidate }` 형식으로 `list_captured_steps`가 보여준 후보를 지정합니다 |
| `secrets` | 시크릿으로 입력한 단계에 붙일 이름입니다. `{ step, name }` 형식이며 `APP_PASSWORD` 같은 이름을 지정합니다 |

### 4. 검증 {#verify}

검증은 `capture_flow`가 실행하는 재생입니다. 선택한 단계로 플로우를 만들고 `tapflow flow run`이 실행 전에 하는 방식으로 기기를 초기화한 뒤([Flow Capture의 초기화](/ko/testing/flow-capture#range)) CI와 같은 엔진으로 플로우를 재생합니다. 재생까지 진행한 호출은 각각 한 번의 시도로 헤더 주석에 기록됩니다. 유효하지 않은 선택이나 초기화할 수 없는 기기 때문에 재생 전에 거부된 호출은 세지 않습니다.

- 재생을 통과하면 결과에 `verified: true`와 YAML(`yaml`), 헤더 주석의 내용(`notes`)이 담깁니다.
- 재생에 실패하면 YAML이 없습니다. 결과에는 `verified: false`와 실패한 단계 번호(`failedStep`), 실패 메시지와 종류(`failureKind`)가 담깁니다. 단계 번호는 `list_captured_steps`의 번호를 따르며 처음에 추가된 `clearState`나 `launchApp`이 실패하면 번호가 없습니다. 탭할 대상을 찾지 못했다면 그 화면에서 요소를 찾을 수 있었을 셀렉터(`suggestions`)도 제공합니다.
- 검증 중에 기기로 보낸 입력은 캡처에 기록되지 않습니다.
- 기기의 에이전트(시뮬레이터와 에뮬레이터를 실행하는 tapflow 프로세스)가 실행 전 초기화를 지원하지 않는 이전 버전이면 재생 전에 앱 데이터만 지웁니다. 결과의 `resetNote`가 이를 알려 줍니다.

실패해도 캡처가 남아 있으므로 AI 에이전트가 다시 시도할 수 있습니다. 경로를 다시 캡처하거나 실패한 단계를 제외하고 다시 검증할 수 있습니다. 단계를 제외하면 그 단계의 동작도 플로우에서 빠집니다. 그래서 제외는 실수로 한 탭처럼 경로에 필요 없는 단계에만 맞습니다. 헤더 주석에는 실패 후 제외한 단계가 기록되므로 플로우를 리뷰하는 사람이 확인할 수 있습니다.

### 5. 플로우 저장 {#save}

YAML을 앱 저장소에 저장하세요. AI 에이전트에게 파일을 쓰도록 요청하거나 답변에서 복사하면 됩니다. 예를 들어 `.tapflow/flows/<name>.yaml`로 저장하면 CI가 `tapflow flow run`으로 실행합니다. YAML은 이미 재생을 통과했으므로 그대로 유지하세요. 시크릿이 있는 플로우를 실행할 때는 `--secret`으로 값을 전달합니다([시크릿](#secrets)).

## 헤더 주석 읽기 {#header-comment}

`capture_flow`가 반환하는 YAML 맨 위의 주석에는 플로우의 출처와 제외된 내용이 적혀 있습니다. 파일을 리뷰하는 사람은 AI 에이전트의 답변을 보지 않아도 주석에서 확인할 수 있습니다.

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
  - tapOn:
      id: sign_in
  - assertVisible:
      label: Welcome back
      exact: true
```

| 주석 | 의미 |
|---|---|
| `Captured from an AI agent's session over MCP, verified on try N: M steps recorded.` | 통과한 검증 시도와 기록된 단계 수 |
| `Outside the range (a–b): ...` | 선택한 범위 밖의 단계 |
| `Left out by the agent: ...` | AI 에이전트가 제외한 단계 |
| `Left out after they failed in an earlier Verify (dropped-after-verify-failure): ...` | 이전 검증에서 실패한 뒤 제외한 단계 |
| `Fragile: #N reason` | 요소가 아닌 화면 좌표로 재생되는 단계와 그 이유 |
| `Not named by an element whose name holds a typed secret: ...` | 시크릿 값을 표시하는 요소 대신 다른 방식으로 이름을 정한 단계 |
| `Left out, a step holding a typed secret: ...` | 시크릿 값을 담고 있어 제외한 단계 |
| `The touch was seen to hit another element than the agent named: ...` | 기기가 AI 에이전트가 지정한 요소와 다른 요소에 터치가 닿은 것을 관찰했으며 터치 전에 읽은 화면에서 두 요소가 각각 하나씩만 발견됐습니다. 보이지 않는 오버레이가 요소를 가리고 있을 수 있습니다 |
| `Written by the agent (run_flow), not observed: N blocks` | AI 에이전트가 `run_flow`로 직접 작성한 단계 블록의 수 |
| `Warning: no expectation — the flow checks only that each step could be done` | 기대 조건이 없어 플로우가 각 단계를 실행할 수 있었는지만 확인합니다 |
| `Warning: N of M steps left out` | 세 단계 이상 또는 동작을 수행하는 단계의 절반 이상을 제외했습니다 |

주석은 리뷰할 때 사용하며 플로우 실행 시에는 무시됩니다.

플로우는 앱의 `clearState`로 시작하고 이어서 `launchApp`을 실행합니다. 선택한 단계가 `launchApp`으로 시작하지 않으면 이 단계가 추가됩니다. `run_flow`와 `tapflow flow run --no-reset`은 아무것도 초기화하지 않으므로 `clearState`를 사용하면 어떤 방식으로 실행해도 플로우가 같은 상태에서 시작합니다. `clearState`는 빌드의 bundle ID를 알 때만 추가되며 플로우는 그 bundle ID를 `appId`로 갖습니다. bundle ID가 다른 빌드에서는 잘못된 앱을 지우는 대신 플로우를 건너뜁니다.

## 시크릿 {#secrets}

시크릿으로 취급하는 텍스트는 플로우 파일에 쓰지 않습니다. 플로우에는 `inputText: { secret: NAME }` 단계만 남으며 `tapflow flow run`을 실행할 때 `--secret NAME`으로 값을 전달합니다([플로우 레퍼런스의 시크릿](/ko/automation/flows#secrets)).

- `capture_flow`의 `secrets`로 이름을 지정합니다. 이름을 지정하지 않으면 필드가 텍스트를 숨긴다고 보고한 경우에는 `PASSWORD`, 그 밖에는 `SECRET`을 사용하며 두 번째부터 번호를 붙입니다.
- 이름은 영문자나 `_`로 시작하며 영문자, 숫자, `_`만 포함할 수 있습니다. 이름 하나에는 값 하나만 연결할 수 있으므로 서로 다른 값을 입력한 두 단계에 같은 이름을 지정하면 거부됩니다.
- 시크릿 값은 검증에만 쓰며 YAML과 AI 에이전트가 받는 결과 어디에도 들어가지 않습니다. YAML에는 이름만 남습니다.
- 화면에 시크릿 값을 표시하는 요소는 기대 조건으로 제공하지 않으며 탭의 이름을 정할 때도 사용하지 않습니다. 방금 입력한 토큰을 표시하는 복사 버튼이 여기에 해당합니다. 이런 단계는 다른 방식으로 이름을 정하거나 제외하며 헤더 주석에 그 사실을 남깁니다.

## 캡처한 플로우 편집 {#edit-a-captured-flow}

탭과 텍스트 입력으로 캡처가 만들 수 없는 내용을 추가하거나 CI에서 실패한 플로우를 수정하려면 사용자나 AI 에이전트가 YAML을 직접 편집합니다. 사라져야 하는 스피너나 오류를 확인하는 `assertNotVisible`, 오래 걸리는 단계에 지정하는 `timeout`을 추가할 수 있습니다. 순서는 다음과 같습니다.

1. AI 에이전트가 `connect_device`에 `capture: false`를 전달해 캡처를 종료합니다. 캡처가 열려 있는 동안에는 캡처 세션에서 `run_flow`가 텍스트를 입력하는 단계를 실행하지 않습니다.
2. 사용자나 AI 에이전트가 YAML을 편집합니다.
3. AI 에이전트가 `run_flow`로 두 번 재생합니다. 두 번 모두 통과한 경우에만 플로우를 유지합니다.

`run_flow`에는 시크릿을 전달하지 않으므로 시크릿을 입력하는 플로우는 이 방법으로 재생할 수 없습니다. 그런 플로우는 편집하지 말고 다시 캡처하세요.

## 단계 이름을 정하는 방법 {#how-steps-are-named}

각 단계의 이름은 실행 당시 알려진 정보로 정합니다. 이름을 찾기 위해 미리 재생하지 않습니다.

1. **요소 탭**에는 AI 에이전트가 지정한 셀렉터를 사용합니다. 기기가 다른 요소에 터치가 닿았다고 보고하고 터치 전에 읽은 화면에서 두 요소가 각각 정확히 하나씩 발견됐다면 셀렉터를 유지하고 헤더 주석에 그 사실을 남깁니다.
2. **좌표 탭**은 기기가 터치 대상으로 보고한 요소를 사용합니다. 단, 탭 직전에 읽은 화면에서 그 요소가 정확히 하나 발견되고 요소의 가운데를 탭했을 때 터치가 닿아야 합니다. 탭 전에 화면을 읽지 않은 경우에도 기기가 보고한 요소를 사용합니다.
3. 그 밖에는 탭 직전에 읽은 화면에서 그 좌표에 있는 요소를 사용합니다. 다만 기기가 소프트 키보드, 웹뷰 또는 Flutter 뷰에 터치가 닿았다고 보고한 경우는 제외합니다.
4. 위 방법으로 이름을 정할 수 없으면 화면 좌표를 유지하고 `fragile`로 표시합니다. 좌표 단계가 있는 플로우는 기기가 캡처 화면의 크기를 보고한 경우 그 크기를 `viewport`로 담습니다. 크기가 다른 기기에서는 실행 전에 거부됩니다.

화면 가운데를 가로질러 곧게 스와이프했고 화면이 그에 따라 스크롤됐으며 다음에 탭한 요소가 스와이프 전에는 화면에 없었다면 스와이프는 `scroll { until }`이 됩니다. 이 단계는 이동 거리에 관계없이 재생됩니다. 스와이프를 시작한 목록을 가로지른 경우에는 좌표 단계로 남습니다. 세로 목록에서 가로로 스와이프한 경우가 여기에 해당합니다. 그 밖의 스와이프도 좌표 단계로 남습니다.

`type_text`가 입력 직전에 화면을 읽었을 때 포커스가 있는 단일 필드를 찾았고 그 필드가 텍스트를 숨기지 않는 경우(`secure: false`)에만 입력한 텍스트를 플로우에 그대로 씁니다. 화면 읽기에 실패했거나 포커스가 있는 단일 필드가 없거나 필드가 텍스트를 숨기면 시크릿으로 취급합니다. 텍스트에 Tab이나 Return이 들어 있거나 캡처의 다른 곳에서 시크릿으로 입력한 값이 들어 있는 경우도 마찬가지입니다. 따라서 AI 에이전트가 입력 전에 필드를 탭하면 일반 텍스트는 일반 텍스트로 남습니다.

## 플랫폼 지원 {#platform-support}

좌표로 탭했을 때 기기가 터치 대상을 보고하는 관찰 기능은 릴레이와 tapflow 에이전트 0.34부터 지원합니다. 이 기능이 없으면 `connect_device`의 `capture.observing`이 `false`가 됩니다. 이때 좌표 탭은 직전에 읽은 화면으로 이름을 정하거나 좌표로 유지합니다.

| | iOS | Android |
|---|---|---|
| 캡처와 검증 | 지원 | 지원 |
| 좌표 탭 관찰 | 캡처를 열 때부터 관찰합니다. 캡처를 연 뒤 시작한 앱 프로세스에서만 터치 대상의 이름을 확인합니다 | 에뮬레이터의 gRPC 경로로 보낸 탭을 관찰합니다. 대상은 그 에뮬레이터에서 마지막으로 설치하거나 실행한 앱입니다. adb 대체 경로로 보낸 터치는 관찰하지 않습니다 |

iOS 앱은 시작할 때 접근성 설정을 읽으므로 캡처를 열기 전에 이미 실행 중이던 앱에서는 탭이 터치 대상 없이 보고됩니다. 탭의 이름을 정할 수 있도록 AI 에이전트가 캡처를 연 뒤 앱을 다시 설치하거나 `launch_app`에 실행 인자를 전달해 다시 실행합니다. 관찰하지 못한 탭도 직전에 읽은 화면으로 이름을 정할 수 있으며 어느 경우든 검증은 초기화한 기기에서 시작합니다.

## 제한 사항 {#limits}

- 캡처는 MCP 서버 프로세스의 메모리에만 존재하며 디스크나 로그에 기록되지 않습니다. 릴레이에도 캡처를 저장하지 않습니다.
- AI 에이전트가 기기를 점유하고 있는 동안 캡처가 유지됩니다. `disconnect_device`로 기기를 놓은 뒤 한 시간이 지나면 캡처가 삭제됩니다. AI 에이전트가 한 시간 안에 같은 기기에 다시 연결하면 다음 `disconnect_device`부터 한 시간을 다시 셉니다. 새 캡처를 열거나 `capture: false`로 캡처를 종료하거나 MCP 서버 프로세스가 끝나도 캡처가 삭제됩니다.
- 검증은 재생 전에 기기를 초기화합니다. iOS에서는 기기에 있는 모든 앱의 키체인, 개인정보 권한, 클립보드와 위치가 초기화되므로 다른 앱의 로그인 상태를 유지해야 하는 기기는 사용하지 마세요. 초기화는 두 플랫폼 모두에서 오프라인으로 전환한 기기를 다시 온라인 상태로 만듭니다. iOS에서는 기기를 세로 방향으로 돌리고 키보드를 첫 번째 언어로 되돌립니다. Android에서는 에뮬레이터를 세로 방향으로 돌립니다.
- Android에서 관찰하는 동안에는 기기가 터치 대상을 알아낸 뒤에야 AI 에이전트의 탭이 끝납니다. 이 지연은 최대 0.25초입니다. 사람이 하는 탭, 드래그, 플링에는 지연이 없습니다.
- 캡처가 탭과 텍스트 입력으로 만드는 단계에는 `assertNotVisible`과 `timeout`이 없습니다. `run_flow`의 단계는 작성한 그대로 유지하므로 AI 에이전트가 작성할 때 넣었다면 그대로 남습니다. 캡처로 만든 단계에 넣으려면 [캡처한 플로우 편집](#edit-a-captured-flow)처럼 직접 추가합니다.
- 실행 인자를 지정해 앱을 실행했더라도 플로우의 `launchApp`에는 그 인자가 들어가지 않습니다. `list_captured_steps`에 이 사실이 표시됩니다.

## 문제 해결 {#troubleshooting}

| 증상 | 원인과 해결 방법 |
|---|---|
| `no capture is open — connect_device with capture: true, then use the device` | 열린 캡처가 없습니다. 캡처를 열지 않았거나 기기를 놓은 뒤 한 시간이 지났을 수 있습니다. 새 캡처나 `capture: false`가 기존 캡처를 삭제했거나 MCP 서버가 재시작됐을 수도 있습니다. 캡처를 열고 경로를 다시 따라 조작하세요. |
| `the flow launches the app, and no build was launched while capturing` | 캡처 중에 앱을 실행하지 않았습니다. `launch_app`으로 앱을 실행한 뒤 다시 검증하세요. |
| `cannot reset the app of build ... so it was not verified` | 릴레이가 빌드의 bundle ID를 제공하지 못해 앱을 초기화할 수 없었습니다. 초기화 없이 통과한 플로우는 CI에서 실패할 수 있으므로 검증하지 않습니다. |
| `the device's reset failed for ..., so the flow was not verified` | 초기화의 일부가 실패했습니다. 다시 시도하거나 기기를 재부팅하세요. |
| `verified: false`와 `refused: [...]` | 선택한 값이 유효하지 않습니다. `bad-range`는 범위가 목록 밖에 있음을, `out-of-range`는 단계가 없음을, `failed-block`은 `run_flow`가 실패한 지점 이후의 단계임을 뜻합니다. `no-candidate`는 후보로 제공되지 않은 기대 조건이나 제외한 단계에 붙인 기대 조건을, `not-secret`은 시크릿으로 입력하지 않은 단계에 이름을 지정한 경우를 뜻합니다. `bad-secret-name`은 잘못된 시크릿 이름을, `secret-name-taken`은 한 이름에 두 값을 지정한 경우를, `nothing-done`은 앱 실행 외에 아무것도 하지 않은 경우를 뜻합니다. |
| `run_flow`가 `while a capture is open, type with type_text`와 함께 입력을 거부함 | 캡처 중에는 `type_text`로 입력하세요. 편집한 플로우를 재생하려면 먼저 `capture: false`로 캡처를 종료하세요. |
| `press_key`가 `while a capture is open, only keys that type no character are pressed`와 함께 키를 거부함 | 문자는 `type_text`로 입력하세요. |

## 관련 문서 {#related}

- [MCP 서버](/ko/ai-agents/mcp-server): 설치, AI 에이전트 연결과 도구를 안내합니다.
- [Flow Capture](/ko/testing/flow-capture): 팀원이 대시보드에서 직접 수행한 단계를 플로우로 저장하는 방법을 안내합니다.
- [플로우 레퍼런스](/ko/automation/flows): 플로우 파일 형식, `tapflow flow run`과 시크릿을 안내합니다.
- [플로우 실행 기록 (Flow Runs)](/ko/automation/runs): CI에서 실행한 플로우의 결과를 안내합니다.
