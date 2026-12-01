<!-- Maintainer-approved reference (G) for cases/01. From the maintainer's own rewrite in the 2026-12-01 evaluation; "검증 대상 요소" changed to the glossary's "기대 요소" (output says `expectation`). A level to reach, not a text to copy. -->
### EN

AI Agent Flow Capture lets you save tests performed by AI agents as reusable flows. A flow is a UI test written in tapflow's YAML format. You can run saved flows in CI as regression tests with `tapflow flow run`.

Before returning a flow, tapflow resets the device using the same procedure as `tapflow flow run` and replays the flow without an AI model. Only flows that pass replay are returned.

#### Verification scope

During replay, tapflow checks that element-based steps locate their targets within the step's timeout. Replay fails if a target cannot be found. Coordinate-based steps, such as taps and swipes, execute without verifying which UI elements they interact with.

An expectation is a UI element the AI agent selects to verify after a step, such as a "Welcome back" message after signing in. Each expectation becomes an `assertVisible` step. Replay fails if the expected element does not appear.

If a flow has no expectations, or all expected elements were already visible before their corresponding steps, replay does not verify how those steps changed the UI. In these cases, tapflow includes the following warning in the YAML header comment:

`Warning: no expectation — the flow checks only that each step could be done`

### KO

AI 에이전트 Flow Capture를 사용하면 AI 에이전트가 수행한 테스트를 재사용 가능한 플로우로 저장할 수 있습니다. 플로우는 tapflow의 YAML 형식으로 작성된 UI 테스트입니다. 저장한 플로우는 CI에서 `tapflow flow run`으로 회귀 테스트로 실행할 수 있습니다.

tapflow는 플로우를 반환하기 전에 `tapflow flow run`과 동일한 방식으로 기기를 초기화하고 AI 모델 없이 플로우를 재생합니다. 재생에 성공한 플로우만 반환합니다.

#### 검증 범위

재생 과정에서는 요소 기반 단계의 대상을 해당 단계의 제한 시간 내에 찾을 수 있는지 확인합니다. 대상을 찾지 못하면 재생이 실패합니다. 탭이나 스와이프와 같은 좌표 기반 단계는 실제로 어떤 UI 요소를 조작했는지 검증하지 않습니다.

기대 요소는 AI 에이전트가 단계 실행 후 확인하기 위해 지정한 UI 요소입니다. 로그인 후 나타나는 "Welcome back" 메시지가 이에 해당합니다. 각 기대 요소는 `assertVisible` 단계로 기록되며, 해당 요소가 화면에 나타나지 않으면 재생이 실패합니다.

기대 요소가 없거나 모든 기대 요소가 해당 단계의 실행 전부터 화면에 표시되어 있었다면, 재생 과정에서 각 단계가 화면에 어떤 변화를 일으켰는지는 검증하지 않습니다. 이 경우 YAML의 헤더 주석에 다음 경고를 기록합니다.

`Warning: no expectation — the flow checks only that each step could be done`
