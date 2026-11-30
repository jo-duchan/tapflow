---
title: AI 에이전트 Flow Capture
description: AI 에이전트가 MCP로 기기에서 진행한 테스트를 플로우로 저장합니다. MCP 서버가 AI 에이전트의 탭과 텍스트 입력을 기록합니다. capture_flow는 CI와 같이 기기를 초기화하고 플로우를 재생한 뒤 통과한 경우에만 반환합니다.
status: experimental
---

# AI 에이전트 Flow Capture

AI 에이전트 Flow Capture를 사용하면 Claude Code 같은 AI 에이전트가 기기에서 진행한 테스트를 플로우로 저장할 수 있습니다. CI는 저장한 플로우를 회귀 테스트로 실행할 수 있습니다.

tapflow는 플로우를 반환하기 전에 `tapflow flow run`과 같은 방식으로 기기를 초기화하고 AI 모델 없이 플로우를 재생합니다. 재생을 통과한 플로우만 반환합니다. 통과했다면 모든 단계를 수행할 수 있었고 AI 에이전트가 확인하도록 선택한 요소가 나타났다는 뜻입니다. 기대 조건이 없는 플로우는 각 단계를 수행할 수 있었는지만 확인하며 헤더 주석에도 그렇게 표시합니다.

팀원이 대시보드에서 사용하는 [Flow Capture](/ko/testing/flow-capture)를 확장해 [MCP 서버](/ko/ai-agents/mcp-server)로 작업하는 AI 에이전트도 사용할 수 있습니다.

## 사용 방법 {#how-to-use}

AI 에이전트에게 "로그인 화면을 테스트하고 그 테스트를 플로우로 저장해 줘"와 같이 요청하세요. 요청을 받으면 AI 에이전트가 `get_testing_guide`에서 배운 순서대로 도구를 호출합니다. 아래는 AI 에이전트가 하는 일을 순서대로 정리한 것입니다. 이 순서를 보며 작업을 따라가고, 호출이 거부되면 무엇을 바꿀지 알려 줄 수 있습니다.

```text
connect_device (capture: true) → 캡처 열기
install_app / launch_app       → 앱 설치 및 실행 (캡처 중 한 번은 실행해야 함)
query_ui_tree, tap, type_text  → 테스트 진행 (모두 기록됨)
list_captured_steps            → 번호가 매겨진 단계와 각 단계에서 기대할 수 있는 요소 확인
capture_flow                   → 기기 초기화, 선택한 단계 재생, 통과하면 YAML 받기
```

::: warning 검증 시 기기가 초기화됩니다
`capture_flow`는 재생하기 전에 검증할 기기를 초기화합니다. iOS에서는 기기에 있는 모든 앱의 키체인, 개인정보 권한, 클립보드, 위치가 초기화되므로 다른 앱에서 로그아웃됩니다. 다른 앱의 로그인 상태를 유지하지 않아도 되는 기기를 AI 에이전트가 사용하도록 하세요([제한 사항](#limits)).
:::

### 1. 캡처 열기 {#start}

AI 에이전트가 `connect_device`에 `capture: true`를 전달해야만 캡처가 열리며 그 세션을 기록합니다. 결과의 `capture.observing`은 좌표로 탭했을 때 어떤 요소를 탭했는지 기기가 보고하는지 나타냅니다. 기기가 보고하면 좌표 대신 그 요소를 탭한 것으로 저장할 수 있습니다([단계의 이름을 정하는 방법](#how-steps-are-named)). 보고하지 않으면 `capture.note`에 이유가 표시됩니다.

- MCP 서버 하나에 캡처 하나를 유지합니다. 새 캡처를 열면 이전 캡처는 어느 기기의 것이든 삭제됩니다.
- AI 에이전트는 캡처 중에 앱을 최소 한 번 실행해야 합니다. `launch_app`으로 실행하거나 `run_flow`의 `launchApp` 단계에서 전달받은 `buildId`를 실행하면 됩니다. 설치만 한 것은 실행으로 치지 않습니다. 모든 플로우는 앱 실행으로 시작하므로 빌드를 실행하지 않았다면 `capture_flow`가 요청을 거부합니다.

### 2. 테스트 진행 {#walk-the-path}

캡처가 열려 있는 동안 MCP 서버가 그 세션에서 AI 에이전트가 하는 일을 기록합니다.

- `element`를 지정한 `tap`은 AI 에이전트가 지정한 셀렉터와 함께 기록합니다.
- 좌표로 실행한 `tap`은 좌표와 기기가 보고한 탭 대상 요소를 기록합니다. `swipe`는 시작점과 끝점을 기록합니다.
- `type_text`로 입력한 텍스트, `query_ui_tree`로 읽은 화면, 키, 버튼, 앱 실행을 기록합니다. 설치는 기록하지 않습니다.
- `run_flow`의 단계는 AI 에이전트가 직접 작성한 단계의 한 블록으로 기록합니다.

캡처가 열려 있는 동안에는 입력하는 내용이 비밀번호일 수 있으므로 텍스트 입력 도구가 캡처 세션에서 다르게 동작합니다.

- `type_text`는 텍스트를 반환하지 않습니다. 대신 텍스트의 길이, 입력한 필드(`into`), 필드가 텍스트를 숨기는지 여부(`secure`)를 반환합니다. `into`는 필드의 식별자이며 식별자가 없으면 `(no id)`, 포커스된 필드가 하나가 아니면 `null`입니다. `type_text`는 필드를 찾으려고 입력 직전에 직접 화면을 읽습니다. 화면을 읽지 못하면 결과에 `into`가 없습니다.
- `run_flow`는 `inputText` 단계가 있는 플로우를 실행하지 않습니다. 캡처에서 비밀번호와 일반 텍스트를 구분할 수 있도록 `type_text`로 입력해야 합니다.
- `press_key`와 `run_flow`의 `pressKey`에는 문자를 입력하지 않는 키만 사용할 수 있습니다. `Enter`, `Return`, `Backspace`, `Delete`, `Escape`, `Tab`, 화살표 키, `Home`, `End`, `PageUp`, `PageDown`이 여기에 속합니다.

### 3. 단계 선택 {#choose-steps}

`list_captured_steps`는 기록된 단계에 1부터 번호를 붙여 보여 줍니다. 각 단계에는 다음 정보가 있습니다.

- `step`: 플로우에 들어가는 단계의 형태
- `origin`: 단계의 이름을 정한 기준
- `fragile`: 요소가 아닌 위치로 재생하는 이유
- `expect`: 단계가 끝난 뒤 확인할 수 있는 요소

기대 조건은 단계가 끝난 뒤 화면에 있어야 하는 요소입니다. 재생할 때 기대 조건을 확인해 단계가 무언가를 했는지 증명합니다. 따라서 `expect`는 단계가 화면에 새로 표시한 요소를 제시하고 이미 표시되어 있던 요소는 `alreadyShown`에 개수만 표시합니다. 단계가 새로 표시한 요소가 없으면 대신 화면의 모든 요소를 제시하고 각각 `before`로 표시합니다. 이 요소도 선택할 수 있지만 단계가 시작하기 전부터 있던 요소로는 아무것도 증명할 수 없습니다. 모든 기대 조건이 `before`로 표시된 플로우는 기대 조건이 없는 것으로 간주하며 [헤더 주석](#header-comment)에 경고를 남깁니다.

이어서 AI 에이전트가 단계와 기대 조건을 선택해 `capture_flow`를 호출합니다. YAML을 받는 인자는 없으므로 플로우의 모든 단계는 AI 에이전트가 수행했거나 기기가 관찰한 단계입니다.

| 인자 | 의미 |
|---|---|
| `sessionId` | 검증할 세션입니다. 캡처 세션이나 같은 플랫폼의 다른 기기 세션을 지정합니다. |
| `name` | 플로우의 이름입니다. |
| `from`, `to` | 포함할 단계의 번호 범위입니다. 생략하면 전체 단계를 포함합니다. |
| `drop` | 제외할 단계의 번호입니다. |
| `expect` | 단계가 끝난 뒤 확인할 요소입니다. `{ step, candidate }`로 지정하며 `candidate`는 `list_captured_steps`가 보여 준 후보입니다. |
| `secrets` | 시크릿으로 취급할 단계의 이름입니다. `{ step, name }`으로 지정하며 이름의 예로 `APP_PASSWORD`가 있습니다. |

### 4. 검증 {#verify}

검증은 `capture_flow`가 실행하는 재생입니다. 선택한 단계로 플로우를 만들고 `tapflow flow run`이 실행 전에 하는 방식으로 기기를 초기화한 뒤([Flow Capture의 초기화](/ko/testing/flow-capture#range)) CI와 같은 엔진으로 플로우를 재생합니다. 재생에 도달한 호출은 각각 한 번의 시도로 헤더 주석에 기록합니다. 재생 전에 거부된 호출은 이유와 관계없이 시도로 세지 않습니다.

- 재생을 통과하면 결과에 `verified: true`와 함께 YAML(`yaml`), 헤더 주석의 내용(`notes`)을 반환합니다.
- 재생에 실패하면 YAML은 없습니다. 결과에 `verified: false`와 다음 정보가 들어갑니다.
  - `failedStep`: `list_captured_steps`에서 실패한 단계의 번호입니다. 시작 부분에 추가된 `clearState`나 `launchApp`이 실패했다면 표시하지 않습니다.
  - 실패 메시지와 종류(`failureKind`)
  - `suggestions`: 탭할 요소를 찾지 못했을 때 표시합니다. 그 화면에서 요소를 찾을 수 있었던 셀렉터입니다.
- 검증 중에 기기로 보낸 입력은 캡처에 기록하지 않습니다.
- 기기의 tapflow 에이전트가 오래되어 실행 시 사용하는 방식으로 초기화할 수 없다면 재생 전에 앱 데이터만 지웁니다. 결과의 `resetNote`에 이 사실을 표시합니다.

실패해도 캡처는 유지되므로 AI 에이전트가 두 가지 방법으로 다시 시도할 수 있습니다. 실패한 단계를 제외하고 다시 검증할 수 있습니다. 단계를 제외하면 그 단계에서 한 일도 빠지므로 잘못 탭한 경우처럼 테스트에 필요 없는 단계에 적합합니다. 또는 단계를 다시 수행할 수 있습니다. 검증에서 기기를 초기화했으므로 앱 실행부터 다시 합니다. 새 단계에는 기존 단계 다음 번호가 붙으므로 `from`과 `to`로 새 단계를 고릅니다. 헤더 주석에는 실패한 단계를 제외했다고 기록하므로 플로우를 리뷰할 때 확인할 수 있습니다.

### 5. 플로우 저장 {#save}

플로우는 tapflow의 YAML 형식으로 작성한 UI 테스트입니다. 형식은 [플로우 레퍼런스](/ko/automation/flows)를 참고하세요. YAML을 앱 저장소에 저장하세요. AI 에이전트에게 파일을 작성하도록 요청하거나 답변에서 복사할 수 있습니다. 예를 들어 `.tapflow/flows/<name>.yaml`로 저장하고 CI 작업에 `tapflow flow run`을 추가하세요([CI에서 플로우 실행](/ko/automation/ci)). YAML은 이미 재생을 통과한 상태입니다. 변경하려면 [캡처한 플로우 수정](#edit-a-captured-flow)을 따라 다시 확인하세요. 시크릿이 있는 플로우를 실행할 때는 `--secret`으로 값을 전달합니다([시크릿](#secrets)).

## 헤더 주석 읽기 {#header-comment}

`capture_flow`가 반환한 YAML은 맨 위 주석에 출처와 제외한 내용을 기록합니다. AI 에이전트의 답변이 없어도 파일을 리뷰하면서 확인할 수 있습니다.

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
| `Captured from an AI agent's session over MCP, verified on try N: M steps recorded.` | 몇 번째 검증을 통과했는지와 기록한 단계의 수입니다. |
| `Outside the range (a–b): ...` | 선택한 범위 밖의 단계입니다. |
| `Left out by the agent: ...` | AI 에이전트가 제외한 단계입니다. |
| `Left out after they failed in an earlier Verify (dropped-after-verify-failure): ...` | 이전 검증에서 실패한 뒤 제외한 단계입니다. |
| `Fragile: #N reason` | 요소 대신 화면 위치로 재생하는 단계와 그 이유입니다. |
| `Not named by an element whose name holds a typed secret: ...` | 시크릿 값을 표시하는 요소 대신 다른 방식으로 이름을 정한 단계입니다. |
| `Left out, a step holding a typed secret: ...` | 시크릿 값이 들어 있어 제외한 단계입니다. |
| `The touch was seen to hit another element than the agent named: ...` | 기기가 관찰한 터치 대상이 AI 에이전트가 지정한 요소와 달랐고 터치 전에 읽은 화면에서 두 요소를 각각 하나씩 찾았습니다. 보이지 않는 오버레이가 요소를 가리고 있을 수 있습니다. |
| `Written by the agent (run_flow), not observed: N blocks` | AI 에이전트가 `run_flow`로 직접 작성한 단계 블록의 수입니다. |
| `Warning: no expectation — the flow checks only that each step could be done` | 기대 조건이 없으므로 플로우는 각 단계를 수행할 수 있었는지만 확인합니다. |
| `Warning: N of M steps left out` | 세 단계 이상 또는 동작을 수행하는 단계의 최소 절반을 제외했습니다. |

이 주석은 리뷰할 때 사용합니다. 플로우를 실행할 때는 주석을 무시합니다.

플로우는 앱의 `clearState`로 시작합니다. 선택한 단계가 `launchApp`으로 시작하지 않으면 `clearState` 다음에 `launchApp`을 추가합니다. `run_flow`와 `tapflow flow run --no-reset`은 아무것도 초기화하지 않으므로 `clearState`를 사용해 어떤 방법으로 실행하든 플로우가 같은 상태에서 시작하도록 합니다. 플로우에는 빌드의 bundle ID가 `appId`로 들어갑니다. 따라서 bundle ID가 다른 빌드에서는 잘못된 앱을 초기화하는 대신 플로우를 건너뜁니다.

## 시크릿 {#secrets}

시크릿으로 취급하는 텍스트는 플로우 파일에 쓰지 않습니다. 플로우에는 `inputText: { secret: NAME }` 단계만 남으며 `tapflow flow run`을 실행할 때 `--secret NAME`으로 값을 전달합니다([플로우 레퍼런스의 시크릿](/ko/automation/flows#secrets)).

- `capture_flow`의 `secrets`로 이름을 정합니다. 이름을 지정하지 않으면 필드가 텍스트를 숨긴다고 보고한 경우 `PASSWORD`, 그렇지 않으면 `SECRET`을 사용합니다. 두 번째 시크릿에는 `PASSWORD_2` 또는 `SECRET_2`를 사용하는 식으로 이름을 붙입니다.
- 이름은 문자나 `_`로 시작하며 문자, 숫자, `_`만 포함합니다. 이름 하나에는 값 하나가 대응하므로 서로 다른 값을 입력한 두 단계에 같은 이름을 지정하면 거부됩니다.
- 시크릿 값은 검증에만 사용하며 YAML과 AI 에이전트가 받는 결과 어디에도 들어가지 않습니다.
- 화면에 시크릿 값을 표시하는 요소는 기대 조건으로 제시하지 않고 탭의 이름을 정할 때도 사용하지 않습니다. 방금 입력한 토큰을 표시하는 Copy 버튼이 그런 예입니다. 이런 단계는 다른 방식으로 이름을 정하거나 제외하며 헤더 주석에 그 내용을 표시합니다.

## 캡처한 플로우 수정 {#edit-a-captured-flow}

탭과 텍스트 입력으로 캡처할 수 없는 내용을 추가하거나 CI에서 실패한 플로우를 고치려면 YAML을 직접 수정합니다. 예를 들어 사라져야 할 스피너나 오류에 `assertNotVisible`을 추가하거나 느린 단계에 `timeout`을 추가할 수 있습니다. 직접 수정하거나 AI 에이전트에게 요청한 뒤 AI 에이전트가 확인합니다.

1. AI 에이전트가 `connect_device`에 `capture: false`를 전달해 캡처를 종료합니다. 캡처가 열려 있는 동안에는 캡처 세션에서 `run_flow`가 텍스트 입력 단계를 실행하지 않습니다.
2. 직접 또는 AI 에이전트가 YAML을 수정합니다.
3. AI 에이전트가 `run_flow`로 두 번 재생합니다. 두 번 모두 통과한 경우에만 플로우를 유지합니다.

`run_flow`에는 시크릿을 전달할 수 없으므로 시크릿을 입력하는 플로우는 이 방식으로 재생할 수 없습니다. 그런 플로우는 수정하는 대신 다시 캡처하세요.

## 단계의 이름을 정하는 방법 {#how-steps-are-named}

단계의 이름은 재생할 때 단계를 찾는 기준으로 요소의 셀렉터나 화면 위치입니다. 각 단계는 수행 당시 알려진 정보를 기준으로 이름을 정합니다. 이름을 찾으려고 미리 재생하지는 않습니다.

1. **요소 탭**은 AI 에이전트가 지정한 셀렉터를 사용합니다. 기기가 다른 요소를 터치했다고 보고하고 터치 전에 읽은 화면에서 두 요소를 각각 정확히 하나씩 찾으면 셀렉터를 유지하고 헤더 주석에 그 내용을 표시합니다.
2. **좌표 탭**은 탭 직전에 읽은 화면에서 기기가 보고한 요소를 정확히 하나 찾을 수 있고 그 요소의 중심을 탭하면 그 요소에 닿을 때 그 요소를 사용합니다. 탭 전에 화면을 읽지 않았다면 이 확인 없이 그 요소를 사용합니다.
3. 그 밖의 경우에는 탭 직전에 읽은 화면에서 해당 좌표에 있는 요소를 사용합니다. 단, 기기가 터치 대상을 소프트 키보드, 웹 뷰, Flutter 뷰로 보고한 경우는 제외합니다.
4. 그래도 찾지 못하면 화면 위치를 유지하고 `fragile`로 표시합니다. 위치 단계가 있는 플로우에는 기기가 보고한 경우 캡처 화면의 크기가 `viewport`로 들어갑니다. 크기가 다른 기기에서는 실행 전에 요청을 거부합니다.

스와이프가 화면 중앙을 가로지르는 직선이었고 화면도 함께 스크롤되었으며 다음에 탭한 요소가 스와이프 전에 화면에 없었다면 `scroll { until }`로 바뀝니다. 이 단계는 거리와 관계없이 재생됩니다. 스와이프를 시작한 목록을 가로지르는 경우(세로 목록에서 가로로 스와이프한 경우)와 그 밖의 스와이프는 위치 단계로 유지합니다.

`type_text`가 입력 직전에 직접 화면을 읽어 포커스된 필드 하나를 찾고 그 필드가 텍스트를 숨기지 않는 경우(`secure: false`)에만 입력한 텍스트를 그대로 플로우에 씁니다. 화면을 읽지 못했거나 포커스된 필드가 하나가 아니거나 필드가 텍스트를 숨기면 시크릿으로 취급합니다. 텍스트에 Tab이나 Return이 들어 있거나 캡처의 다른 곳에서 시크릿으로 입력한 값이 들어 있는 경우에도 시크릿으로 취급합니다. AI 에이전트가 입력 전에 필드를 탭하면 화면을 읽을 때 포커스된 필드를 찾으므로 일반 텍스트를 그대로 유지할 수 있습니다.

## 플랫폼 지원 {#platform-support}

좌표 탭의 대상 요소를 기기가 보고하는 기능(관찰)에는 0.34 이상의 릴레이와 tapflow 에이전트가 필요합니다. 이 기능이 없으면 `connect_device`의 `capture.observing`은 `false`이며 좌표 탭은 탭 직전에 읽은 화면을 기준으로 이름을 정하거나 위치로 유지합니다.

| | iOS | Android |
|---|---|---|
| 캡처와 검증 | 지원합니다. | 지원합니다. |
| 좌표 탭 관찰 | 캡처를 열 때부터 관찰합니다. 탭한 요소의 이름은 그 이후에 시작한 앱 프로세스에서만 정합니다. | 에뮬레이터의 gRPC 경로로 보낸 탭을 관찰합니다. 에뮬레이터에서 마지막으로 설치하거나 실행한 앱에서 관찰합니다. adb 대체 경로로 보낸 터치는 관찰하지 않습니다. |

iOS 앱은 시작할 때 접근성 설정을 읽으므로 캡처를 열기 전부터 실행 중이던 앱에서는 탭한 요소를 보고하지 않습니다. 이런 탭의 이름을 정하려면 AI 에이전트가 캡처를 연 뒤 앱을 다시 설치하거나 `launch_app`에 실행 인자를 전달해 다시 실행합니다. 관찰하지 못한 탭도 탭 전에 읽은 화면을 기준으로 이름을 정할 수 있으며 어느 경우든 검증은 초기화한 기기에서 시작합니다.

## 제한 사항 {#limits}

- 캡처는 MCP 서버 프로세스의 메모리에만 존재하며 디스크나 로그에 기록하지 않습니다. 릴레이에도 저장하지 않습니다.
- AI 에이전트가 기기를 사용하고 있는 동안 캡처가 유지됩니다. `disconnect_device`로 기기를 놓은 지 한 시간이 지나면 캡처가 삭제됩니다. 그 한 시간 안에 AI 에이전트가 같은 기기에 다시 연결하면 다음 `disconnect_device`부터 한 시간을 다시 셉니다. 새 캡처를 열거나 `capture: false`로 캡처를 종료하거나 MCP 서버 프로세스가 끝나도 삭제됩니다.
- 검증할 때는 실행 시 사용하는 방식으로 기기를 초기화합니다. [Flow Capture의 초기화](/ko/testing/flow-capture#range)에서 플랫폼마다 지우는 항목을 확인할 수 있으며 [사용 방법](#how-to-use)의 경고에는 iOS에서 다른 앱에 미치는 영향을 설명합니다. 검증의 초기화는 오프라인으로 전환한 기기를 다시 온라인으로 바꾸고 iOS에서는 키보드도 첫 번째 언어로 되돌립니다.
- Android에서 관찰 중에는 기기가 AI 에이전트가 탭한 대상을 확인한 뒤에만 탭을 뗍니다. 최대 0.25초가 걸립니다. 사람이 탭하거나 드래그하거나 빠르게 밀 때는 지연이 없습니다.
- 탭과 텍스트 입력을 캡처해 만든 단계에는 `assertNotVisible`과 `timeout`이 없습니다. `run_flow`의 단계는 작성한 그대로 유지하므로 AI 에이전트가 이 항목을 넣어 작성했다면 그대로 남습니다. 다른 곳에 추가하려면 [캡처한 플로우 수정](#edit-a-captured-flow)을 따르세요.
- 실행 인자를 전달해 앱을 실행했더라도 플로우의 `launchApp`에는 인자가 들어가지 않습니다. `list_captured_steps`에 이 사실을 표시합니다.

## 문제 해결 {#troubleshooting}

| 증상 | 원인과 해결 방법 |
|---|---|
| `no capture is open — connect_device with capture: true, then use the device` | 열린 캡처가 없습니다. 캡처를 열지 않았거나 기기를 놓은 지 한 시간이 지났거나 새 캡처 또는 `capture: false`로 캡처가 삭제되었거나 MCP 서버가 재시작했을 수 있습니다. 캡처를 열고 테스트를 다시 진행하세요. |
| `the flow launches the app, and no build was launched while capturing` | 캡처 중에 앱을 실행하지 않았습니다. `launch_app`으로 앱을 실행한 뒤 다시 검증하세요. |
| `cannot reset the app of build ... so it was not verified` | 릴레이가 빌드의 bundle ID를 제공하지 못해 앱을 초기화할 수 없었습니다. 초기화 없이 통과한 플로우는 CI에서 실패할 수 있으므로 검증하지 않습니다. `list_builds`로 실행한 빌드가 릴레이에 남아 있는지 확인한 뒤 다시 검증하세요. |
| `the device's reset failed for ..., so the flow was not verified` | 초기화의 일부가 실패했습니다. 다시 시도하거나 기기를 재부팅하세요. |
| `verified: false`와 `refused: [...]` | 선택한 내용에 문제가 있습니다. `bad-range`는 범위가 목록 밖인 경우, `out-of-range`는 해당 번호의 단계가 없는 경우, `failed-block`은 `run_flow`가 실패한 지점 뒤의 단계인 경우입니다. `no-candidate`는 제시되지 않았거나 제외한 단계에 있는 기대 조건, `not-secret`은 시크릿으로 취급하지 않는 단계에 지정한 이름, `bad-secret-name`은 이름 규칙을 어긴 이름, `secret-name-taken`은 두 값에 지정한 하나의 이름, `nothing-done`은 앱 실행 외에 한 일이 없는 경우입니다. 선택을 바꾸고 `capture_flow`를 다시 호출하세요. |
| `run_flow`가 `while a capture is open, type with type_text`와 함께 요청을 거부함 | 캡처 중에는 `type_text`로 입력하세요. 수정한 플로우를 재생하려면 먼저 `capture: false`로 캡처를 종료하세요. |
| `press_key`가 `while a capture is open, only keys that type no character are pressed`와 함께 요청을 거부함 | 문자는 `type_text`로 입력하세요. |

## 관련 문서 {#related}

- [MCP 서버](/ko/ai-agents/mcp-server): MCP 서버 설치와 AI 에이전트 연결, 도구를 안내합니다.
- [Flow Capture](/ko/testing/flow-capture): 팀원이 대시보드에서 직접 수행한 단계를 플로우로 저장하는 방법을 안내합니다.
- [플로우 레퍼런스](/ko/automation/flows): 플로우 파일 형식과 `tapflow flow run`, 시크릿을 안내합니다.
- [플로우 실행 기록 (Flow Runs)](/ko/automation/runs): CI에서 실행한 플로우의 결과를 안내합니다.
