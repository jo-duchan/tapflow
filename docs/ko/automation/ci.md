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
| 릴레이에 접근할 수 있는 CI 러너 | 릴레이와 같은 네트워크의 self-hosted 러너를 쓰거나 러너가 외부에서 릴레이에 접속할 수 있어야 합니다. GitHub 호스팅 러너는 기본적으로 LAN의 릴레이에 접속할 수 없습니다. 설정별 방법은 [CI에서 릴레이에 접속하는 방법](/ko/operate/ci-distribution#how-ci-reaches-the-relay)에 나와 있습니다. |
| CI 러너 도구 | Node.js 22.14 이상(Node.js 23은 23.6 이상)과 npm이 필요합니다. 러너에 없으면 아래 `Run flows` CI 단계 앞에 `actions/setup-node`를 추가하세요. |
| 기기 | tapflow 에이전트가 실행 중인 머신의 시뮬레이터나 에뮬레이터가 필요합니다. 플로우 실행 전에 기기를 초기화하므로 아래 내용을 참고해 아무도 직접 테스트하고 있지 않은 기기를 사용하세요. |
| 릴레이 주소 | 릴레이의 `ws://` 또는 `wss://` 주소를 리포지토리 시크릿 `TAPFLOW_RELAY_URL`에 넣습니다. |
| 토큰 | Viewer가 아닌 사용자의 API 유형 토큰(`view, builds:write`)을 리포지토리 시크릿 `TAPFLOW_TOKEN`에 넣습니다. 잡에서 이 토큰으로 빌드를 업로드하고 실행을 기록할 수 있습니다. 토큰은 대시보드의 **Settings → Tokens**에서 만듭니다([만드는 방법](/ko/operate/ci-distribution#_1-generate-a-token)). |
| 플로우 | 리포지토리에 있는 YAML 파일이 필요합니다. `.tapflow/flows/`에 둘 수 있습니다. |

기기는 CI 러너에서 실행되지 않습니다. CI 러너는 빌드를 업로드하고 플로우의 단계를 하나씩 릴레이로 보낸 뒤 화면에 나타난 결과로 통과 여부를 판정합니다. 릴레이는 단계를 에이전트에 전달하고 에이전트가 기기에서 실행합니다.

```mermaid
flowchart LR
    C["CI 러너<br/>빌드 업로드<br/>플로우 실행"]
    R["릴레이<br/>빌드와<br/>실행 기록 보관"]
    A["에이전트<br/>시뮬레이터 또는<br/>에뮬레이터"]

    C <-->|단계 · 화면| R
    R <-->|단계 · 화면| A
```

따라서 CI 러너에는 시뮬레이터나 에뮬레이터가 없어도 됩니다. 같은 잡에서 iOS 앱을 빌드할 때만 CI 러너가 Mac이어야 합니다.

아래 잡을 추가하세요. `MyApp.app.zip`은 앞선 단계에서 만든 빌드로 바꾸고(iOS는 시뮬레이터 빌드, Android는 `.apk`. [업로드할 수 있는 파일](/ko/operate/ci-distribution#prerequisites) 참고) `device`는 플로우를 실행할 기기의 이름으로 바꾸세요.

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
        uses: jo-duchan/tapflow@v0.39.0
        with:
          relay: ${{ secrets.TAPFLOW_RELAY_URL }}
          token: ${{ secrets.TAPFLOW_TOKEN }}
          app-file: MyApp.app.zip
          label: ${{ github.head_ref || github.ref_name }}
          device: iPhone 16 Pro
          options: |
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

`Run flows` CI 단계는 v0.39.0부터 제공하는 tapflow 액션을 사용합니다. 액션은 태그와 같은 버전의 `tapflow` CLI를 이 잡에서만 쓰도록 설치하므로 태그를 릴레이 버전에 맞추세요. 설치가 끝나면 액션은 다음 세 가지 일을 합니다.

- **빌드를 업로드합니다.** 업로드한 빌드는 지정한 `label`과 함께 [App Center](/ko/testing/app-center)에 표시됩니다. 업로드가 실패하면 플로우를 실행하기 전에 CI 단계가 멈춥니다.
- **초기화한 기기에서 플로우를 재생합니다.** 기본적으로 첫 플로우를 실행하기 전에 기기를 한 번 초기화해 이전 실행이 남긴 앱 상태를 지웁니다. iOS에서는 시뮬레이터의 모든 앱에 속한 키체인과 개인정보 권한도 초기화합니다. 플랫폼별 초기화 항목은 [`tapflow flow run`](/ko/reference/cli#tapflow-flow-run)에 나와 있습니다. 초기화에 실패하면 알림을 남기고 초기화 없이 실행을 계속합니다.
- **종료 코드를 반환합니다.** `0`은 실행한 플로우가 모두 통과했다는 뜻이고 `1`은 플로우가 앱에서 실패했다는 뜻입니다. `2`는 기기, 에이전트, 릴레이의 문제나 잘못된 입력 같은 환경 문제를 가리킵니다. `1`이나 `2`를 반환하면 잡이 실패합니다. [종료 코드](/ko/automation/flows#exit-codes)는 플로우 레퍼런스에 나와 있습니다. flaky 플로우 때문에 잡이 실패하지 않게 하려면 `options`에 [`--retries 1`](/ko/automation/flows#retries)을 추가하세요.

`Publish report`는 플로우가 실패해도 실행되며(`if: always()`) JUnit 리포트와 실패한 플로우의 스크린샷을 보관합니다. 실행은 대시보드의 [플로우 실행 기록 (Flow Runs)](/ko/automation/runs) 페이지에도 기록됩니다. 여기에서 플로우별 결과와 `tapflow flow run`이 남긴 스크린샷과 영상을 열어 볼 수 있습니다. GitHub의 잡 요약 페이지에는 플로우별 결과와 시간, 실패 이유가 표로 나옵니다. 릴레이 주소가 드러나지 않도록 링크 대신 실행 ID를 적습니다. 링크를 넣으려면 [실행 페이지로 연결하기](#run-link)를 참고하세요.

풀 리퀘스트에서도 self-hosted 러너로 이 잡을 실행하려면 [CI에서 빌드 올리기](/ko/operate/ci-distribution#github-actions-example)에 있는 `if:` 조건을 추가해 포크에서 온 풀 리퀘스트를 건너뛰세요.

<a id="팁"></a>

각 잡이 서로 다른 기기를 사용하면 여러 잡을 같은 릴레이에서 동시에 실행할 수 있습니다. 다른 세션이 이미 사용 중인 기기를 지정하면 실행이 종료 코드 `2`로 실패합니다. 릴레이가 고른 여러 기기에 플로우를 나눠 실행하려면 `device`를 빼고 `options`에 `--parallel 3`을 추가하세요([병렬 실행](/ko/reference/cli#flow-run-parallel)).

### 릴레이에 있는 빌드 테스트 {#existing-build}

예약 실행하는 잡에서는 다른 잡이 업로드한 가장 최근 빌드를 테스트할 수 있습니다. `app-file` 대신 `build: latest`를 쓰고 어떤 빌드인지 지정하세요.

```yaml
        with:
          relay: ${{ secrets.TAPFLOW_RELAY_URL }}
          token: ${{ secrets.TAPFLOW_TOKEN }}
          build: latest
          platform: ios
          app: com.example.app
          label: main
          device: iPhone 16 Pro
```

`label`은 업로드할 때 붙인 라벨과 정확히 같아야 합니다. `platform`과 `app`은 함께 지정하세요. 조건에 맞는 빌드가 여러 앱이나 플랫폼에 걸쳐 있으면 하나를 고르는 대신 종료 코드 `2`로 멈춥니다. 특정 빌드를 테스트하려면 `build: 42`처럼 ID를 지정하세요.

### 실행 페이지로 연결하기 {#run-link}

링크가 있으면 리뷰어가 잡에서 바로 실행 영상과 스크린샷을 열 수 있습니다. 대시보드에 접속하는 주소(예: `https://tapflow.example.com`)를 리포지토리 변수 `TAPFLOW_DASHBOARD_URL`에 저장하세요(GitHub의 **Settings → Secrets and variables → Actions → Variables**). 시크릿에 저장하면 GitHub가 `***`로 가려 링크가 깨집니다. 그런 다음 `Run flows` CI 단계의 `with:`에 다음 줄을 추가하세요.

```yaml
          dashboard-url: ${{ vars.TAPFLOW_DASHBOARD_URL }}
```

그러면 로그와 잡 요약에 링크가 나옵니다. `run-url` 출력에도 들어가므로 풀 리퀘스트에 댓글을 다는 CI 단계에서 쓸 수 있습니다. 실행 페이지는 tapflow 계정으로 로그인해야 열리지만 주소 자체는 로그를 볼 수 있는 모든 사람에게 보입니다. 공개 리포지토리라면 공개해도 되는 주소를 지정하세요.

### 입력과 출력 {#action-inputs}

| 입력 | 설명 |
|---|---|
| `relay`, `token` | 릴레이 주소와 토큰. 필수입니다. |
| `app-file` | 업로드해 테스트할 빌드 파일. `build/*.apk` 같은 glob은 파일 하나와 일치할 때 쓸 수 있습니다. |
| `build` | 테스트할 릴레이의 빌드. `latest` 또는 ID입니다. `app-file`과 둘 중 하나만 지정하세요. |
| `label`, `status` | `app-file`과 쓰면 빌드에 붙일 라벨과 [리뷰 상태](/ko/testing/app-center#review-status)입니다. `build: latest`와 쓰면 값이 일치하는 빌드만 찾습니다. |
| `platform`, `app` | `build: latest`와 함께 씁니다. 플랫폼(`ios` 또는 `android`)과 bundle ID 또는 패키지 이름이 일치하는 빌드만 찾습니다. |
| `flows` | 플로우 파일. 경로나 glob을 한 줄에 하나씩 적습니다. 기본값은 `.tapflow/flows/*.yaml`입니다. |
| `device` | 기기 이름. 꺼져 있으면 부팅합니다. 이 입력과 `--parallel`을 모두 생략하면 부팅된 기기가 정확히 하나여야 합니다. |
| `dashboard-url` | 대시보드에 접속하는 주소. [실행 페이지로 연결](#run-link)할 때 씁니다. |
| `options` | 그 밖의 [`tapflow flow run`](/ko/reference/cli#tapflow-flow-run) 옵션. 한 줄에 하나씩 적습니다. 값에 공백이 있어도 따옴표가 필요 없습니다. |

출력은 같은 잡의 다음 단계에서 사용합니다. CI 단계에 `flows` 같은 `id`를 붙이고 <code v-pre>${{ steps.flows.outputs.failed }}</code>처럼 읽으세요. 플로우가 실패해도 출력이 설정되므로 출력을 읽는 단계에는 `if: always()`가 필요합니다.

| 출력 | 설명 |
|---|---|
| `build-id` | 테스트한 빌드의 ID |
| `run-id` | 릴레이에 남은 실행 기록의 ID. 기록하지 않은 실행이면 비어 있습니다. |
| `run-url` | 대시보드의 실행 페이지 주소. `dashboard-url`을 지정하지 않았거나 기록하지 않은 실행이면 비어 있습니다. |
| `exit-code` | 종료 코드 |
| `total`, `passed`, `flaky`, `failed`, `skipped`, `not-run` | 결과별 플로우 수. [결과 파일](/ko/reference/cli#flow-run-result-file)의 값과 같습니다. 업로드 실패처럼 `tapflow flow run`을 시작하기 전에 멈췄다면 비어 있습니다. |

플로우에서 [시크릿](/ko/automation/flows#secrets)을 입력한다면 CI 단계의 `env`에 시크릿을 설정하고 `options`에 `--secret LOGIN_PASSWORD`처럼 이름을 적으세요.

### 다른 CI 서비스 {#other-ci}

액션은 CLI를 호출할 뿐이므로 다른 CI 서비스에서도 스크립트로 같은 일을 할 수 있습니다. CI 러너에 릴레이와 같은 버전의 CLI를 설치하세요(예: `npm install -g tapflow@0.39.0`). `TAPFLOW_TOKEN`과 `TAPFLOW_RELAY_URL`은 CI 서비스의 시크릿에서, `GIT_BRANCH`는 브랜치 이름이 담긴 CI 변수에서 가져와 설정하세요.

```bash
set -eo pipefail
BUILD_ID=$(tapflow build upload MyApp.app.zip --relay "$TAPFLOW_RELAY_URL" --label "$GIT_BRANCH")
tapflow flow run .tapflow/flows/*.yaml \
  --relay "$TAPFLOW_RELAY_URL" \
  --device "iPhone 16 Pro" \
  --build "$BUILD_ID" \
  --junit report.xml
```

`flow run`과 `build`는 토큰을 `TAPFLOW_TOKEN`에서 가져오지만 `TAPFLOW_RELAY_URL`은 읽지 않으므로 주소를 `--relay`로 넘기세요. 다음 단계에서 결과를 사용하려면 [`--result`](/ko/reference/cli#flow-run-result-file)를 추가하세요. 결과 표와 실행 페이지 링크가 필요하면 [`--summary`](/ko/reference/cli#flow-run-summary)와 `--dashboard-url`을 추가하세요.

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
