---
title: CI에서 탐색적 실행
description: "CI에서 실행할 때마다 AI 에이전트가 앱 화면을 판단합니다. 실행마다 결과가 달라질 수 있고 API 호출 비용이 들므로 아직 플로우로 확정하지 않은 시나리오에 적합합니다."
status: experimental
---

# CI에서 탐색적 실행

탐색적 실행을 사용하면 CI 작업에서 AI 에이전트가 앱 화면을 보고 판단하게 할 수 있습니다. 새로 살펴보는 화면처럼 아직 플로우로 저장하지 않은 시나리오에 씁니다.

AI 에이전트가 실행할 때마다 모델로 화면을 읽으므로 실행마다 결과가 달라질 수 있으며 매번 API 호출 비용이 듭니다. 빌드할 때마다 확인하는 시나리오라면 [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)로 AI 에이전트가 플로우를 저장하도록 하세요. 그러면 CI가 모델 호출 없이 플로우를 [재생](/ko/automation/ci)합니다.

## 사전 조건 {#prerequisites}

| 요구사항 | 참고 |
|-------------|-------|
| tapflow 릴레이(상시 실행) | CI 러너에서 접속할 수 있어야 하며 tapflow 에이전트와 기기가 준비되어 있어야 합니다. 주소(`ws://` 또는 `wss://`)를 CI의 `TAPFLOW_RELAY_URL` 시크릿에 저장하세요. 호스팅 러너는 LAN의 릴레이에 접속할 수 없습니다. 그 네트워크에 자체 호스팅 러너를 두거나 [외부 접속](/ko/operate/external-access)의 방법으로 릴레이에 주소를 부여하세요. |
| `TAPFLOW_TOKEN` | **Settings → Tokens**에서 만든 API 유형 개인 액세스 토큰(PAT, `view, builds:write`)입니다. Tokens 페이지는 Admin, Developer, QA에게 표시됩니다. CI 시크릿으로 저장하세요. |
| `ANTHROPIC_API_KEY` | 예제에서 `claude` 로그인에 사용합니다. CI 시크릿으로 저장하세요. |
| MCP 서버 | 작업에서 `npm install -g @tapflowio/mcp-server`를 실행하고 저장소 루트의 `.mcp.json`에 서버를 등록합니다. [AI 에이전트로 플로우 작성](/ko/automation/ci#authoring-flows-with-an-agent)의 설정은 작업 단계의 `TAPFLOW_RELAY_URL`과 `TAPFLOW_TOKEN`을 MCP 서버에 전달합니다. 그래서 AI 에이전트는 작업 단계가 빌드를 업로드한 바로 그 릴레이에 접속합니다. |
| Claude Code CLI | `npm install -g @anthropic-ai/claude-code` |

## 단계 추가 {#add-the-step}

아래 단계는 GitHub Actions에서 `bash`, `curl`, `jq`가 있는 러너를 사용하며 `MyApp.app.zip`을 빌드하는 단계 뒤에 둡니다. 빌드를 업로드하고 Claude Code에게 부팅된 iOS 시뮬레이터에서 메인 화면을 확인하도록 요청합니다. 단계의 성공 여부는 Claude Code가 마지막에 쓴 판정으로 결정합니다.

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

단계의 성공과 실패가 실제 결과를 따르게 하는 부분은 세 가지입니다.

- `install_app`은 러너에 있는 파일이 아니라 릴레이에 이미 있는 빌드를 ID로 지정해 설치합니다. 그래서 이 단계는 앞 단계가 만든 빌드(여기서는 `MyApp.app.zip`)를 먼저 [빌드 API](/ko/operate/ci-distribution)로 업로드하고 반환받은 ID를 AI 에이전트에게 전달합니다. `TAPFLOW_TOKEN`은 API 유형 토큰이므로 업로드할 수 있습니다. 업로드에 실패하면 `pipefail`과 ID 검사로 `claude`를 실행하기 전에 단계가 중단됩니다.
- `claude -p` 실행에는 도구 호출을 승인할 사람이 없으므로 승인이 필요한 호출은 거부됩니다. `--allowedTools "mcp__tapflow"`는 tapflow MCP 서버의 도구를 미리 승인합니다. 다른 도구는 추가하지 않으므로 승인이 필요한 다른 호출은 여전히 거부됩니다.
- `claude`는 앱에 문제가 있다는 답변을 했더라도 답변을 마치면 `0`으로 종료합니다. 대신 마지막 줄로 단계의 성공 여부를 결정합니다. 출력의 마지막 줄이 `TAPFLOW_VERDICT: pass`일 때만 성공하므로 실행이 일찍 끝났거나 판정을 쓰지 않았거나 실패로 끝난 경우에도 단계가 실패합니다.

## 프롬프트 작성 {#write-the-prompt}

수행할 탭 동작보다 확인할 결과를 설명하세요. "홈 화면이 로드됐는지 확인해 줘"라는 요청은 UI가 바뀌어도 유효하지만 "목록의 세 번째 항목을 탭해 줘"라는 요청은 목록이 바뀌면 유효하지 않습니다. 답변을 `TAPFLOW_VERDICT` 줄로 끝내라는 지시는 유지하세요. 이 단계는 답변의 그 줄만 읽습니다.

## 관련 문서

- [CI에서 플로우 실행](/ko/automation/ci): 저장한 플로우를 모델 호출 없이 매번 같은 방식으로 재생하는 CI 경로를 안내합니다.
- [MCP 서버](/ko/ai-agents/mcp-server): 설치, AI 에이전트 연결과 도구를 안내합니다.
