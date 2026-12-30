---
title: MCP 서버
description: "@tapflowio/mcp-server를 설치하면 AI 에이전트가 tapflow 기기에서 앱을 테스트할 수 있고 AI 에이전트가 조작하는 기기를 브라우저에서 지켜볼 수 있습니다."
---

# MCP 서버

`@tapflowio/mcp-server`를 사용하면 Claude Code나 Codex 같은 AI 에이전트가 팀에서 tapflow로 운영하는 iOS 시뮬레이터와 Android 에뮬레이터를 사용할 수 있습니다. 기기를 부팅하고 빌드를 설치하며 화면을 읽고 탭과 텍스트 입력을 할 수 있습니다.

AI 에이전트에게 앱 테스트, [진행한 테스트를 플로우로 저장](/ko/ai-agents/agent-flow-capture), [CI에서 실패한 플로우 수정](#fix-a-failed-run)을 요청할 수 있습니다.

MCP 서버는 AI 에이전트를 실행할 컴퓨터에 설치하고 등록합니다. 릴레이(대시보드를 제공하는 tapflow 서버) 쪽에서는 따로 설정할 것이 없습니다. 다만 이 컴퓨터에서 릴레이에 접속할 수 있어야 합니다. 아직 접속할 수 없다면 운영자에게 문의하거나 [외부 접속](/ko/operate/external-access)을 참고하세요.

AI 에이전트는 MCP 서버로 읽은 스크린샷과 UI 트리, 입력한 텍스트를 모델에 보냅니다. Claude Code나 Codex에서 흔히 쓰는 클라우드 모델을 사용하면 이 데이터가 네트워크 밖으로 나갑니다. 네트워크 밖으로 나가면 안 되는 데이터로는 테스트를 요청하지 마세요. MCP 서버는 찍은 스크린샷도 이 컴퓨터의 임시 디렉터리에 저장합니다.

<a id="when-to-use-this"></a>
<a id="이럴-때-쓰세요"></a>

## 사전 조건

- AI 에이전트를 실행할 컴퓨터에서 접속할 수 있는 tapflow 릴레이가 필요합니다.
- 대시보드의 **Settings → Tokens → New token**에서 만든 <strong>개인 액세스 토큰(PAT)</strong>이 필요합니다. Type은 **API**이며 스코프는 `view, builds:write`입니다. Tokens 페이지는 Admin, Developer, QA에게 표시됩니다.

## 설치

```sh
npm install -g @tapflowio/mcp-server
```

## 설정

어느 클라이언트든 등록하는 명령은 `tapflow-mcp`입니다. 아래 예제는 릴레이 주소와 토큰을 환경 변수로 넘깁니다. [토큰을 파일에 보관](#token-file)한다면 `TAPFLOW_TOKEN`은 빼세요. 예제의 `ws://localhost:4000`은 같은 컴퓨터에 있는 릴레이입니다. 릴레이가 다른 컴퓨터에 있으면 그 컴퓨터의 주소를 넣으세요. [외부 접속](/ko/operate/external-access)을 설정했다면 그때 정한 `wss://` 주소를, 신뢰할 수 있는 네트워크에서는 `ws://<host>:4000`을 넣습니다. `ws://`로 접속하면 토큰이 암호화되지 않은 채 네트워크를 지납니다.

### Claude Code

`claude mcp add` 명령으로 tapflow를 등록합니다.

```sh
claude mcp add tapflow \
  --env TAPFLOW_RELAY_URL=ws://localhost:4000 \
  --env TAPFLOW_TOKEN=tflw_pat_your_token_here \
  -- tapflow-mcp
```

이 명령은 tapflow를 나만 쓰도록 등록합니다(기본값 `--scope local`). `--scope project`로 등록해 저장소의 `.mcp.json`으로 팀과 공유한다면 `TAPFLOW_TOKEN` 줄을 빼고 [토큰을 파일에 보관](#token-file)하세요. 저장소를 가진 사람은 누구나 `.mcp.json`을 읽을 수 있습니다.

### Codex {#codex}

`codex mcp add` 명령으로 tapflow를 등록합니다.

```sh
codex mcp add tapflow \
  --env TAPFLOW_RELAY_URL=ws://localhost:4000 \
  --env TAPFLOW_TOKEN=tflw_pat_your_token_here \
  -- tapflow-mcp
```

### 그 밖의 MCP 클라이언트 (Cursor, VS Code) {#other-mcp-clients-cursor-vs-code-codex}
<a id="다른-mcp-클라이언트-cursor-vs-code-codex"></a>

MCP와 호환되는 클라이언트라면 tapflow를 사용할 수 있습니다. Cursor처럼 `mcpServers` 형식을 쓰는 클라이언트에는 아래 항목을 추가하세요. 설정 파일의 위치는 클라이언트마다 다르므로 각 클라이언트의 문서를 참고하세요.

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

### 연결 확인 {#check-connection}

AI 에이전트에게 tapflow로 쓸 수 있는 기기 목록을 보여 달라고 하세요. `list_devices`가 기기 목록을 반환하면 MCP 서버가 릴레이에 연결된 것입니다. 그다음 [일반적인 작업 순서](#일반적인-워크플로우)처럼 테스트를 요청하면 됩니다.

### 오래 걸리는 도구 호출 {#long-tool-calls}

몇 분씩 걸리는 도구 호출이 있습니다. `boot_device`와 `install_app`은 기기가 준비될 때까지 기다리고 `run_flow`는 빌드를 설치한 뒤 모든 단계를 실행하며 `capture_flow`는 기기를 초기화하고 플로우를 보통 두 번 재생합니다. 결과가 오기 전에 클라이언트가 이런 호출을 타임아웃으로 끝낸다면 클라이언트 설정에서 도구 호출 타임아웃을 늘리세요.

MCP 서버는 진행 상황을 요청한 클라이언트에 호출이 반환될 때까지 10초마다 진행 알림을 보냅니다. `run_flow`와 `capture_flow`의 알림에는 진행 중인 단계가 적힙니다. 알림을 받을 때마다 타임아웃을 새로 세는 클라이언트는 계속 기다립니다.

## 환경 변수

| 변수 | 설명 | 기본값 |
|----------|-------------|---------|
| `TAPFLOW_RELAY_URL` | 릴레이 WebSocket URL | `ws://localhost:4000` |
| `TAPFLOW_TOKEN` | [사전 조건](#사전-조건)에서 만든 PAT입니다. 값이 있으면 [토큰 파일](#token-file)을 읽지 않습니다. | (없음) |
| `TAPFLOW_TOKEN_FILE` | 토큰 파일 경로 | [토큰을 파일에 보관](#token-file) 참고 |

## 토큰을 파일에 보관 {#token-file}

토큰을 파일에 두면 MCP 등록 설정과 저장소에 토큰을 넣지 않아도 됩니다. MCP 서버는 `TAPFLOW_TOKEN`이 없을 때 이 파일을 읽습니다. 토큰은 `tapflow token set`으로 저장하며 `--relay`에는 `TAPFLOW_RELAY_URL`과 같은 주소를 넣습니다.

```sh
tapflow token set --relay ws://localhost:4000
```

이 명령은 토큰을 입력받거나 stdin에서 읽고 릴레이에서 확인한 뒤 그 릴레이의 항목으로 파일에 씁니다. `--relay`를 빼면 셸의 `TAPFLOW_RELAY_URL`이나 `ws://localhost:4000`을 쓰므로 MCP 등록 설정의 주소와 다를 수 있습니다. `tapflow` CLI가 없는 컴퓨터에서는 아래 형식으로 파일을 직접 작성하세요.

```json
{
  "version": 1,
  "relays": {
    "http://localhost:4000": { "token": "tflw_pat_your_token_here" }
  }
}
```

- MCP 서버는 `TAPFLOW_TOKEN_FILE`의 경로, `$XDG_CONFIG_HOME/tapflow/credentials.json`, `~/.config/tapflow/credentials.json` 순서로 파일을 찾습니다. 파일은 릴레이 호스트가 아닌 MCP 서버를 실행하는 컴퓨터에 둡니다.
- 릴레이마다 토큰이 따로 있으며 릴레이 주소의 origin을 키로 사용합니다. `ws://`는 `http://`로, `wss://`는 `https://`로 씁니다. `localhost`, `127.0.0.1`, `[::1]`은 스킴마다 하나의 항목을 공유합니다. `ws://` 릴레이는 `http://localhost:<port>`, `wss://` 릴레이는 `https://localhost:<port>`입니다.
- 파일에 토큰이 들어 있으므로 본인만 읽을 수 있도록 권한을 `600`으로 유지하세요. 다른 사용자가 파일을 읽을 수 있으면 MCP 서버가 경고합니다. Windows에서는 확인하지 않습니다.

`TAPFLOW_TOKEN`을 설정하면 파일보다 우선하며 릴레이가 그 토큰을 거부해도 파일의 토큰으로 바꾸지 않습니다. 등록한 `TAPFLOW_TOKEN`을 파일로 옮기려면 MCP 등록 설정에서 제거하세요.

토큰을 교체하려면 파일에 새 토큰을 쓰세요. 다시 등록하거나 재시작할 필요는 없습니다. 릴레이가 요청을 거부했을 때 파일의 토큰이 바뀌어 있으면 MCP 서버는 새 토큰으로 한 번 더 요청합니다.

MCP 서버가 다른 컴퓨터에서 릴레이에 접속한 경우에는 토큰이 폐기되면 릴레이가 연결을 바로 닫고 그 연결의 세션을 해제합니다. MCP 서버는 다음 도구 호출 때 파일의 토큰으로 다시 연결합니다. 이때 AI 에이전트는 `connect_device`를 다시 호출해야 합니다.

::: details 릴레이 호스트에서 토큰 없이 사용
<a id="without-a-token"></a>

릴레이 호스트에서 MCP 서버를 릴레이 자체 포트에 직접 연결하면 토큰 없이 기기에 연결하고 입력을 보낼 수 있지만 화면은 읽을 수 없습니다. `screenshot`, `query_ui_tree`, `element`를 지정한 `tap`, 요소를 찾거나 필드 값을 확인하는(`assertField`) `run_flow` 단계, `capture_flow`, `list_builds`, `list_runs`, `get_run`에는 토큰이 필요합니다. 캡처 중에는 `type_text`도 입력한 필드가 보안 입력 필드인지 화면을 읽어 확인합니다. 토큰이 없으면 확인할 수 없으므로 캡처한 플로우에는 입력한 텍스트 대신 [시크릿](/ko/ai-agents/agent-flow-capture#secrets) 이름만 남습니다. 그래서 릴레이 호스트에서도 [일반적인 작업 순서](#일반적인-워크플로우)에는 토큰이 필요합니다.

터널이나 컨테이너를 포함해 그 밖의 위치에서는 주소가 `localhost`이더라도 토큰이 없는 연결을 릴레이가 거부합니다. MCP 서버의 첫 요청에서 연결이 거부되면 MCP 서버가 종료됩니다. 오류에는 연결을 거부한 릴레이, 토큰 출처, 해결 방법이 표시됩니다.
:::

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

MCP 서버는 AI 에이전트를 실행하는 컴퓨터에서 로컬 프로세스로 동작하며 자체 호스팅 릴레이와 통신합니다. 릴레이는 요청을 아래쪽의 tapflow 에이전트에 전달합니다. tapflow 에이전트는 시뮬레이터와 에뮬레이터를 실행하는 프로세스이며 보통 Mac에서 실행합니다. Linux나 Windows에서는 Android 에뮬레이터만 실행할 수 있으며 이 구성은 메인테이너가 테스트하지 않습니다([Linux](/ko/operate/requirements#linux) · [Windows](/ko/operate/requirements#windows)).

::: aside
tapflow 문서에서 수식어 없이 "에이전트"라고 쓰면 tapflow 에이전트를 뜻합니다.
:::

## 일반적인 작업 순서 {#일반적인-워크플로우}

등록을 마치면 AI 에이전트에게 "로그인 화면을 테스트해 줘"와 같이 요청하세요. AI 에이전트는 보통 다음 순서로 도구를 호출합니다.

```text
get_testing_guide  → 테스트 범위와 보고 방법 읽기 (테스트 전 한 번)
list_devices       → 사용 가능한 기기와 sessionId 가져오기
connect_device     → 기기에 연결, 지켜보기 링크 받기
boot_device        → 기기를 부팅하고 준비될 때까지 대기 (꺼져 있을 때만)
install_app        → 빌드 설치 (buildId는 list_builds에서)
launch_app         → 앱 실행
query_ui_tree      → 화면 읽기 (시각적인 내용에만 screenshot 사용)
tap / swipe / ...  → 조작
query_ui_tree      → 결과 확인 → 반복
disconnect_device  → 기기 연결 해제 (다른 사람이 쓸 수 있게)
```

AI 에이전트는 기기가 꺼져 있을 때만 `boot_device`를 호출하도록 안내받습니다. 기기가 이미 켜져 있으면 `connect_device`가 지켜보기 링크에 보일 화면을 직접 켭니다. 켜지 못하면 결과의 `watchNote`가 할 일을 알려 줍니다. 대개는 `boot_device` 호출입니다. 이 동작에는 이번 릴리스의 릴레이와 MCP 서버가 필요합니다. 이전 릴레이에서는 `connect_device`가 둘 다 하지 않으므로 지켜보기 페이지에 화면이 나오게 하려면 켜진 기기에도 `boot_device`를 호출해야 합니다. 테스트를 플로우로 저장하려면 AI 에이전트가 먼저 `connect_device`에 `capture: true`를 전달해 캡처를 엽니다. 그런 다음 테스트를 진행하고 `disconnect_device` 전에 `list_captured_steps`와 `capture_flow`를 호출합니다. [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)를 참고하세요.

AI 에이전트가 기기에 연결해 있는 동안 팀원이 QA 세션의 기기 목록을 열면 그 기기가 사용 중으로 표시되고 이유로 **AI agent is driving it**이 나타납니다. AI 에이전트가 `disconnect_device`로 기기 연결을 해제하면 다른 사람이 사용할 수 있습니다.

## AI 에이전트가 받는 안내 {#agent-guidance}

"로그인 화면을 테스트해 줘"처럼 짧게 요청해도 됩니다. MCP 서버가 입력, 화면 상태, 탐색, 앱의 수명 주기처럼 무엇을 확인할지 AI 에이전트에게 안내하기 때문입니다. 안내는 두 부분으로 나뉩니다.

- **서버 지침**은 AI 에이전트가 연결할 때 MCP 서버가 한 번 보냅니다. 도구 호출 순서, 스크린샷 대신 `query_ui_tree`로 화면을 읽는 방법, 작업을 마친 뒤 기기 연결을 해제하는 것, 부팅 거부나 확인되지 않은 입력의 의미가 들어 있습니다.
- <strong>`get_testing_guide`</strong>는 AI 에이전트가 서버 지침에서 테스트 전에 호출하도록 안내받는 도구입니다. 확인할 사례, 이 도구로 테스트할 수 없는 내용, 발견한 내용을 버그로 판단하기 전 확인하는 방법, 검증한 테스트를 플로우로 저장하는 방법, 보고서 형식이 들어 있습니다. `topic: "flows"`를 넘기면 플로우를 캡처, 편집, 재생하는 방법과 플로우에 쓸 수 있는 단계를 반환합니다. `topic: "migration"`을 넘기면 다른 도구로 작성한 테스트를 플로우로 옮기는 방법을 반환합니다.

::: details 서버 지침을 받는 클라이언트
Claude Code와 VS Code는 서버 지침을 AI 에이전트의 컨텍스트에 추가하며 Gemini CLI는 신뢰할 수 있는 폴더에서 추가합니다. Codex는 서버 지침의 처음 512자만 읽습니다. 서버 지침을 받지 않는 클라이언트를 위해 `connect_device`의 설명에 가장 중요한 규칙 두 가지를 다시 적어 두었습니다. 테스트 전에 `get_testing_guide`를 호출하고 작업을 마치면 `disconnect_device`를 호출하라는 규칙입니다.
:::

## AI 에이전트가 조작하는 기기 지켜보기 {#watch-the-device}

AI 에이전트는 테스트를 시작할 때 자신이 조작하는 기기를 실시간으로 지켜볼 수 있는 링크를 알려 주도록 안내받습니다. 링크를 받지 못했다면 `watchUrl`을 요청하세요.

대시보드에 로그인해 있고 브라우저에서 링크 주소를 열 수 있는 팀원이라면 지켜볼 수 있습니다([링크 주소를 정하는 방법](#watch-link-address)). 한 기기에는 지켜보기 화면(브라우저 탭)을 동시에 최대 4개까지 열 수 있습니다. 대시보드에는 지켜보기 화면으로 가는 목록이 없어 링크로만 열 수 있습니다. 지켜보기는 읽기 전용이며 소리는 나오지 않습니다. 검증을 통과한 플로우의 YAML은 지켜보는 모든 사람에게 보입니다. 그 YAML에는 입력한 텍스트와 연 URL이 그대로 들어 있습니다. 시크릿은 이름으로만 들어갑니다([시크릿](/ko/ai-agents/agent-flow-capture#secrets)).

기기 옆의 **Agent activity**에는 AI 에이전트가 하는 일이 발생한 순서대로 표시됩니다.

- 탭이나 스와이프가 전달될 때마다 기기 화면에 파란색 표시가 나타납니다. 스와이프는 시작점부터 손을 뗀 지점까지 선을 그립니다.
- 입력한 텍스트는 글자 수로만 표시합니다. 열었던 URL과 입력한 문자 키는 값 없이 표시합니다.
- `run_flow`나 `tapflow flow run`으로 플로우를 실행하거나 `capture_flow`가 캡처한 플로우를 검증하려고 재생하면 각 단계가 한 행으로 표시되고 그 아래에 단계에서 수행한 동작이 표시됩니다. 단계는 열린 상태로 시작하며 접을 수 있습니다.
- AI 에이전트가 플로우를 캡처하는 동안 에이전트가 직접 한 동작은 **Test** 행으로 묶이고 `capture_flow`의 재생은 한 번마다 플로우 이름과 결과가 붙은 **Verify · try N** 행이 됩니다. 재생이 통과하면 그 행에서 **Copy YAML**과 **Download**로 플로우의 YAML을 받을 수 있습니다. 다만 YAML이 너무 커서 보낼 수 없으면 제공하지 않습니다. 재생이 실패하면 멈춘 단계나 초기화 실패를 알려 주고 YAML은 제공하지 않습니다. Test 행은 뒤에 Verify 행이 오면 접힙니다. 기기의 tapflow 에이전트가 0.34보다 오래됐다면 Test 행은 첫 재생부터 묶입니다.
- 로그는 최근 100개 항목까지 보여 줍니다. 저장하지 않으므로 화면을 열기 전의 활동은 볼 수 없습니다. Verify 행의 결과와 YAML은 화면을 닫을 때까지 남습니다.

연결이 끊기면 마지막 기기 화면을 띄운 채 다시 연결되기를 기다립니다. 클라이언트가 `disconnect_device` 호출 없이 종료된 경우도 마찬가지입니다. `disconnect_device`로 연결을 해제하거나 팀원이나 다른 AI 에이전트가 기기를 사용하기 시작하면 지켜보기가 끝납니다. 마지막 화면과 로그는 브라우저 탭을 닫을 때까지 남습니다.

::: details 링크 주소를 정하는 방법
<a id="watch-link-address"></a>

릴레이에 팀원이 열 수 있는 주소가 있으면 터널이나 `relay.url` 주소를 링크에 사용하므로 그대로 팀원에게 공유할 수 있습니다. 그 밖의 경우에는 `relay.url`이 `localhost` 주소인 경우를 포함해 MCP 서버가 연결할 때 사용한 `TAPFLOW_RELAY_URL`로 링크를 만듭니다. 예를 들어 `ws://localhost:4000`으로 연결했다면 링크는 `http://localhost:4000/automation/sessions/`로 시작하며 MCP 서버를 실행하는 컴퓨터에서만 열립니다. 팀원에게 보낼 주소는 [외부 접속](/ko/operate/external-access)을 참고하세요.
:::

## 실패한 실행 수정 {#fix-a-failed-run}

CI에서 `tapflow flow run`이 실패하면 AI 에이전트가 실행 기록을 읽고 플로우를 수정할 수 있습니다. 실행 기록이 릴레이에 남아 있어야 하고([플로우 실행 기록 (Flow Runs)](/ko/automation/runs)) 플로우 파일이 AI 에이전트의 체크아웃에 있어야 합니다. "어젯밤 실패한 CI 실행을 고쳐 줘"와 같이 요청하면 AI 에이전트가 다음 순서로 도구를 사용합니다.

```text
list_runs   → 실패한 실행 찾기 (status: failed)
get_run     → 실패한 단계와 이유, 당시 화면, 플로우 파일 경로 확인
(edit)      → 기록된 경로의 YAML 수정 (환경 문제로 실패했다면 수정하지 않음)
run_flow    → 수정한 플로우를 기기에서 재생해 확인
```

- 기록된 경로는 `tapflow flow run`에 전달한 경로이며 명령을 실행한 디렉터리를 기준으로 합니다. CI 실행에서는 CI 작업의 작업 디렉터리가 기준이므로 AI 에이전트는 체크아웃한 저장소의 같은 디렉터리에서 경로를 찾습니다. `apps/mobile`처럼 하위 디렉터리일 수 있습니다.
- 실행 기록은 읽기만 합니다. AI 에이전트가 `run_flow`로 직접 플로우를 재생하며 CI 작업은 다시 실행하지 않습니다.
- `run_flow`는 시크릿을 받지 않으므로 수정한 플로우가 시크릿을 입력한다면 이 방법으로 확인할 수 없습니다. 대신 `tapflow flow run`에 `--secret`을 지정해 확인하세요.
- `get_run`은 실행 기록과 스크린샷을 함께 반환합니다. 스크린샷은 실패했거나 [flaky](/ko/automation/flows#retries)인 플로우 중 최대 4개를 합계 4MB까지 반환하며 실패한 플로우가 먼저입니다. flaky 플로우는 처음 실패한 시도의 단계와 스크린샷을 반환합니다. 동영상과 통과한 플로우의 마지막 화면은 포함하지 않습니다. 확인하려면 결과의 `url`에서 실행 페이지를 여세요.
- `failureKind`가 `environment`인 실패는 앱과 플로우의 단계 밖에서 생긴 실패입니다. 기기, tapflow 에이전트, 릴레이에서 생겼거나 전달하지 않은 시크릿처럼 실행 설정에서 생긴 문제이므로 플로우 대신 그쪽을 고치세요.
- 실패한 단계의 `load`는 기기를 실행하는 컴퓨터가 얼마나 바빴는지 알려 줍니다. 값은 `hostCpuPercent`, `screenReads`, `slowestReadMs`입니다. CPU 사용률이 높다면 플로우를 고치기 전에 다시 재생해 보세요. CPU 사용률은 낮은데 읽기가 느렸다면 앱이 응답하지 않았을 수 있습니다. `run_flow` 결과에도 `load`가 있습니다.
- `run_flow`, `capture_flow`의 Verify, 요소를 지정한 `tap`에서 단계가 실패하면 결과에 `failureContext`가 있습니다. 실패한 순간에 읽은 UI 트리(최대 150개 요소, 보안 입력 필드의 라벨은 제외)와 실행을 시작한 뒤의 앱 로그(최신 100줄, 최대 16,384자)입니다. 잘린 부분은 잘렸다고 표시하고, 읽지 못한 부분은 이유와 함께 `unavailable`로 표시합니다. MCP 보유자에게 로그를 보내지 않는 오래된 릴레이가 그 예입니다.

결과의 `url`은 MCP 서버가 연결할 때 사용한 `TAPFLOW_RELAY_URL`로 만듭니다. 지켜보기 링크와 달리 릴레이의 공개 주소를 사용하지 않습니다. 따라서 `ws://relay:4000`처럼 컨테이너 네트워크 안의 이름으로 연결한 MCP 서버는 브라우저에서 열 수 없는 링크를 받습니다.

실행 기록을 남기는 시점과 대시보드에 표시하는 내용은 [플로우 실행 기록 (Flow Runs)](/ko/automation/runs)을 참고하세요.

## 사용 가능한 도구

### 기기와 세션 {#tools-devices}

| 도구 | 설명 |
|------|-------------|
| `list_devices` | 연결된 시뮬레이터와 에뮬레이터를 `sessionId`와 함께 나열합니다. |
| `connect_device` | 세션에 참여합니다. 기기를 조작하기 전에 필요합니다. [지켜보기 링크](#watch-the-device)인 `watchUrl`을 반환합니다. `capture: true`를 지정하면 플로우를 만들 수 있도록 AI 에이전트의 동작을 기록하며 `capture: false`는 기록을 종료합니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)). `capture: true`에 `reset: true`와 `buildId`를 함께 지정하면 `capture_flow`가 검증할 때와 같은 방식으로 기기를 초기화하고 그 빌드를 설치한 뒤 캡처를 엽니다. 초기화나 설치에 실패하면 캡처가 열리지 않습니다([캡처 열기](/ko/ai-agents/agent-flow-capture#start)). |
| `disconnect_device` | 세션에서 나갑니다. 기기는 계속 실행되며 다른 사람이 사용할 수 있습니다. |
| `boot_device` | 시뮬레이터나 에뮬레이터를 부팅합니다. 기기가 준비될 때까지 최대 3분 기다립니다. |
| `shutdown_device` | 기기의 전원을 끕니다. 리소스를 확보하며 다음에는 콜드 부팅합니다. 최대 30초 기다립니다. |

`list_devices` 응답에는 대시보드에서 설정한 값도 들어갈 수 있습니다. `displayName`은 Admin이 기기에 지정한 이름이고 `hidden`은 Admin이 목록에서 기기를 숨겼다는 뜻이며 `favourite`는 토큰 소유자가 기기에 별표를 표시했다는 뜻입니다. 이 값은 대시보드 표시에 사용하며 사용할 수 있는 기기에는 영향을 주지 않습니다. 숨긴 기기도 목록에 표시되고 연결할 수 있습니다. 기기를 지정할 때는 `displayName`이 아닌 `name`을 사용합니다. [기기 목록 정리](/ko/testing/qa-session#organize-devices)를 참고하세요.

### 화면 읽기 {#tools-screen}

| 도구 | 설명 |
|------|-------------|
| `query_ui_tree` | 화면의 UI를 구조화된 접근성 트리로 읽습니다. 역할, 라벨, 식별자, 프레임이 들어 있습니다. |
| `screenshot` | 현재 화면을 PNG로 캡처하거나 요청 시 JPEG로 캡처합니다. JPEG를 만들 수 없는 Android tapflow 에이전트는 PNG로 응답합니다. 오래된 에이전트이거나 변환에 실패한 경우가 여기에 속합니다. |

### 입력 {#tools-input}

| 도구 | 설명 |
|------|-------------|
| `tap` | `element`에 `query_ui_tree`의 식별자나 라벨, 또는 `text` 하나만 지정해 요소를 탭하거나(`text`는 플로우 파일의 텍스트 셀렉터와 같은 방식으로 찾습니다), 트리에 식별자나 라벨이 없는 대상은 스크린샷 좌표로 탭합니다. 요소를 탭할 때는 기기가 터치가 닿는다고 판단한 위치를 사용하므로 중심을 덮은 탭 바나 시트가 탭을 가로채지 않습니다. 요소에서 터치가 닿는 지점이 하나도 없으면 탭에 실패하고 무엇이 가리는지 표시합니다. 오래된 tapflow 에이전트처럼 이를 판단할 수 없는 기기에서는 요소 프레임의 중심을 탭하며 결과의 `reach`는 `unchecked`입니다. 두 플랫폼 모두 요소를 탭하기 전에 화면이 마지막으로 바뀐 뒤 0.6초가 지날 때까지 기다립니다. iOS가 새 화면이 밀려 들어오는 동안 터치를 무시하기 때문입니다. 이때 화면 변화는 AI 에이전트가 그 기기에서 한 직전 동작(`tap`, `run_flow`, 입력이나 앱 실행)부터 따집니다. 화면을 바꾸지 않은 `tap`이나 `run_flow` 뒤에는 기다리지 않습니다([탭이 닿는 곳](/ko/automation/flows#where-a-touch-lands)). `holdMs`는 길게 누를 때 사용합니다. Android의 adb 대체 경로에서는 최신 버전의 에이전트가 필요합니다([요소 길게 누르기](/ko/automation/flows#holding-an-element)). |
| `swipe` | 두 좌표 사이를 스와이프합니다. |
| `type_text` | 포커스된 필드에 텍스트를 입력합니다. |
| `press_key` | 키보드 키를 누릅니다. |
| `press_button` | 하드웨어 버튼을 누릅니다. 홈, 잠금 버튼 등이 있습니다. |
| `set_network` | 브라우저의 [네트워크 제어](/ko/testing/network-control)처럼 기기를 오프라인으로 전환하거나(`offline: true`) 다시 온라인으로 전환합니다. 다시 전환하거나 기기를 초기화하거나 부팅할 때까지 그 상태가 유지됩니다. AI 에이전트가 오프라인으로 전환한 기기는 AI 에이전트가 `disconnect_device`를 호출하거나 MCP 서버가 종료 요청을 받으면 온라인으로 돌아갑니다. 초기화나 부팅으로 기기가 온라인이 되면 다음 도구 결과에서 알려 줍니다. AI 에이전트가 연결할 때 기기가 이미 오프라인이었다면 `connect_device` 결과에 표시하고, 그사이 AI 에이전트가 온라인으로 전환하지 않았다면 끝날 때도 오프라인으로 둡니다. 요청을 도중에 끊으려면 탭과 [`setNetwork`](/ko/automation/flows#going-offline)를 `run_flow` 하나에 넣습니다. |

### 앱 {#tools-apps}

| 도구 | 설명 |
|------|-------------|
| `list_builds` | 릴레이에 있는 앱과 빌드를 나열합니다. `install_app`과 `launch_app`에 사용할 `buildId`를 여기서 가져옵니다. |
| `install_app` | 빌드를 설치합니다. 최대 2분 기다립니다. |
| `launch_app` | 설치된 앱을 실행합니다. 실행에 최대 30초를 기다린 뒤, 플로우의 `launchApp` 단계처럼 앱 화면을 읽을 수 있고 화면이 멈출 때까지 최대 20초를 더 기다립니다. 화면을 읽지 못해도 결과를 돌려줍니다. 기다린 화면이 스플래시일 수도 있습니다. 테스트할 화면이 열렸는지는 AI 에이전트가 이어서 `query_ui_tree`로 확인하는 것이 좋습니다. `arguments`와 `env`(iOS 전용)로 [실행 인자](/ko/automation/flows#launch-arguments)를 전달합니다. 결과의 `applied`에는 [기본 실행 설정](/ko/reference/configuration#launch-defaults)을 포함해 앱이 받은 키가 표시됩니다. |

### 플로우와 실행 기록 {#tools-flows}

| 도구 | 설명 |
|------|-------------|
| `run_flow` | YAML 플로우에 적힌 단계를 모델 호출 없이 그대로 재생합니다. AI 에이전트가 핀치 제스처를 하거나 기기를 회전하거나 접을 때, 탭 직후에 오프라인으로 전환할 때도 이 도구를 사용합니다. [`pinch`](/ko/automation/flows#pinch), [`setOrientation`, `setPosture`](/ko/automation/flows#orientation-and-posture), [`setNetwork`](/ko/automation/flows#going-offline) 단계를 사용합니다. 플로우가 끝나면 네트워크를 실행 전 상태로 되돌립니다. 되돌리지 못하면 결과의 `networkNotRestored`에 이유가 표시되며 기기가 실행 전 상태가 아닐 수 있습니다. 단계가 실패하면 `failureContext`에 실패한 순간의 UI 트리와 앱 로그가 상한 안에서 함께 반환됩니다. |
| `list_captured_steps` | 열린 캡처의 단계를 번호와 함께 보여 줍니다. 단계마다 셀렉터와 화면 좌표 중 무엇으로 저장되는지와 기대 요소 후보를 표시합니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)). |
| `capture_flow` | AI 에이전트가 고른 단계와 기대 요소로 플로우를 만들고 `tapflow flow run`과 같은 방식으로 기기를 초기화한 뒤 재생합니다. 재생에 성공한 경우에만 YAML을 반환합니다. tapflow 에이전트가 전체 초기화를 지원하지 않는 이전 버전이면 결과의 `resetNote`에 대신 초기화한 범위가 나옵니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)). |
| `list_runs` | `tapflow flow run`이 릴레이에 남긴 실행 기록을 최신순으로 나열합니다. 기본으로 한 번에 10개를 표시하며 상태, 빌드, 플로우 이름, CI 또는 로컬로 필터링할 수 있습니다. |
| `get_run` | 실행 기록 하나를 읽습니다. 실패했거나 flaky인 각 플로우의 단계, 실패 메시지, 파일 경로와 그중 최대 4개의 스크린샷을 반환합니다. 통과한 플로우는 단계 수를 반환합니다. |
| `get_testing_guide` | 이 도구로 모바일 기능을 테스트하는 방법을 안내합니다. 확인할 사례, 여기서 테스트할 수 없는 내용, 잘못된 버그 판정을 피하는 방법, 검증한 플로우를 저장하는 방법, 보고서 형식이 들어 있습니다. `topic: "flows"`를 넘기면 플로우를 캡처, 편집, 재생하는 방법과 플로우에 쓸 수 있는 단계를 안내합니다. `topic: "migration"`을 넘기면 다른 도구로 작성한 테스트를 플로우로 옮기는 방법을 안내합니다. |

## 관련 문서 {#related}

- [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture): AI 에이전트가 진행한 테스트를 재생으로 검증한 플로우로 저장하는 방법을 안내합니다.
- [CI에서 탐색적 실행](/ko/ai-agents/exploratory-runs): AI 에이전트의 판정에 따라 통과하거나 실패하는 CI 단계를 추가하는 방법을 안내합니다.
- [플로우 레퍼런스](/ko/automation/flows): `run_flow`가 재생하는 플로우 파일 형식을 안내합니다.
- [외부 접속](/ko/operate/external-access): Tailscale이나 VPS를 사용해 다른 컴퓨터에서 릴레이에 접속하는 방법을 안내합니다.
