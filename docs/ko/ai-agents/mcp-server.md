---
title: MCP 서버
description: "@tapflowio/mcp-server를 설치하고 AI 에이전트를 연결합니다. AI 에이전트가 조작 중인 기기를 실시간으로 볼 수 있는 링크를 알려줍니다."
status: experimental
---

# MCP 서버

`@tapflowio/mcp-server`를 사용하면 Claude Code나 Codex 같은 AI 에이전트가 팀이 tapflow로 실행하는 iOS 시뮬레이터와 Android 에뮬레이터를 사용할 수 있습니다. 기기를 부팅하고 빌드를 설치하며 화면을 읽고 탭과 텍스트를 입력할 수 있습니다. 이 기기는 팀원이 대시보드의 QA 세션에서 사용하는 기기와 같습니다.

AI 에이전트에게 화면을 테스트하거나 [확인한 경로를 플로우로 저장](/ko/ai-agents/agent-flow-capture)하거나 [CI에서 실패한 플로우를 수정](#fix-a-failed-run)해 달라고 요청할 수 있습니다. AI 에이전트는 외부 도구를 호출할 때 쓰는 [Model Context Protocol(MCP)](https://modelcontextprotocol.io)로 기기에 접속합니다.

AI 에이전트를 사용하는 사람이 자신의 컴퓨터에서 설정합니다. MCP 서버를 설치한 다음 AI 에이전트에 서버를 등록하면서 토큰과 릴레이 주소를 넣습니다. 릴레이는 대시보드가 실행되는 tapflow 서버입니다. 그 컴퓨터에서 릴레이에 접속할 수 있다면 릴레이에서는 아무것도 바꿀 필요가 없습니다. 다른 머신에서 실행되는 릴레이는 [외부 접속](/ko/operate/external-access)을 참고하세요.

<a id="when-to-use-this"></a>
<a id="이럴-때-쓰세요"></a>

## 연결 방식 {#연결-구조}

```text
AI 에이전트 (Claude Code 등)
    ↓  MCP 프로토콜 (stdio)
@tapflowio/mcp-server
    ↓  WebSocket + REST
tapflow 릴레이
    ↓  WebSocket
tapflow 에이전트 (iOS · Android)
```

MCP 서버는 AI 에이전트가 실행되는 컴퓨터에서 로컬 프로세스로 실행되며 직접 호스팅하는 릴레이와 통신합니다. 릴레이는 요청을 맨 아래에 있는 tapflow 에이전트로 전달합니다. 에이전트는 시뮬레이터와 에뮬레이터를 실행하는 프로세스입니다. Mac에서 실행합니다. Windows에서는 Android 에뮬레이터만 실행합니다. 이 섹션의 문서에서 "에이전트"라고만 쓰면 항상 이 프로세스를 뜻합니다.

AI 에이전트가 MCP 서버에서 읽는 내용은 스크린샷과 UI 트리를 포함해 AI 에이전트의 컨텍스트에 들어가며 AI 에이전트가 사용하는 모델에도 전달됩니다. Claude Code나 Codex의 모델 같은 호스팅 모델을 쓰면 이 내용이 네트워크 밖으로 나갑니다. 네트워크 안에 남겨야 하는 데이터로는 테스트하지 마세요.

## 사전 조건

- AI 에이전트가 실행되는 컴퓨터에서 접속할 수 있는 tapflow 릴레이가 필요합니다.
- 대시보드의 **Settings → Tokens → New token**에서 만든 API 유형 **개인 액세스 토큰(PAT)** (`view, builds:write`)이 필요합니다. Tokens 페이지는 Admin, Developer, QA에게 표시됩니다.

## 설치

```sh
npm install -g @tapflowio/mcp-server
```

## 설정

### Claude Code

`claude mcp add` 명령으로 tapflow를 등록합니다.

```sh
claude mcp add tapflow --scope project \
  --env TAPFLOW_RELAY_URL=ws://localhost:4000 \
  --env TAPFLOW_TOKEN=tflw_pat_your_token_here \
  -- tapflow-mcp
```

`--scope project`는 설정을 `.mcp.json`에 저장하므로 팀 전체가 설정을 공유합니다. 혼자서만 사용하려면 `--scope local`을 쓰세요. 기본값도 `--scope local`입니다. `.mcp.json`에 쓴 토큰은 저장소를 가진 모든 사람과 공유됩니다. 토큰을 공유하지 않으려면 `TAPFLOW_TOKEN`을 빼고 [파일에 토큰을 저장](#token-file)하세요.

릴레이가 다른 머신에 있다면 URL을 바꿉니다.

```sh
claude mcp add tapflow --scope project \
  --env TAPFLOW_RELAY_URL=wss://your-relay.example.com \
  --env TAPFLOW_TOKEN=tflw_pat_your_token_here \
  -- tapflow-mcp
```

### 다른 MCP 클라이언트(Cursor, VS Code, Codex)

MCP를 지원하는 클라이언트라면 tapflow를 사용할 수 있습니다. 클라이언트의 MCP 설정에 다음 내용을 추가하세요. 설정 파일의 위치와 `mcpServers` 구조를 사용하는지는 각 클라이언트의 문서에서 확인할 수 있습니다.

```json
{
  "mcpServers": {
    "tapflow": {
      "command": "tapflow-mcp",
      "env": {
        "TAPFLOW_RELAY_URL": "ws://localhost:4000",
        "TAPFLOW_TOKEN": "tflw_pat_your_token_here"
      }
    }
  }
}
```

## 환경 변수

| 변수 | 설명 | 기본값 |
|----------|-------------|---------|
| `TAPFLOW_RELAY_URL` | 릴레이 WebSocket URL | `ws://localhost:4000` |
| `TAPFLOW_TOKEN` | **Settings → Tokens**에서 만든 API 유형 PAT(`view, builds:write`)입니다. 비워 두거나 생략하면 [토큰 파일](#token-file)을 읽습니다 | (없음) |
| `TAPFLOW_TOKEN_FILE` | 토큰 파일 경로 | `~/.config/tapflow/credentials.json` |

## 파일에 토큰 저장 {#token-file}

`TAPFLOW_TOKEN`이 없으면 MCP 서버가 파일에서 토큰을 읽으므로 MCP 등록 설정과 저장소에 토큰을 넣지 않아도 됩니다. `tapflow token set`을 사용하면 가장 간단하게 토큰을 저장할 수 있습니다. 이 명령은 먼저 릴레이에서 토큰을 확인한 다음 파일에 씁니다. `tapflow` CLI가 없는 컴퓨터에서는 아래 형식으로 파일을 직접 작성하세요.

```json
{
  "version": 1,
  "relays": {
    "http://localhost:4000": { "token": "tflw_pat_your_token_here" }
  }
}
```

- 파일은 `~/.config/tapflow/credentials.json`에 있습니다. `XDG_CONFIG_HOME`을 설정했다면 그 아래의 `tapflow/credentials.json`에 있으며 `TAPFLOW_TOKEN_FILE`을 설정했다면 그 경로에 있습니다. 파일은 릴레이 호스트가 아니라 MCP 서버를 실행하는 컴퓨터에 둡니다.
- 릴레이마다 토큰이 따로 있으며 릴레이 주소의 origin을 키로 사용합니다. `ws://`는 `http://`로, `wss://`는 `https://`로 쓰세요. `localhost`, `127.0.0.1`, `[::1]`은 하나의 항목을 공유하며 `http://localhost:<port>`로 씁니다.
- 파일에 토큰이 들어 있으므로 본인만 읽을 수 있도록 모드를 `600`으로 유지하세요. 다른 사용자가 파일을 읽을 수 있으면 MCP 서버가 경고합니다. Windows에서는 확인하지 않습니다.

`TAPFLOW_TOKEN`을 설정하면 파일보다 우선하며 파일의 토큰으로 바뀌지 않습니다. 등록된 `TAPFLOW_TOKEN`을 파일로 옮기려면 MCP 등록 설정에서 제거하세요.

토큰을 교체하려면 파일에 새 토큰을 쓰면 됩니다. 다시 등록하거나 재시작할 필요는 없습니다. 릴레이가 요청을 거부했을 때 파일에 다른 토큰이 들어 있으면 MCP 서버가 요청을 한 번 다시 시도합니다. 토큰이 폐기되면 릴레이가 즉시 연결을 끊습니다. 그다음 도구를 호출하면 MCP 서버가 파일을 읽은 뒤 토큰이 바뀌어 있으면 다시 연결합니다. 릴레이가 기존 연결이 사용하던 세션을 해제하므로 AI 에이전트는 `connect_device`를 다시 호출합니다.

::: details 릴레이 호스트에서 토큰 없이 사용
<a id="without-a-token"></a>

릴레이 호스트에서 MCP 서버를 릴레이 자체 포트에 직접 연결하면 토큰 없이 서버를 시작하고 입력을 보낼 수 있지만 화면은 읽을 수 없습니다. HTTP로 읽는 도구에는 토큰이 필요합니다. `screenshot`, `query_ui_tree`, `element`를 쓰는 `tap`, 요소를 찾는 `run_flow` 단계, `capture_flow`, `list_builds`, `list_runs`, `get_run`이 여기에 해당합니다. 캡처가 열려 있는 동안에는 `type_text`도 HTTP로 화면을 읽으며 토큰이 없으면 입력한 텍스트를 시크릿으로 취급합니다. 그러므로 릴레이 호스트에서도 [일반적인 작업 순서](#일반적인-워크플로우)에는 토큰이 필요합니다.

터널을 통하거나 컨테이너에서 접속하는 경우를 비롯해 다른 모든 곳에서는 주소가 `localhost`여도 릴레이가 토큰 없는 연결을 거부합니다. MCP 서버의 첫 요청에서 연결이 거부되면 서버가 종료됩니다. 오류에는 연결을 거부한 릴레이, 토큰의 출처와 해결 방법이 표시됩니다.
:::

## 일반적인 작업 순서 {#일반적인-워크플로우}

MCP 서버를 등록한 뒤 AI 에이전트에게 "로그인 화면을 테스트해 줘"처럼 요청하세요. AI 에이전트는 릴레이에서 기기 하나를 다루는 단위인 세션에서 작업합니다. AI 에이전트는 `connect_device`로 세션에 참여해 기기를 조작하고 `disconnect_device`로 세션에서 나와 기기를 놓아 줍니다. AI 에이전트는 보통 다음 순서로 도구를 호출합니다.

```text
get_testing_guide  → 테스트 범위와 보고 방법 읽기 (테스트 전에 한 번)
list_devices       → 사용 가능한 기기와 sessionId 가져오기
connect_device     → 세션에 참여하고 사용자에게 지켜보기 링크 전달
boot_device        → 기기가 준비될 때까지 대기 (이미 부팅됐다면 생략)
install_app        → 빌드 설치
launch_app         → 앱 실행
query_ui_tree      → 화면 읽기 (시각적 확인이 필요할 때만 screenshot 사용)
tap / swipe / ...  → 조작
query_ui_tree      → 결과 확인 → 반복
disconnect_device  → 세션을 종료하고 다른 사람이 쓸 수 있도록 기기 해제
```

`list_devices`가 기기의 상태를 이미 `"status": "booted"`로 반환하면 AI 에이전트는 `boot_device`를 생략합니다. 경로를 플로우로 저장하려면 AI 에이전트가 먼저 `connect_device`에 `capture: true`를 전달해 캡처를 엽니다. 그다음 경로를 따라 조작하고 `disconnect_device` 전에 `list_captured_steps`와 `capture_flow`를 호출합니다. [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)를 참고하세요.

## AI 에이전트가 받는 지침 {#agent-guidance}

MCP 서버가 AI 에이전트에게 테스트 방법을 알려주므로 "로그인 화면을 테스트해 줘"처럼 짧게 요청해도 됩니다. 지침은 사용자가 각 사례를 나열하지 않아도 입력, 화면 상태, 탐색과 앱의 생명주기를 다루도록 안내합니다. 지침은 두 부분으로 나뉩니다.

- **서버 지침**은 AI 에이전트가 연결할 때 한 번 전달됩니다. 도구 호출 순서, 스크린샷 대신 `query_ui_tree`로 화면을 읽을 것, 작업을 마치면 기기를 해제할 것, 부팅 거부나 확인되지 않은 입력의 의미를 담고 있습니다.
- <strong>`get_testing_guide`</strong>는 AI 에이전트가 테스트 전에 호출하는 도구입니다. 다룰 사례, 이 도구들로 테스트할 수 없는 항목, 발견한 문제를 버그라고 판단하기 전에 확인하는 방법, 검증된 경로를 플로우로 저장하는 방법과 보고 형식을 담고 있습니다.

::: details 지침을 받는 클라이언트와 지침의 크기
MCP 서버 지침을 지원하는 클라이언트는 지침을 AI 에이전트의 컨텍스트에 추가합니다. Claude Code와 VS Code가 지원하며 Gemini CLI는 신뢰할 수 있는 폴더에서 지원합니다. Codex는 지침의 처음 512자만 tapflow 도구의 설명으로 읽습니다. 그래서 tapflow는 가장 중요한 규칙을 지침 맨 앞에 둡니다. 지침을 전혀 받지 않는 클라이언트를 위해 `connect_device`의 설명에도 가장 중요한 규칙 두 가지가 들어 있습니다.

지침은 세션마다 약 1,900자(약 450토큰)입니다. 테스트 가이드는 약 5,800자(약 1,400토큰)이며 AI 에이전트가 호출할 때만 토큰을 씁니다.
:::

## AI 에이전트가 조작하는 기기 지켜보기 {#watch-the-device}

AI 에이전트는 테스트를 시작할 때 조작하는 기기를 실시간으로 볼 수 있는 링크를 알려줍니다. 이 링크는 `connect_device`가 반환하는 `watchUrl`입니다. 도구 설명이 AI 에이전트에게, 테스트를 요청한 사람에게 이 링크를 건네라고 지시합니다.

이 페이지는 링크로만 열 수 있으므로 대시보드에는 이 세션의 목록이 없습니다. 링크를 받은 사람은 대시보드에 로그인했다면 누구나 지켜볼 수 있습니다. 누가 열었는지와 관계없이 브라우저 탭 최대 4개에서 한 세션을 동시에 볼 수 있습니다. 지켜보기는 읽기 전용이어서 페이지에서 클릭해도 기기에 전달되지 않습니다. 소리는 나오지 않습니다. AI 에이전트가 입력하는 내용도 기기 화면에 표시되므로 팀원이 보면 안 되는 값으로 테스트하지 마세요. 팀원이 QA 세션의 기기 목록을 열면 기기가 사용 중으로 표시되고 사유에는 **AI agent is driving it**이 표시됩니다.

기기 옆의 **Agent activity**에는 AI 에이전트가 한 일이 시간순으로 표시됩니다.

- 탭이나 스와이프가 기기에 도착하면 화면에도 파란색으로 표시됩니다. 스와이프는 시작점부터 손을 뗀 지점까지 선으로 표시됩니다.
- 텍스트 입력은 글자 수로 표시되며 열린 URL이나 누른 문자 키는 표시되지 않습니다.
- `run_flow`나 `tapflow flow run`으로 플로우를 실행하면 각 단계가 한 행으로 표시되고 그 아래에 실행한 동작이 나타납니다. 단계는 처음에 펼쳐져 있으며 접을 수 있습니다.
- 로그는 최근 100개 항목만 유지하며 저장되지 않으므로 페이지를 열 때부터 기록이 시작됩니다.

AI 에이전트의 연결이 잠시 끊어지면 페이지는 마지막 화면을 유지하며 연결이 돌아오기를 기다립니다. AI 에이전트가 세션을 마치거나(`disconnect_device`) 다른 팀원이 기기를 사용하기 시작하면 지켜보기가 끝납니다. 이후에도 페이지를 닫을 때까지 마지막 화면과 로그가 남습니다.

::: details 링크 주소를 정하는 방법
팀원이 열 수 있는 주소가 릴레이에 있으면 링크에 그 주소를 사용합니다. 터널 주소나 `localhost`가 아닌 `relay.url`이 여기에 해당하며 이 링크는 팀원에게 그대로 공유할 수 있습니다. 그런 주소가 없거나 `relay.url`이 `localhost` 주소이면 MCP 서버가 연결할 때 사용한 `TAPFLOW_RELAY_URL`로 링크를 만듭니다. 예를 들어 `ws://localhost:4000`으로 연결했다면 링크는 `http://localhost:4000/automation/sessions/`로 시작하며 MCP 서버를 실행하는 컴퓨터에서만 열립니다. 팀원에게 보낼 수 있는 주소는 [외부 접속](/ko/operate/external-access)을 참고하세요.
:::

## 실패한 실행 수정 {#fix-a-failed-run}

CI에서 `tapflow flow run`이 실패하면 AI 에이전트가 실행 기록을 읽고 플로우를 수정할 수 있습니다. "어젯밤 실패한 CI 실행을 수정해 줘"처럼 요청하면 AI 에이전트가 다음 순서로 도구를 사용합니다.

```text
list_runs   → 실패한 실행 찾기 (status: failed)
get_run     → 실패한 단계와 원인, 당시 화면, 플로우 파일 경로 확인
(edit)      → 기록된 경로의 YAML 수정
run_flow    → 수정한 플로우를 기기에서 재생해 확인
```

- 기록된 플로우 파일 경로는 실행 도구에 전달된 그대로이며 실행 도구가 실행된 디렉터리 기준 상대 경로입니다. CI 실행이라면 CI 작업의 작업 디렉터리가 기준입니다. AI 에이전트는 자신의 체크아웃에서 파일을 찾습니다.
- 이 도구들은 실행 기록을 읽기만 합니다. 플로우는 AI 에이전트가 `run_flow`로 직접 재생하며 CI 작업을 다시 실행하는 것은 없습니다.
- `get_run`은 실행 기록과 함께 실패한 플로우 최대 4개의 스크린샷을 총 4MB까지 반환합니다. 통과한 플로우의 마지막 화면과 동영상은 포함하지 않습니다. 결과의 `url`에서 실행 페이지를 열어 확인하세요.
- `failureKind`가 `environment`인 실패는 앱이나 플로우가 아니라 기기, tapflow 에이전트 또는 릴레이에서 발생한 문제입니다. 플로우에서 수정할 내용은 없습니다.

결과의 `url`은 MCP 서버가 연결할 때 사용한 `TAPFLOW_RELAY_URL`로 만듭니다. 지켜보기 링크와 달리 릴레이의 공개 주소를 사용하지 않습니다. 따라서 서버가 `ws://relay:4000`처럼 컨테이너 네트워크 내부의 이름으로 연결했다면 브라우저에서 열 수 없는 링크가 만들어집니다.

실행 기록이 저장되는 시점과 대시보드에 표시되는 내용은 [플로우 실행 기록 (Flow Runs)](/ko/automation/runs)을 참고하세요.

## 사용 가능한 도구

### 기기와 세션 {#tools-devices}

| 도구 | 설명 |
|------|-------------|
| `list_devices` | 연결된 시뮬레이터와 에뮬레이터를 `sessionId`와 함께 나열합니다 |
| `connect_device` | 세션에 참여합니다. 기기를 조작하기 전에 반드시 호출해야 합니다. [지켜보기 링크](#watch-the-device)인 `watchUrl`을 반환합니다. `capture: true`를 지정하면 플로우를 만들 수 있도록 AI 에이전트의 동작을 기록하고 `capture: false`를 지정하면 기록을 종료합니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)) |
| `disconnect_device` | 세션에서 나갑니다. 기기는 계속 실행되며 다른 사람이 사용할 수 있습니다 |
| `boot_device` | 시뮬레이터나 에뮬레이터를 부팅합니다. 준비될 때까지 최대 3분 기다립니다 |
| `shutdown_device` | 기기를 종료합니다. 리소스를 해제하며 다음에 켤 때 콜드 부팅합니다. 최대 30초 기다립니다 |

`list_devices` 응답에는 대시보드에서 설정한 값도 담길 수 있습니다. `displayName`은 Admin이 기기에 붙인 이름이고 `hidden`은 Admin이 기기를 목록에서 숨겼다는 뜻이며 `favourite`는 토큰 소유자가 기기에 별표를 표시했다는 뜻입니다. 이 값들은 대시보드 표시에만 쓰이며 사용할 수 있는 기기에는 영향을 주지 않습니다. 숨긴 기기도 `list_devices` 응답에 나오고 연결할 수 있습니다. 기기를 지정할 때는 `displayName`이 아닌 `name`을 사용합니다. [기기 목록 정리](/ko/testing/qa-session#organize-devices)를 참고하세요.

### 화면 읽기 {#tools-screen}

| 도구 | 설명 |
|------|-------------|
| `query_ui_tree` | 화면의 UI를 구조화된 접근성 트리로 읽습니다. 역할, 라벨, 식별자, 프레임이 포함됩니다 |
| `screenshot` | 현재 화면을 PNG로 캡처하며 요청하면 JPEG로 캡처합니다. JPEG를 만들 수 없는 Android tapflow 에이전트는 PNG로 응답합니다. 이전 버전의 에이전트이거나 변환에 실패한 경우가 여기에 해당합니다 |

### 입력 {#tools-input}

| 도구 | 설명 |
|------|-------------|
| `tap` | `query_ui_tree`에서 얻은 식별자나 라벨을 `element`로 지정해 요소를 탭합니다. 트리에 이름이 없는 곳은 스크린샷의 좌표로 탭할 수 있습니다. 요소를 탭할 때는 기기가 터치가 닿는다고 알려준 위치를 사용하므로 요소의 가운데를 탭 바나 시트가 덮고 있어도 탭이 탭 바나 시트로 가지 않습니다. 요소가 가려져 있으면 탭이 실패하고 무엇이 가리는지 알려줍니다. 이를 판단할 수 없는 기기에서는 요소 프레임의 가운데를 탭하고 결과의 `reach`가 `unchecked`가 됩니다. 이전 버전의 tapflow 에이전트를 사용하는 경우가 여기에 해당합니다. `holdMs`는 길게 누르기에 사용합니다. Android의 adb 대체 경로에서는 최신 에이전트가 필요합니다. [요소 길게 누르기](/ko/automation/flows#holding-an-element)를 참고하세요 |
| `swipe` | 두 좌표 사이를 스와이프합니다 |
| `type_text` | 포커스가 있는 필드에 텍스트를 입력합니다 |
| `press_key` | 키보드 키를 누릅니다 |
| `press_button` | 하드웨어 버튼을 누릅니다. 홈, 잠금 버튼 등이 있습니다 |

### 앱 {#tools-apps}

| 도구 | 설명 |
|------|-------------|
| `list_builds` | 릴레이에 있는 앱과 빌드를 나열합니다. `install_app`과 `launch_app`에 필요한 `buildId`를 여기서 얻습니다 |
| `install_app` | 빌드를 설치합니다. 최대 2분 기다립니다 |
| `launch_app` | 설치된 앱을 실행합니다. 최대 15초 기다립니다. 반환은 iOS에서는 프로세스가 시작됐다는 뜻이고 Android에서는 첫 프레임(스플래시 화면일 수 있음)이 그려졌다는 뜻입니다. 첫 화면이 떴다는 보장은 없으므로 다음으로 트리를 읽습니다. `arguments`와 `env`로 [실행 인자](/ko/automation/flows#launch-arguments)를 전달합니다. 결과의 `applied`에는 [기본 실행 설정](/ko/reference/configuration#launch-defaults)을 포함해 앱이 받은 키가 표시됩니다 |

### 플로우와 실행 기록 {#tools-flows}

| 도구 | 설명 |
|------|-------------|
| `run_flow` | YAML 플로우를 매번 같은 방식으로 재생합니다. 모델을 추가로 호출하지 않습니다. AI 에이전트는 [`pinch`](/ko/automation/flows#pinch), [`setOrientation` 또는 `setPosture`](/ko/automation/flows#orientation-and-posture) 단계로 기기를 핀치하거나 회전하거나 접을 때도 이 도구를 사용합니다 |
| `list_captured_steps` | 열린 캡처에서 번호가 매겨진 단계와 각 단계의 이름이 정해진 방식, 각 단계에서 확인할 수 있는 항목을 보여줍니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)) |
| `capture_flow` | 캡처한 단계로 AI 에이전트가 고른 대로 플로우를 만들고 CI와 같은 방식으로 기기를 초기화한 뒤 재생합니다. 재생을 통과한 경우에만 YAML을 반환합니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)) |
| `list_runs` | `tapflow flow run`이 릴레이에 남긴 실행 기록을 최신순으로 나열합니다. 기본값은 한 번에 10개이며 상태, 빌드, 플로우 이름, CI 또는 로컬 실행으로 필터링할 수 있습니다 |
| `get_run` | 실행 기록 하나를 읽습니다. 실패한 각 플로우의 단계와 실패 메시지, 파일 경로, 실패한 플로우 최대 4개의 스크린샷을 반환합니다. 통과한 플로우는 단계 수를 반환합니다 |
| `get_testing_guide` | 이 도구들로 모바일 기능을 테스트하는 방법을 안내합니다. 다룰 사례, 여기서 테스트할 수 없는 항목, 잘못된 버그 판정을 피하는 방법, 검증된 플로우를 저장하는 방법과 보고 형식을 담고 있습니다 |

## 관련 문서 {#related}

- [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture): AI 에이전트가 확인한 경로를 재생으로 검증해 플로우로 저장하는 방법을 안내합니다.
- [CI에서 탐색적 실행](/ko/ai-agents/exploratory-runs): CI 작업에서 AI 에이전트가 화면을 판단하는 방법을 안내합니다.
- [플로우 레퍼런스](/ko/automation/flows): `run_flow`가 재생하는 플로우 파일의 형식을 안내합니다.
- [외부 접속](/ko/operate/external-access): 다른 컴퓨터에서 릴레이에 접속할 수 있는 주소를 안내합니다.
