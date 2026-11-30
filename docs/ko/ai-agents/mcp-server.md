---
title: MCP 서버
description: "@tapflowio/mcp-server를 설치하고 AI 에이전트를 연결합니다. AI 에이전트는 자신이 조작하는 기기를 실시간으로 지켜볼 수 있는 링크를 알려 줍니다."
status: experimental
---

# MCP 서버

`@tapflowio/mcp-server`를 사용하면 Claude Code나 Codex 같은 AI 에이전트가 팀에서 tapflow로 운영하는 iOS 시뮬레이터와 Android 에뮬레이터를 사용할 수 있습니다. 기기를 부팅하고 빌드를 설치하며 화면을 읽고 탭과 텍스트 입력을 할 수 있습니다.

AI 에이전트에게 화면 테스트를 요청하거나 [진행한 테스트를 플로우로 저장](/ko/ai-agents/agent-flow-capture)하거나 [CI에서 실패한 플로우를 수정](#fix-a-failed-run)하도록 요청할 수 있습니다.

설정은 AI 에이전트를 실행할 컴퓨터에서 합니다. MCP 서버를 설치한 뒤 토큰과 릴레이 주소를 넣어 AI 에이전트에 MCP 서버를 등록합니다. 릴레이는 대시보드를 제공하는 tapflow 서버입니다. 이 컴퓨터에서 릴레이에 접속할 수 있어야 합니다. 릴레이 설정은 바꾸지 않아도 됩니다. 아직 릴레이에 접속할 수 없다면 [외부 접속](/ko/operate/external-access)을 참고하세요.

AI 에이전트는 MCP 서버로 읽은 스크린샷과 UI 트리 등의 내용을 모델에 보냅니다. Claude Code의 모델과 Codex의 기본 모델처럼 클라우드에서 실행되는 모델을 사용하면 이 내용이 네트워크 밖으로 나갑니다. 네트워크 안에 남아 있어야 하는 데이터로는 테스트를 요청하지 마세요.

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

### Claude Code

`claude mcp add` 명령으로 tapflow를 등록합니다.

```sh
claude mcp add tapflow \
  --env TAPFLOW_RELAY_URL=ws://localhost:4000 \
  --env TAPFLOW_TOKEN=tflw_pat_your_token_here \
  -- tapflow-mcp
```

이 명령은 tapflow를 나만 쓰도록 등록합니다(기본값 `--scope local`). 팀과 등록 설정을 공유하려면 `--scope project`를 추가하세요. 저장소의 `.mcp.json`에 설정을 저장합니다. 이때는 `TAPFLOW_TOKEN`을 제외하고 [토큰을 파일에 보관](#token-file)하세요. `.mcp.json`에 토큰을 넣으면 저장소를 가진 모든 사람이 토큰을 받습니다.

다른 컴퓨터에 있는 릴레이에는 그 주소를 사용합니다. 네트워크 안에서는 `ws://<host>:4000`을 사용하거나 [외부 접속](/ko/operate/external-access)으로 부여한 `wss://` 주소를 사용하세요.

### 그 밖의 MCP 클라이언트 (Cursor, VS Code, Codex) {#다른-mcp-클라이언트-cursor-vs-code-codex}

MCP와 호환되는 클라이언트라면 tapflow를 사용할 수 있습니다. 클라이언트의 MCP 설정에 다음 내용을 추가하세요. 설정 파일의 위치와 `mcpServers` 형태의 사용 여부는 각 클라이언트의 문서를 참고하세요.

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
| `TAPFLOW_TOKEN` | [사전 조건](#사전-조건)에서 만든 PAT입니다. [토큰 파일](#token-file)을 읽으려면 값을 비워 두거나 변수를 제외합니다. | (없음) |
| `TAPFLOW_TOKEN_FILE` | 토큰 파일 경로 | `~/.config/tapflow/credentials.json` |

## 토큰을 파일에 보관 {#token-file}

`TAPFLOW_TOKEN`이 없으면 MCP 서버가 파일에서 토큰을 읽으므로 MCP 등록 설정과 저장소에 토큰을 넣지 않아도 됩니다. `tapflow token set`으로 토큰을 저장하세요. 이 명령은 토큰을 입력받거나 stdin에서 읽고 릴레이에서 확인한 뒤 파일에 씁니다. `tapflow` CLI가 없는 컴퓨터에서는 아래 형식으로 파일을 직접 작성하세요.

```json
{
  "version": 1,
  "relays": {
    "http://localhost:4000": { "token": "tflw_pat_your_token_here" }
  }
}
```

- `TAPFLOW_TOKEN_FILE`이 설정되어 있으면 그 경로의 파일을 사용합니다. 그렇지 않고 `XDG_CONFIG_HOME`이 설정되어 있으면 그 아래의 `tapflow/credentials.json`을 사용하고 둘 다 설정되어 있지 않으면 `~/.config/tapflow/credentials.json`을 사용합니다. 파일은 릴레이 호스트가 아닌 MCP 서버를 실행하는 컴퓨터에 둡니다.
- 릴레이마다 토큰이 따로 있으며 릴레이 주소의 origin을 키로 사용합니다. `ws://`는 `http://`로, `wss://`는 `https://`로 씁니다. `localhost`, `127.0.0.1`, `[::1]`은 `http://localhost:<port>`로 작성한 하나의 항목을 공유합니다.
- 파일에 토큰이 들어 있으므로 본인만 읽을 수 있도록 권한을 `600`으로 유지하세요. 다른 사용자가 파일을 읽을 수 있으면 MCP 서버가 경고합니다. Windows에서는 확인하지 않습니다.

`TAPFLOW_TOKEN`을 설정하면 파일보다 우선하며 파일의 토큰으로 덮어쓰지 않습니다. 등록한 `TAPFLOW_TOKEN`을 파일로 옮기려면 MCP 등록 설정에서 제거하세요.

토큰을 교체하려면 파일에 새 토큰을 쓰세요. 다시 등록하거나 재시작할 필요는 없습니다.

릴레이가 요청을 거부하면 MCP 서버는 그때 파일에 다른 토큰이 들어 있는 경우 요청을 한 번 다시 시도합니다. 토큰이 폐기되면 릴레이가 연결을 즉시 닫습니다. 다음 도구 호출 시 파일을 읽고 토큰이 바뀌었다면 다시 연결합니다. 릴레이가 이전 연결에서 사용하던 세션을 해제하므로 AI 에이전트는 `connect_device`를 다시 호출해야 합니다.

::: details 릴레이 호스트에서 토큰 없이 사용
<a id="without-a-token"></a>

릴레이 호스트에서 MCP 서버를 릴레이 자체 포트에 직접 연결하면 토큰 없이 시작하고 입력을 보낼 수 있지만 화면은 읽을 수 없습니다. HTTP로 읽는 도구에는 토큰이 필요합니다. `screenshot`, `query_ui_tree`, `element`를 지정한 `tap`, 요소를 찾는 `run_flow` 단계, `capture_flow`, `list_builds`, `list_runs`, `get_run`이 여기에 속합니다. 캡처가 열려 있는 동안에는 `type_text`도 HTTP로 화면을 읽으며 토큰이 없으면 입력한 텍스트를 시크릿으로 유지합니다. 따라서 릴레이 호스트에서도 [일반적인 작업 순서](#일반적인-워크플로우)에는 토큰이 필요합니다.

터널이나 컨테이너를 포함해 그 밖의 위치에서는 주소가 `localhost`이더라도 토큰이 없는 연결을 릴레이가 거부합니다. MCP 서버의 첫 요청에서 연결이 거부되면 서버가 종료됩니다. 오류에는 연결을 거부한 릴레이, 토큰 출처, 해결 방법이 표시됩니다.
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

MCP 서버는 AI 에이전트를 실행하는 컴퓨터에서 로컬 프로세스로 동작하며 자체 호스팅 릴레이와 통신합니다. 릴레이는 요청을 아래쪽의 tapflow 에이전트에 전달합니다. tapflow 에이전트는 시뮬레이터와 에뮬레이터를 실행하는 프로세스입니다. Mac에서 실행합니다. Windows에서는 Android 에뮬레이터만 실행할 수 있으며 이 구성은 메인테이너가 테스트하지 않습니다([시스템 요구사항](/ko/operate/requirements#windows)).

::: aside
이 섹션의 문서에서 수식어 없이 "에이전트"라고 쓰면 tapflow 에이전트를 뜻합니다.
:::

## 일반적인 작업 순서 {#일반적인-워크플로우}

등록을 마치면 AI 에이전트에게 "로그인 화면을 테스트해 줘"와 같이 요청하세요. `connect_device`로 기기 세션에 참여하면 AI 에이전트가 기기를 조작하고 `disconnect_device`로 기기를 해제하면 다른 사람이 사용할 수 있습니다. AI 에이전트는 보통 다음 순서로 도구를 호출합니다.

```text
get_testing_guide  → 테스트 범위와 보고 방법 읽기 (테스트 전 한 번)
list_devices       → 사용 가능한 기기와 sessionId 가져오기
connect_device     → 세션 참여, 요청자에게 지켜보기 링크 전달
boot_device        → 기기가 준비될 때까지 대기 (이미 부팅되었다면 건너뜀)
install_app        → 빌드 설치
launch_app         → 앱 실행
query_ui_tree      → 화면 읽기 (시각적인 내용에만 screenshot 사용)
tap / swipe / ...  → 조작
query_ui_tree      → 결과 확인 → 반복
disconnect_device  → 세션 종료, 다른 사람이 기기를 사용할 수 있도록 해제
```

`list_devices`가 기기의 상태를 이미 `"status": "booted"`로 반환하면 `boot_device`를 건너뜁니다. 테스트를 플로우로 저장하려면 AI 에이전트가 먼저 `connect_device`에 `capture: true`를 전달해 캡처를 엽니다. 그런 다음 테스트를 진행하고 `disconnect_device` 전에 `list_captured_steps`와 `capture_flow`를 호출합니다. [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)를 참고하세요.

## AI 에이전트가 받는 안내 {#agent-guidance}

"로그인 화면을 테스트해 줘"처럼 짧게 요청해도 MCP 서버가 AI 에이전트에게 테스트 방법을 알려 주므로 충분합니다. 안내에는 입력, 화면 상태, 탐색, 앱의 수명 주기가 포함되므로 각 사례를 일일이 나열하지 않아도 됩니다. 안내는 두 부분으로 나뉩니다.

- **서버 지침**은 AI 에이전트가 연결할 때 MCP 서버가 한 번 보냅니다. 도구 호출 순서, 스크린샷 대신 `query_ui_tree`로 화면을 읽는 방법, 작업을 마친 뒤 기기를 해제하는 방법, 부팅 거부나 확인되지 않은 입력의 의미가 들어 있습니다.
- <strong>`get_testing_guide`</strong>는 AI 에이전트가 테스트 전에 호출하는 도구입니다. 확인할 사례, 이 도구로 테스트할 수 없는 내용, 발견한 내용을 버그로 판단하기 전 확인하는 방법, 검증한 테스트를 플로우로 저장하는 방법, 보고서 형식이 들어 있습니다.

::: details 서버 지침을 받는 클라이언트와 지침의 크기
MCP 서버 지침을 지원하는 클라이언트는 지침을 AI 에이전트의 컨텍스트에 추가합니다. Claude Code와 VS Code가 지원하며 Gemini CLI는 신뢰할 수 있는 폴더에서 지원합니다. Codex는 tapflow 도구 설명으로 서버 지침의 처음 512자만 읽으므로 가장 중요한 규칙을 앞에 둡니다. `connect_device`의 설명에는 서버 지침을 전혀 받지 않는 클라이언트를 위해 가장 중요한 규칙 두 가지를 반복합니다.

서버 지침은 세션마다 약 1,900자(약 450토큰)입니다. 테스트 가이드는 약 5,800자(약 1,400토큰)이며 AI 에이전트가 호출할 때만 사용합니다.
:::

## AI 에이전트가 조작하는 기기 지켜보기 {#watch-the-device}

AI 에이전트는 테스트를 시작할 때 자신이 조작하는 기기를 실시간으로 지켜볼 수 있는 링크를 알려 줄 것입니다. 이 링크는 `connect_device`가 반환하는 `watchUrl`이며 도구 설명에는 테스트를 요청한 사람에게 링크를 전달하도록 적혀 있습니다. 링크를 받지 못했다면 `watchUrl`을 요청하세요.

링크를 받은 사람은 대시보드에 로그인하면 누구나 지켜볼 수 있습니다. 대시보드에 이 세션들의 목록이 없으므로 링크로만 접속할 수 있습니다. 누가 열었는지에 관계없이 한 세션을 동시에 최대 4개의 브라우저 탭에서 지켜볼 수 있습니다.

지켜보기는 읽기 전용입니다. 클릭한 내용은 기기에 전달되지 않으며 소리도 나오지 않습니다. AI 에이전트가 입력하는 내용은 기기 화면에 표시되므로 팀원에게 보여 주면 안 되는 값으로는 테스트하지 마세요.

팀원이 QA 세션의 기기 목록을 열면 기기가 사용 중으로 표시되고 이유로 **AI agent is driving it**이 나타납니다.

기기 옆의 **Agent activity**에는 AI 에이전트가 하는 일이 발생한 순서대로 표시됩니다.

- 탭이나 스와이프가 전달될 때마다 기기 화면에 파란색으로 표시합니다. 스와이프는 시작점부터 손을 뗀 지점까지 선을 그립니다.
- 텍스트 입력은 글자 수로 표시하며 열린 URL이나 누른 문자 키는 표시하지 않습니다.
- `run_flow`나 `tapflow flow run`으로 플로우를 실행하면 각 단계가 한 행으로 표시되고 그 아래에 단계에서 수행한 동작이 표시됩니다. 단계는 열린 상태로 시작하며 접을 수 있습니다.
- 로그는 최근 100개 항목을 유지하며 저장하지 않으므로 화면을 연 뒤부터 기록합니다.

AI 에이전트의 연결이 잠시 끊기면 이 화면은 마지막 기기 화면을 유지하며 연결이 돌아오기를 기다립니다. AI 에이전트가 `disconnect_device`로 세션을 마치거나 다른 팀원이 기기를 사용하기 시작하면 지켜보기가 종료됩니다. 마지막 화면과 로그는 브라우저 탭을 닫을 때까지 남습니다.

::: details 링크 주소를 정하는 방법
릴레이에 팀원이 열 수 있는 주소가 있으면 터널이나 `relay.url` 주소를 링크에 사용하므로 그대로 팀원에게 공유할 수 있습니다. 그 밖의 경우에는 `relay.url`이 `localhost` 주소인 경우를 포함해 MCP 서버가 연결할 때 사용한 `TAPFLOW_RELAY_URL`로 링크를 만듭니다. 예를 들어 `ws://localhost:4000`으로 연결했다면 링크는 `http://localhost:4000/automation/sessions/`로 시작하며 MCP 서버를 실행하는 컴퓨터에서만 열립니다. 팀원에게 보낼 주소는 [외부 접속](/ko/operate/external-access)을 참고하세요.
:::

## 실패한 실행 수정 {#fix-a-failed-run}

CI에서 `tapflow flow run`이 실패하면 AI 에이전트가 실행 기록을 읽고 플로우를 수정할 수 있습니다. "어젯밤 실패한 CI 실행을 고쳐 줘"와 같이 요청하면 AI 에이전트가 다음 순서로 도구를 사용합니다.

```text
list_runs   → 실패한 실행 찾기 (status: failed)
get_run     → 실패한 단계와 이유, 당시 화면, 플로우 파일 경로 확인
(edit)      → 기록된 경로의 YAML 수정
run_flow    → 수정한 플로우를 기기에서 재생해 확인
```

- 기록된 플로우 파일 경로는 `tapflow flow run`이나 `run_flow`에 전달한 경로입니다. 명령을 실행한 디렉터리를 기준으로 하며 CI 실행에서는 CI 작업의 작업 디렉터리가 기준입니다. AI 에이전트는 자체 체크아웃에서 파일을 찾습니다.
- 실행 기록은 읽기만 합니다. AI 에이전트가 `run_flow`로 직접 플로우를 재생하며 CI 작업은 다시 실행하지 않습니다.
- `get_run`은 실행 기록과 함께 실패한 플로우 최대 4개의 스크린샷을 반환하며 스크린샷 합계는 최대 4MB입니다. 통과한 플로우의 마지막 화면과 동영상은 포함하지 않습니다. 확인하려면 결과의 `url`에서 실행 페이지를 여세요.
- `failureKind`가 `environment`인 실패는 앱이나 플로우가 아니라 기기, tapflow 에이전트, 릴레이에서 발생한 실패입니다. 플로우에서 수정할 내용은 없습니다.

결과의 `url`은 MCP 서버가 연결할 때 사용한 `TAPFLOW_RELAY_URL`로 만듭니다. 지켜보기 링크와 달리 릴레이의 공개 주소를 사용하지 않습니다. 따라서 `ws://relay:4000`처럼 컨테이너 네트워크 안에서 사용하는 이름으로 연결한 서버는 브라우저에서 열 수 없는 링크를 받습니다.

실행 기록을 남기는 시점과 대시보드에 표시하는 내용은 [플로우 실행 기록 (Flow Runs)](/ko/automation/runs)을 참고하세요.

## 사용 가능한 도구

### 기기와 세션 {#tools-devices}

| 도구 | 설명 |
|------|-------------|
| `list_devices` | 연결된 시뮬레이터와 에뮬레이터를 `sessionId`와 함께 나열합니다. |
| `connect_device` | 세션에 참여합니다. 기기를 조작하기 전에 필요합니다. [지켜보기 링크](#watch-the-device)인 `watchUrl`을 반환합니다. `capture: true`를 지정하면 플로우를 만들 수 있도록 AI 에이전트의 동작을 기록하며 `capture: false`는 기록을 종료합니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)). |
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
| `tap` | 요소를 탭하거나 트리에 이름이 없는 스크린샷 좌표를 탭합니다. `element`에는 `query_ui_tree`의 식별자나 라벨을 지정합니다. 요소를 탭할 때는 기기가 터치가 닿는다고 판단한 위치를 사용하므로 중심을 덮은 탭 바나 시트가 탭을 가로채지 않습니다. 요소가 가려져 있다면 탭에 실패하고 무엇이 가리는지 표시합니다. 오래된 tapflow 에이전트처럼 이를 판단할 수 없는 기기에는 요소 프레임의 중심을 전달하며 결과의 `reach`는 `unchecked`입니다. `holdMs`는 길게 누를 때 사용합니다. Android의 adb 대체 경로에서는 현재 버전의 에이전트가 필요합니다([요소 길게 누르기](/ko/automation/flows#holding-an-element)). |
| `swipe` | 두 좌표 사이를 스와이프합니다. |
| `type_text` | 포커스된 필드에 텍스트를 입력합니다. |
| `press_key` | 키보드 키를 누릅니다. |
| `press_button` | 하드웨어 버튼을 누릅니다. 홈, 잠금 버튼 등이 있습니다. |

### 앱 {#tools-apps}

| 도구 | 설명 |
|------|-------------|
| `list_builds` | 릴레이에 있는 앱과 빌드를 나열합니다. `install_app`과 `launch_app`에 사용할 `buildId`를 여기서 가져옵니다. |
| `install_app` | 빌드를 설치합니다. 최대 2분 기다립니다. |
| `launch_app` | 설치된 앱을 실행합니다. 최대 15초 기다립니다. 호출이 반환되었다고 해서 첫 화면이 표시되었다는 뜻은 아닙니다. iOS에서는 프로세스가 시작되었다는 뜻이고 Android에서는 첫 프레임이 표시되었다는 뜻이며 스플래시 화면일 수 있습니다. 따라서 AI 에이전트는 다음으로 트리를 읽는 것이 좋습니다. `arguments`와 `env`로 [실행 인자](/ko/automation/flows#launch-arguments)를 전달합니다. 결과의 `applied`에는 [기본 실행 설정](/ko/reference/configuration#launch-defaults)을 포함해 앱이 받은 키가 표시됩니다. |

### 플로우와 실행 기록 {#tools-flows}

| 도구 | 설명 |
|------|-------------|
| `run_flow` | YAML 플로우를 결정적으로 재생합니다. 추가 모델 호출은 없습니다. AI 에이전트가 기기를 핀치하거나 회전하거나 접을 때도 이 도구를 사용합니다. [`pinch`](/ko/automation/flows#pinch), [`setOrientation` 또는 `setPosture`](/ko/automation/flows#orientation-and-posture) 단계를 사용합니다. |
| `list_captured_steps` | 열린 캡처의 단계에 번호를 붙여 보여 주고 각 단계의 이름을 정한 기준과 기대할 수 있는 요소를 표시합니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)). |
| `capture_flow` | AI 에이전트가 선택한 캡처 단계로 플로우를 만들고 CI와 같이 기기를 초기화한 뒤 재생합니다. 통과한 경우에만 YAML을 반환합니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)). |
| `list_runs` | `tapflow flow run`이 릴레이에 남긴 실행 기록을 최신순으로 나열합니다. 기본으로 한 번에 10개를 표시하며 상태, 빌드, 플로우 이름, CI 또는 로컬로 필터링할 수 있습니다. |
| `get_run` | 실행 기록 하나를 읽습니다. 실패한 각 플로우의 단계, 실패 메시지, 파일 경로와 최대 4개 실패 플로우의 스크린샷을 반환합니다. 통과한 플로우는 단계 수를 반환합니다. |
| `get_testing_guide` | 이 도구로 모바일 기능을 테스트하는 방법을 안내합니다. 확인할 사례, 여기서 테스트할 수 없는 내용, 잘못된 버그 판정을 피하는 방법, 검증한 플로우를 저장하는 방법, 보고서 형식이 들어 있습니다. |

## 관련 문서 {#related}

- [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture): AI 에이전트가 진행한 테스트를 재생으로 검증한 플로우로 저장하는 방법을 안내합니다.
- [CI에서 탐색적 실행](/ko/ai-agents/exploratory-runs): AI 에이전트의 판정에 따라 통과하거나 실패하는 CI 단계를 추가하는 방법을 안내합니다.
- [플로우 레퍼런스](/ko/automation/flows): `run_flow`가 재생하는 플로우 파일 형식을 안내합니다.
- [외부 접속](/ko/operate/external-access): Tailscale이나 VPS를 사용해 다른 컴퓨터에서 릴레이에 접속하는 방법을 안내합니다.
