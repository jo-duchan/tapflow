---
title: CI에서 탐색적 실행
description: "아직 플로우가 없는 시나리오를 CI에서 확인합니다. AI 에이전트가 매번 모델로 화면을 판정하므로 결과가 실행마다 달라질 수 있고 모델 API를 호출합니다."
---

# CI에서 탐색적 실행

아직 플로우가 없는 시나리오도 CI에서 확인할 수 있습니다. AI 에이전트가 기기에서 앱을 테스트하고 그 판정에 따라 CI 단계가 통과하거나 실패합니다.

AI 에이전트는 실행할 때마다 모델 API를 호출해 화면을 판정하므로 같은 시나리오도 판정 결과가 달라질 수 있습니다. 빌드할 때마다 확인하는 시나리오라면 [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)로 시나리오를 테스트하고 그 테스트를 플로우로 저장해 달라고 AI 에이전트에게 요청하세요. 저장한 플로우는 [CI에서 모델 호출 없이 재생](/ko/automation/ci)할 수 있습니다.

AI 에이전트는 스크린샷이나 열어 본 저장소 파일처럼 읽은 내용을 모델 서비스로 보냅니다. 아래 예제에서는 Anthropic API입니다. 이런 화면이나 파일을 그 모델 서비스로 보낼 수 없다면 탐색적 실행을 사용하지 마세요.

## 사전 조건 {#prerequisites}

이 예제에서는 GitHub Actions에서 Claude Code를 사용합니다.

| 요구사항 | 참고 |
|-------------|-------|
| tapflow 릴레이 | CI가 실행될 때마다 CI 러너에서 접속할 수 있어야 하고 tapflow 에이전트가 연결되어 있어야 합니다. tapflow 에이전트는 시뮬레이터와 에뮬레이터를 실행하는 프로세스로, 보통 Mac에서 실행합니다. 릴레이 주소(`ws://` 또는 `wss://`)는 `TAPFLOW_RELAY_URL` CI 시크릿으로 저장하세요. |
| 부팅된 iOS 시뮬레이터 | 예제 프롬프트가 부팅된 시뮬레이터에 연결합니다. CI 단계가 실행되기 전에 부팅해 두세요. |
| `TAPFLOW_TOKEN` | 개인 액세스 토큰(PAT)입니다. **Settings → Tokens**에서 API 유형(`view, builds:write`)으로 만드세요. 이 화면은 Admin, Developer, QA가 열 수 있습니다. 토큰은 CI 시크릿으로 저장하세요. |
| `ANTHROPIC_API_KEY` | Claude Code가 이 키로 Anthropic API에 인증합니다. CI 시크릿으로 저장하세요. |
| MCP 서버와 Claude Code | 작업 안에서 둘 다 설치하세요. `npm install -g @tapflowio/mcp-server @anthropic-ai/claude-code`(Node.js 22.14 이상) npm 12 이상에서는 `--allow-scripts=@anthropic-ai/claude-code`를 추가하세요. 추가하지 않으면 `claude`가 실행되지 않습니다. |
| `.mcp.json` | MCP 서버를 등록하는 파일로, 저장소 루트에 둡니다. [AI 에이전트로 플로우 작성](/ko/automation/ci#authoring-flows-with-an-agent)에 있는 파일을 쓰세요. 이 파일의 설정으로 MCP 서버가 CI 단계의 `TAPFLOW_RELAY_URL`과 `TAPFLOW_TOKEN`을 받으므로 AI 에이전트는 빌드를 올린 릴레이에 접속합니다. |
| 러너 도구 | 아래 CI 단계에서 쓰는 `bash`, `curl`, `jq` |

GitHub 호스팅 러너는 기본적으로 LAN에 있는 릴레이에 접속할 수 없습니다. 같은 네트워크에서 자체 호스팅 러너를 쓰거나 [외부 접속](/ko/operate/external-access)을 설정해 네트워크 밖에서 릴레이에 접속할 수 있게 하세요.

## CI 단계 추가 {#add-the-step}

`MyApp.app.zip`을 빌드하는 CI 단계 뒤에 아래 단계를 추가하세요. 이 단계는 빌드를 업로드하고 부팅된 iOS 시뮬레이터에서 홈 화면에 Welcome 제목이 표시되는지 Claude Code에게 확인을 요청합니다. CI 단계는 Claude Code가 답변 마지막 줄에 쓴 판정에 따라 통과하거나 실패합니다.

```yaml
      - name: Exploratory check
        shell: bash
        env:
          TAPFLOW_RELAY_URL: ${{ secrets.TAPFLOW_RELAY_URL }}
          TAPFLOW_TOKEN: ${{ secrets.TAPFLOW_TOKEN }}
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
        run: |
          set -eo pipefail
          # The MCP server takes the relay's ws:// address. The upload API is the same relay over http.
          RELAY_HTTP="${TAPFLOW_RELAY_URL/#ws/http}"
          BUILD_ID=$(curl -sf -X POST "$RELAY_HTTP/api/v1/builds" \
            -H "Authorization: Bearer $TAPFLOW_TOKEN" \
            -F "file=@MyApp.app.zip" | jq -er '.id')
          [[ "$BUILD_ID" =~ ^[0-9]+$ ]]

          claude --mcp-config .mcp.json --allowedTools "mcp__tapflow" -p "
            List available devices and connect to a booted iOS simulator.
            Install build $BUILD_ID and launch the app.
            Read the screen and check that the home screen shows the Welcome title.
            Do only this check. Do not save a flow or clear the app's data.
            Disconnect from the device when you are done.
            End your answer with one line: TAPFLOW_VERDICT: pass, or TAPFLOW_VERDICT: fail followed by the reason.
          " | tee claude-output.txt

          tail -n 1 claude-output.txt | grep -Eq '^TAPFLOW_VERDICT: pass[[:space:]]*$'
```

프롬프트의 확인 내용을 원하는 시나리오로 바꾸세요([프롬프트 작성](#write-the-prompt)). 플로우 저장과 앱 데이터 삭제를 막는 줄은 남겨 두세요. 플로우를 저장하면 팀원도 쓰는 기기가 초기화됩니다. 더 넓게 탐색하게 하려면 "Do only this check"는 빼도 되며 이때는 아래처럼 실행 상한을 두세요. 단계의 나머지 부분은 다음과 같이 동작합니다.

- **먼저 업로드합니다.** AI 에이전트가 앱을 설치할 때 쓰는 MCP 서버의 `install_app` 도구는 러너의 파일이 아니라 릴레이에 이미 올라온 빌드의 ID를 받습니다. 그래서 CI 단계는 먼저 [빌드 API](/ko/operate/ci-distribution)로 `MyApp.app.zip`을 업로드하고 반환된 ID를 프롬프트에 넣습니다. 업로드에 실패하면 `claude`를 실행하기 전에 CI 단계가 멈춥니다.
- **도구를 승인합니다.** `claude -p`로 실행하면 도구 호출을 승인할 사람이 없으므로 승인이 필요한 호출은 거부됩니다. `--allowedTools "mcp__tapflow"`는 tapflow MCP 서버의 도구를 미리 승인합니다. 이 옵션이 AI 에이전트를 tapflow 도구로 제한하지는 않습니다. Claude Code 설정에서 이미 허용한 도구와 파일 읽기처럼 승인이 필요 없는 도구도 실행됩니다.
- **판정 결과를 확인합니다.** `claude`는 앱에 문제가 있다고 답해도 답변을 마치면 `0`으로 종료합니다. 그래서 CI 단계는 종료 코드 대신 출력의 마지막 줄을 확인하고 `TAPFLOW_VERDICT: pass`일 때만 통과합니다. 실패 판정, 판정 없음, 실행이 도중에 멈춘 경우는 모두 CI 단계가 실패합니다. 실패 이유가 담긴 답변은 작업 로그에서 볼 수 있습니다.

CI 단계의 통과 여부는 AI 에이전트의 판정에만 따릅니다. tapflow는 AI 에이전트가 어떤 도구를 호출했는지, 무엇을 읽었는지 확인하지 않으며 작업 로그에는 최종 답변만 남습니다. 기기, 릴레이, 세션에 문제가 있어도 CI 단계가 실패하므로 앱 버그로 보기 전에 실패 이유를 확인하세요.

MCP 서버는 AI 에이전트에게 여러 항목을 확인하도록 안내하므로 프롬프트만 보고 예상한 것보다 실행이 오래 걸릴 수 있습니다. 플로우는 프롬프트에서 요청했을 때만 저장하도록 안내합니다. 위 프롬프트는 한 가지 항목만 확인하고 플로우는 저장하지 말라고 요청하지만 AI 에이전트가 그대로 따르지 않을 수도 있습니다. 실행 시간을 제한하려면 CI 단계에 `timeout-minutes`를 설정하세요. Claude Code가 모델 API에 쓰는 비용을 제한하려면 `claude`에 `--max-budget-usd`를 넘기세요. AI 에이전트가 연결을 해제하기 전에 실행이 멈추면 MCP 서버의 연결이 닫힐 때 릴레이가 기기를 해제합니다.

## 프롬프트 작성 {#write-the-prompt}

어디를 탭할지보다 확인할 결과를 설명하고 화면의 제목이나 버튼처럼 결과를 보여 주는 요소를 지정하세요. "홈 화면에 Welcome 제목이 표시되는지 확인하세요"라는 지시는 레이아웃이 바뀌어도 유효합니다. "목록의 세 번째 항목을 탭하세요"라는 지시는 목록이 바뀌면 깨집니다. CI 단계는 답변의 마지막 줄만 읽으므로 `TAPFLOW_VERDICT` 줄로 답변을 끝내라는 지시는 그대로 두세요.

## 관련 문서

- [CI에서 플로우 실행](/ko/automation/ci): 저장한 플로우를 모델 호출 없이 결정적으로 재생하는 CI 방식을 안내합니다.
- [MCP 서버](/ko/ai-agents/mcp-server): MCP 서버 설치, AI 에이전트 연결, 사용 가능한 도구를 안내합니다.
