---
title: CI에서 플로우 실행
description: "CI에서 빌드마다 저장한 플로우를 tapflow flow run으로 재생합니다. 재생할 때 AI 모델은 호출하지 않으며 플로우는 Flow Capture나 AI 에이전트로 만들거나 직접 작성할 수 있습니다."
---

# CI에서 플로우 실행

<a id="ci-cd에서-mcp-활용하기"></a>

CI 잡에서 새 빌드를 릴레이에 업로드하고 저장한 [플로우](/ko/automation/flows)를 `tapflow flow run`으로 재생할 수 있습니다. 재생할 때는 AI 모델을 호출하지 않으므로 모델 API 호출 비용이 들지 않고 플로우에 적힌 단계만 매번 같은 규칙으로 실행합니다. 다만 단계의 통과 여부는 화면이 로드되는 속도나 앱 서버가 반환하는 값처럼 실행 중 앱과 기기가 어떻게 동작하는지에 따라 달라집니다. 실행마다 AI 모델이 화면을 읽게 하려면 [CI에서 탐색적 실행](/ko/ai-agents/exploratory-runs)을 참고하세요.

## 빌드마다 플로우 재생 {#deterministic-replay-—-the-main-ci-path}

<a id="결정적-재생-—-ci의-주경로"></a>
<a id="ci에서-실행"></a>

다음이 필요합니다.

| 항목 | 설명 |
|---|---|
| 릴레이에 접근할 수 있는 CI 러너 | 릴레이와 같은 네트워크의 self-hosted 러너 또는 [외부 접속](/ko/operate/external-access)을 설정해 외부에서 접속할 수 있는 릴레이가 필요합니다. GitHub 호스팅 러너는 기본적으로 LAN의 릴레이에 접속할 수 없습니다. |
| CI 러너 도구 | `tapflow` CLI와 업로드에 쓸 `bash`, `curl`, `jq`가 필요합니다. |
| 기기 | tapflow 에이전트가 실행 중인 머신의 시뮬레이터나 에뮬레이터가 필요합니다. 플로우 실행 전에 기기를 초기화하므로 아래 내용을 참고해 아무도 직접 테스트하고 있지 않은 기기를 사용하세요. |
| 릴레이 주소 | 릴레이의 `ws://` 또는 `wss://` 주소를 리포지토리 시크릿 `TAPFLOW_RELAY_URL`에 넣습니다. |
| 토큰 | Viewer가 아닌 사용자의 API 유형 토큰(`view, builds:write`)을 리포지토리 시크릿 `TAPFLOW_TOKEN`에 넣습니다. 잡에서 이 토큰으로 빌드를 업로드하고 실행을 기록할 수 있습니다. |
| 플로우 | 리포지토리에 있는 YAML 파일이 필요합니다. `.tapflow/flows/`에 둘 수 있습니다. |

아래 잡을 추가하세요. `MyApp.app.zip`은 앞선 단계에서 만든 빌드로 바꾸고(Android는 `.apk`) `--device`는 플로우를 실행할 기기의 이름으로 바꾸세요.

```yaml
name: Flow smoke test

on:
  workflow_dispatch:
  push:
    branches: [main]

jobs:
  smoke:
    runs-on: [self-hosted, macos]

    steps:
      - uses: actions/checkout@v4

      # ... build MyApp.app.zip ...

      - name: Run flows
        shell: bash
        env:
          TAPFLOW_RELAY_URL: ${{ secrets.TAPFLOW_RELAY_URL }}
          TAPFLOW_TOKEN: ${{ secrets.TAPFLOW_TOKEN }}
        run: |
          set -eo pipefail
          # The upload API is the same relay over http.
          RELAY_HTTP="${TAPFLOW_RELAY_URL/#ws/http}"
          BUILD_ID=$(curl -sf -X POST "$RELAY_HTTP/api/v1/builds" \
            -H "Authorization: Bearer $TAPFLOW_TOKEN" \
            -F "file=@MyApp.app.zip" | jq -er '.id')
          [[ "$BUILD_ID" =~ ^[0-9]+$ ]]

          # flow run does not read TAPFLOW_RELAY_URL, so pass it with --relay.
          tapflow flow run .tapflow/flows/*.yaml \
            --relay "$TAPFLOW_RELAY_URL" \
            --device "iPhone 16 Pro" \
            --build "$BUILD_ID" \
            --junit report.xml

      - name: Publish report
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: flow-results
          path: |
            report.xml
            .tapflow/artifacts/
```

`Run flows` CI 단계는 다음 세 가지 일을 합니다.

- **빌드를 업로드합니다.** `tapflow flow run`은 릴레이에 이미 올라온 빌드를 ID로 골라 설치하므로 CI 단계는 먼저 `POST /api/v1/builds`로 파일을 업로드하고([CI에서 빌드 올리기](/ko/operate/ci-distribution)) 반환된 ID를 `--build`에 넘깁니다. 업로드가 실패하면 플로우를 실행하기 전에 CI 단계가 멈춥니다.
- **초기화한 기기에서 플로우를 재생합니다.** 기본적으로 첫 플로우를 실행하기 전에 기기를 한 번 초기화해 이전 실행이 남긴 앱 상태를 지웁니다. iOS에서는 시뮬레이터의 모든 앱에 속한 키체인과 개인정보 권한도 초기화합니다. 플랫폼별 초기화 항목은 [`tapflow flow run`](/ko/reference/cli#tapflow-flow-run)에 나와 있습니다. 초기화에 실패하면 알림을 남기고 초기화 없이 실행을 계속합니다. `--relay`가 없으면 `ws://localhost:4000`에 연결합니다. 토큰은 `TAPFLOW_TOKEN`에서 가져옵니다.
- **종료 코드를 반환합니다.** `0`은 실행한 플로우가 모두 통과했다는 뜻이고 `1`은 플로우가 앱에서 실패했다는 뜻입니다. `2`는 기기, 에이전트, 릴레이 또는 명령줄 사용 오류 같은 환경 문제를 가리킵니다. `1`이나 `2`를 반환하면 잡이 실패합니다. [종료 코드](/ko/automation/flows#exit-codes)는 플로우 레퍼런스에 나와 있습니다. flaky 플로우 때문에 잡이 실패하지 않게 하려면 [`--retries`](/ko/automation/flows#retries)를 추가하세요.

`Publish report`는 플로우가 실패해도 실행되며(`if: always()`) JUnit 리포트와 실패한 플로우의 스크린샷을 보관합니다. 실행은 대시보드의 [플로우 실행 기록 (Flow Runs)](/ko/automation/runs) 페이지에도 기록됩니다. 여기에서 플로우별 결과와 `tapflow flow run`이 남긴 스크린샷과 영상을 열어 볼 수 있습니다. CI에서 `tapflow flow run`은 릴레이 주소가 로그에 남지 않도록 링크 대신 실행 ID를 출력합니다.

<a id="팁"></a>

각 잡이 서로 다른 기기를 사용하면 여러 잡을 같은 릴레이에서 동시에 실행할 수 있습니다. 다른 세션이 이미 사용 중인 기기를 지정하면 실행이 종료 코드 `2`로 실패합니다. 릴레이가 고른 여러 기기에 플로우를 나눠 실행하려면 `--parallel`을 사용하세요([`tapflow flow run`](/ko/reference/cli#tapflow-flow-run)).

## 플로우를 만드는 방법 {#authoring-flows-with-an-agent}

플로우는 다음 방법으로 만들 수 있습니다.

- **대시보드의 Flow Capture**: 팀원이 QA 세션에서 탭하고 입력한 내용을 플로우로 저장합니다([Flow Capture](/ko/testing/flow-capture)).
- **AI 에이전트**: Claude Code 같은 AI 에이전트가 MCP로 앱을 테스트하고 진행한 테스트를 플로우로 저장합니다([AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)).
- **직접 작성**: YAML을 직접 작성하거나 편집합니다([플로우 레퍼런스](/ko/automation/flows)).

AI 에이전트로 플로우를 만들려면 리포지토리 루트에 `.mcp.json`을 두어 AI 에이전트를 릴레이에 연결하세요.

```json
{
  "mcpServers": {
    "tapflow": {
      "command": "tapflow-mcp",
      "env": {
        "TAPFLOW_RELAY_URL": "${TAPFLOW_RELAY_URL:-ws://localhost:4000}",
        "TAPFLOW_TOKEN": "${TAPFLOW_TOKEN:-}"
      }
    }
  }
}
```

이 파일은 환경 변수에서 릴레이 주소와 토큰을 가져오므로 리포지토리에 토큰이 남지 않습니다. `env`의 두 `${…}` 대신 실제 주소나 토큰, 자리 표시 문자열을 적지 마세요. `env`에 직접 적은 값은 환경 변수 대신 그대로 MCP 서버에 전달됩니다. `TAPFLOW_TOKEN`이 설정되지 않았거나 비어 있으면 MCP 서버는 [토큰 파일](/ko/ai-agents/mcp-server#token-file)을 읽습니다. 로컬 기본 주소를 사용하려면 `TAPFLOW_RELAY_URL`을 빈 값으로 설정하지 말고 설정하지 않은 채로 두세요. MCP 서버는 빈 주소를 거부합니다. 다른 AI 에이전트의 설정은 [MCP 서버](/ko/ai-agents/mcp-server) 페이지에서 다룹니다.

그런 다음 탭할 위치 대신 원하는 결과를 설명하고 테스트를 플로우로 저장할 위치도 함께 알려 주세요.

```text
이메일과 비밀번호로 로그인하면 주문 목록이 표시되는지 확인하세요.
그런 다음 테스트를 플로우로 캡처해 .tapflow/flows/login-smoke.yaml에 저장하세요.
```

AI 에이전트는 테스트를 진행하면서 기록한 뒤 `capture_flow`를 호출합니다. 이 도구는 기기를 초기화하고 플로우를 재생해 통과한 경우에만 YAML을 반환합니다. 기기의 에이전트가 초기화를 지원하지 않는 이전 버전이면 앱 데이터만 지우고 응답에 그 사실을 알립니다. `capture_flow`는 파일을 쓰지 않으므로 AI 에이전트가 요청한 위치에 YAML을 저장합니다. 커밋하기 전에 헤더 주석을 읽으세요. 좌표 기반 탭처럼 `Fragile`로 표시된 단계가 나열되어 있습니다.

## AI 에이전트의 run_flow 재생 {#replaying-verified-scenarios-with-run-flow}

<a id="검증된-시나리오는-run-flow로-재생"></a>

AI 에이전트는 MCP `run_flow` 도구로 저장한 플로우를 재생할 수 있습니다. `run_flow`는 `tapflow flow run`과 같은 엔진을 사용합니다. 여기서 통과하더라도 CI에서도 통과한다는 뜻은 아닙니다. `run_flow`는 플로우 자체의 `clearState` 외에는 초기화하지 않고 시크릿을 받거나 실행을 기록하지 않지만 CI 실행은 기본으로 먼저 기기를 초기화합니다. 자세한 내용은 [run_flow와의 관계](/ko/automation/flows#run-flow와의-관계)를 참고하세요.

<!-- 다른 페이지로 옮겨 간 섹션의 예전 id. 화면에 보이지 않고, 이 id로 들어오면 data-moved-to로
     보낸다(theme/MovedAnchors.vue). docsMoves가 모든 대상이 있는지 검사한다. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="탐색적-실행-—-선택-사항" data-moved-to="/ko/ai-agents/exploratory-runs"></a>
</div>
