---
title: CI에서 탐색적 실행
description: "아직 플로우가 없는 시나리오를 CI에서 실행합니다. AI 에이전트가 실행할 때마다 앱 화면을 판정합니다. 실행마다 결과가 달라질 수 있으며 매번 모델의 API를 호출합니다."
status: experimental
---

# CI에서 탐색적 실행

탐색적 실행에서는 아직 플로우가 없는 시나리오의 앱 화면을 AI 에이전트가 판정하고 그 결과에 따라 CI 단계가 통과하거나 실패합니다.

AI 에이전트가 실행할 때마다 모델로 화면을 읽으므로 실행마다 결과가 달라질 수 있으며 매번 모델의 API를 호출합니다. 빌드마다 확인하는 시나리오라면 [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)로 AI 에이전트에게 테스트를 요청하고 테스트를 플로우로 저장하세요. 그러면 CI가 모델을 호출하지 않고 [플로우를 재생합니다](/ko/automation/ci).

실행할 때마다 AI 에이전트가 읽은 스크린샷 등의 내용을 모델에 보냅니다. 화면이 네트워크 밖으로 나가면 안 되는 빌드에서는 탐색적 실행을 사용하지 마세요.

## 사전 조건 {#prerequisites}

| 요구사항 | 설명 |
|-------------|-------|
| tapflow 릴레이(상시 실행) | CI 러너에서 릴레이에 접속할 수 있어야 합니다. 릴레이에는 tapflow 에이전트가 연결되어 있어야 하며 아래 예제에서는 iOS 시뮬레이터가 부팅되어 있어야 합니다. 릴레이 주소(`ws://` 또는 `wss://`)를 `TAPFLOW_RELAY_URL` CI 시크릿으로 저장합니다. |
| `TAPFLOW_TOKEN` | API 유형 개인 액세스 토큰(PAT)이 필요합니다(`view, builds:write`). Admin, Developer, QA가 열 수 있는 **Settings → Tokens**에서 만듭니다. 토큰을 CI 시크릿으로 저장합니다. |
| `ANTHROPIC_API_KEY` | Claude Code가 Anthropic API에 로그인할 때 사용합니다. CI 시크릿으로 저장합니다. |
| MCP 서버 | 작업에서 `npm install -g @tapflowio/mcp-server`를 실행하고 저장소 루트의 `.mcp.json`에 MCP 서버를 등록합니다. [AI 에이전트로 플로우 작성](/ko/automation/ci#authoring-flows-with-an-agent)의 설정을 사용하세요. 이 설정이 MCP 서버에 CI 단계의 `TAPFLOW_RELAY_URL`과 `TAPFLOW_TOKEN`을 전달하므로 AI 에이전트가 빌드를 올린 릴레이에 접속합니다. |
| Claude Code CLI | `npm install -g @anthropic-ai/claude-code` |
| 러너 도구 | 아래 CI 단계에서 사용하는 `bash`, `curl`, `jq`가 필요합니다. |

GitHub가 호스팅하는 러너는 LAN에 있는 릴레이에 접속할 수 없습니다. 그 네트워크에서 자체 호스팅 러너를 사용하거나 [외부 접속](/ko/operate/external-access)을 설정해 릴레이에 주소를 부여하세요.

## CI 단계 추가 {#add-the-step}

아래 CI 단계는 GitHub Actions에서 `MyApp.app.zip`을 빌드하는 단계 뒤에 사용합니다. 빌드를 올리고 Claude Code에게 부팅된 iOS 시뮬레이터에서 메인 화면을 확인하도록 요청한 뒤 Claude Code가 마지막에 쓴 판정에 따라 통과하거나 실패합니다.

```yaml
      - name: Exploratory check
        env:
          TAPFLOW_RELAY_URL: ${{ secrets.TAPFLOW_RELAY_URL }}
          TAPFLOW_TOKEN: ${{ secrets.TAPFLOW_TOKEN }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
        run: |
          set -o pipefail
          # The MCP server takes the relay's ws:// address; the upload API is the same relay over http.
          RELAY_HTTP="${TAPFLOW_RELAY_URL/#ws/http}"
          BUILD_ID=$(curl -sf -X POST "$RELAY_HTTP/api/v1/builds" \
            -H "Authorization: Bearer $TAPFLOW_TOKEN" \
            -F "file=@MyApp.app.zip" | jq -er '.id')
          [[ "$BUILD_ID" =~ ^[0-9]+$ ]]

          claude --mcp-config .mcp.json --allowedTools "mcp__tapflow" -p "
            List available devices and connect to a booted iOS simulator.
            Install build $BUILD_ID and launch the app.
            Read the screen and check that the main screen loaded correctly.
            Disconnect from the device when you are done.
            End your answer with one line: TAPFLOW_VERDICT: pass, or TAPFLOW_VERDICT: fail followed by the reason.
          " | tee claude-output.txt

          tail -n 1 claude-output.txt | grep -Eq '^TAPFLOW_VERDICT: pass[[:space:]]*$'
```

이 CI 단계의 결과는 다음 세 부분으로 결정됩니다.

- `install_app`은 러너의 파일이 아니라 릴레이에 이미 있는 빌드를 ID로 설치합니다. 그래서 CI 단계는 먼저 앞 단계에서 만든 빌드(여기서는 `MyApp.app.zip`)를 [빌드 API](/ko/operate/ci-distribution)로 올리고 반환된 ID를 AI 에이전트에 전달합니다. 업로드에 실패하면 `pipefail`과 ID 확인으로 `claude`를 실행하기 전에 CI 단계가 중단됩니다.
- `claude -p` 실행 중에는 도구 호출을 승인할 사람이 없으므로 승인이 필요한 호출은 거부됩니다. `--allowedTools "mcp__tapflow"`는 tapflow MCP 서버의 도구를 미리 승인합니다. 다른 도구는 추가하지 않으므로 셸 명령 실행처럼 Claude Code 자체 도구를 호출하면 거부됩니다.
- `claude`는 앱에 문제가 있다는 답변을 써도 답변을 마치면 `0`으로 종료합니다. 대신 출력의 마지막 줄이 `TAPFLOW_VERDICT: pass`일 때만 CI 단계가 통과합니다. 그래서 실행이 일찍 끝나거나 판정을 쓰지 않거나 실패 판정으로 끝나도 CI 단계가 실패합니다. 답변은 작업 로그에 남고 실패라면 그 이유도 함께 있습니다.

## 프롬프트 작성 {#write-the-prompt}

어디를 탭할지보다 확인할 결과를 설명하고 화면의 제목이나 버튼처럼 결과를 보여 주는 요소를 지정하세요. "홈 화면에 Welcome 제목이 표시되는지 확인해 줘"는 레이아웃이 바뀌어도 유효하지만 "목록의 세 번째 항목을 탭해 줘"는 목록이 바뀌면 동작하지 않습니다. 답변을 `TAPFLOW_VERDICT` 줄로 끝내라는 지시는 유지하세요. CI 단계는 답변의 마지막 줄만 읽습니다.

## 관련 문서

- [CI에서 플로우 실행](/ko/automation/ci): 저장한 플로우를 모델 호출 없이 재생하는 결정적 CI 방식을 안내합니다.
- [MCP 서버](/ko/ai-agents/mcp-server): MCP 서버 설치와 AI 에이전트 연결, 도구를 안내합니다.
