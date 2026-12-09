<!-- Loaded by /write-docs when the step needs it. Rules for what to write are in docs/AGENTS.md. -->
## 2. 사실 표 (작성 전 + 작성 후)

명령, 플래그, 설정 키, 환경 변수, 기본값, 숫자, API 경로, 샘플 출력, 대시보드 UI 레이블은 **모두 소스에서 찾은 것만 쓴다.** 기억이나 다른 docs 페이지를 근거로 쓰지 않는다. 다른 페이지는 틀려 있을 수 있다.

| 사실 | 찾을 곳 |
|---|---|
| CLI 명령·플래그 | `packages/cli/src/program.ts`(cac 정의), `packages/cli/src/commands/*.ts` |
| setup·doctor 동작, 출력 문구 | `packages/cli/src/lib/setup.ts`, `packages/cli/src/lib/doctor.ts`, `packages/cli/src/commands/*.ts` |
| 설정 키·기본값·환경 변수 | `packages/relay/src/lib/config.ts`, `grep -rn "process.env" packages/*/src` |
| REST API 경로·인증·스코프 | `packages/relay/src/router.ts`, `packages/relay/src/api/*.ts`, `packages/relay/src/middleware/` |
| 대시보드 UI 레이블·흐름 | `packages/dashboard/src/pages/`, `packages/dashboard/components/`, `packages/dashboard/lib/` |
| MCP 도구·인자·응답 | `packages/mcp-server/src/tools.ts`, `packages/mcp-server/src/guide.ts` |
| 플로우 형식·`flow run` | `packages/flow-runner/src/`, `packages/cli/src/commands/flow-run.ts` |
| 에이전트가 뜨는 조건, 스트림 형식 | `packages/*-agent/src/index.ts`(`canRun`), `IOSAgent.ts`, `AndroidAgent.ts` |

- **작성 전**: 페이지에 들어갈 사실을 표로 만든다. 열은 `사실 | 성격 | 조건·예외 | file:line`이다.
  - 성격: 수치라면 기본값인지 상한인지 고정값인지(`TAPFLOW_ANDROID_FPS || 30`은 기본값이지 상한이 아니다).
  - 조건·예외: "팀원은 아무것도 설치하지 않는다"는 Tailscale을 쓰면 틀린다. 예외를 소스와 다른 페이지에서 찾아 적는다.
  - 조건·예외 열은 문장에서 빼지 않는다. 사실 하나를 통째로 빼는 것은 정보 설계의 판단이지만, 남긴 주장에서 조건만 빼면 주장이 바뀐다("전달하도록 지시받는다" → "전달한다", "flaky 단계를 잡으려고 두 번 재생한다" → "flaky 단계가 없음을 확인한다").
  - 소스에서 못 찾으면 쓰지 않고 완료 보고에 "미확인"으로 적는다. 다른 docs 페이지는 근거가 아니다.
  - 고치는 작업이면 지금 페이지에 있는 사실도 전부 표에 넣는다. #1273에서 잡힌 사실 오류 중 셋(초대 링크 주소의 순서, **Change password** 누락, Android Studio에 Mac이 필요하다는 서술)은 그 PR이 손대지 않은 문장에 있었다.
- **작성 후**: 쓴 문서를 다시 읽으며 사실마다 목록과 대조한다. 샘플 출력은 실제 출력 코드와 글자 단위로 맞춘다.
