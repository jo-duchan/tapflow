---
title: 자동화 QA
description: 저장한 YAML 플로우를 tapflow flow run으로 AI 모델 없이 주로 CI에서 재생해 앱을 테스트하고 대시보드의 Flow Runs 페이지에서 결과를 확인합니다.
---

# 자동화 QA {#automation-qa}

자동화 QA는 저장한 플로우를 `tapflow flow run`으로 재생해 앱을 테스트하는 방법입니다. 플로우는 탭과 텍스트 입력, 화면에 있어야 하는 요소를 순서대로 나열한 YAML 파일입니다. 재생할 때는 AI 모델을 쓰지 않으므로 플로우에 적힌 단계만 매번 같은 규칙으로 실행하며 API 호출 비용이 들지 않습니다. 다만 단계의 통과 여부는 실행 중 앱과 기기가 어떻게 동작하는지에 따라 달라집니다. 팀에서는 주로 CI에서 빌드마다 플로우를 실행합니다.

## 플로우를 만드는 방법 {#where-flows-come-from}

- **수동 QA에서 저장**: 팀원이 QA 세션에서 탭하고 스와이프하고 입력한 내용을 [Flow Capture](/ko/testing/flow-capture)로 저장합니다. 내보내기 전에 **Verify**가 기기에서 플로우를 재생합니다. 여기서 실패한 플로우도 **Export anyway**로 내보낼 수 있습니다.
- **AI 에이전트 QA에서 저장**: AI 에이전트가 [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)로 진행한 테스트를 저장합니다.
- **직접 작성**: [플로우 레퍼런스](/ko/automation/flows)의 형식에 맞춰 플로우를 작성하거나 저장한 플로우를 편집합니다.
- **Maestro에서 변환**: [`tapflow flow import`](/ko/automation/flows#importing-maestro-flows)로 Maestro 테스트 스위트를 변환합니다. tapflow에 대응하는 단계가 없는 명령이 있는 경우처럼 완전히 변환할 수 없는 플로우는 플로우 파일을 만들지 않고 변환하지 못한 내용을 보고서에 남깁니다.

## 플로우 실행 {#ci}

먼저 로컬 머신에서 `tapflow flow run`으로 플로우를 실행하세요. 방법은 [플로우 실행](/ko/automation/flows#실행)을 참고하세요. 빌드마다 실행하는 방법은 [CI에서 플로우 실행](/ko/automation/ci)에 있습니다. 빌드를 업로드하고 플로우를 재생하는 GitHub Actions 잡 예제가 있습니다.

## 결과 {#replay-and-results}

`tapflow flow run`에 Viewer가 아닌 사용자의 API 유형 토큰(`view, builds:write`)을 주면 대시보드의 [플로우 실행 기록 (Flow Runs)](/ko/automation/runs) 페이지에 러너가 릴레이에 연결한 시점부터 실행 기록을 남깁니다. `--no-record`를 넘기면 남기지 않습니다. 플로우 파일을 파싱할 수 없는 경우처럼 그 전에 멈춘 실행은 명령의 출력에만 나타납니다. 릴레이가 기록을 거부하거나 응답하지 않으면 러너가 경고를 출력하고 실행을 계속합니다([기록 남기기](/ko/automation/runs#recording)). 팀원 누구나 브라우저에서 실행 기록을 열어 플로우별 결과와 `tapflow flow run`이 저장한 스크린샷과 영상을 확인하고 실패가 앱 문제인지 기기·에이전트·릴레이 같은 환경 문제인지 구분할 수 있습니다.

## 관련 문서 {#related}

- [수동 QA](/ko/testing): 팀원이 브라우저에서 직접 빌드를 테스트하는 방법을 안내합니다.
- [AI 에이전트 QA](/ko/ai-agents): AI 에이전트가 MCP로 기기를 조작해 앱을 테스트하는 방법을 안내합니다.
