---
title: 기여 가이드
description: 전체 기여 가이드의 위치, 검증할 수 있는 이슈를 고르는 방법, 모노레포의 패키지 구성, 버그와 보안 취약점을 제보하고 기능을 제안하는 방법을 안내합니다.
---

# 기여 가이드

기여를 환영합니다. 전체 가이드는 저장소의 [`CONTRIBUTING.md`](https://github.com/jo-duchan/tapflow/blob/main/CONTRIBUTING.md)에 있습니다. 개발 환경 설정, 이슈 맡기, AI를 활용한 기여, 브랜치와 릴리스, 테스트와 커밋 메시지 등을 다룹니다.

## 이슈 고르기 {#pick-an-issue}

`good first issue` 또는 `help wanted` 라벨이 붙은 이슈를 찾아보세요. 라벨을 보면 무엇이 필요한지도 알 수 있습니다.

- **`requires: macOS` 없음**: 이 라벨이 없는 `good first issue`는 Node.js와 pnpm만 있으면 됩니다.
- **`requires: macOS`**: 실제 시뮬레이터나 에뮬레이터에서 테스트해야 하므로 Xcode 또는 Android SDK가 설치된 Mac이 필요합니다. 그 환경에서 테스트하지 않은 PR은 코드가 올바르게 보여도 닫힙니다. 환경이 없다면 코드나 로그에서 발견한 내용을 이슈에 남길 수 있습니다.
- **`maintainers`**: 설계 결정이 필요하거나 이미 진행 중인 작업과 관련된 이슈라 메인테이너가 처리합니다.

이슈는 미리 할당하지 않으며 작업하겠다는 댓글을 남겨도 이슈를 맡은 것으로 간주하지 않습니다. 이슈를 맡으려면 draft PR을 열거나 이슈에 발견한 내용을 남기세요. [이슈 맡기](https://github.com/jo-duchan/tapflow/blob/main/CONTRIBUTING.md#claiming-an-issue)를 참고하세요.

<a id="프로젝트-구조"></a>

## 프로젝트 구조 {#project-structure}

```text
packages/
  agent-core/       ← 에이전트 공통 DeviceAgent 인터페이스, AgentRegistry
  protocol/         ← 브라우저, 릴레이, 에이전트 사이의 WebSocket 메시지 타입
  relay/            ← 릴레이 서버, REST API, SQLite
  dashboard/        ← 릴레이에 포함되는 React 대시보드(별도 패키지로 배포하지 않음)
  cli/              ← tapflow CLI
  ios-agent/        ← iOS 시뮬레이터 에이전트
  android-agent/    ← Android 에뮬레이터 에이전트
  audiotap-helper/  ← macOS 오디오 헬퍼(iOS 소리 캡처, Android 호스트 음소거)
  mcp-server/       ← AI 에이전트용 MCP 서버
  flow-runner/      ← YAML 플로우 재생
  test-utils/       ← 테스트가 공유하는 헬퍼(별도 패키지로 배포하지 않음)
docs/               ← 이 문서 사이트(VitePress)
playground/         ← 로컬 통합 테스트 환경
```

<a id="버그-신고"></a>

## 버그 제보와 기능 제안 {#reporting-bugs}

버그는 [Bug Report](https://github.com/jo-duchan/tapflow/issues/new?template=bug_report.yml) 이슈 템플릿으로 제보하세요. 재현 단계, 기대한 동작과 실제 동작, 템플릿에서 요청하는 환경 정보를 적어 주세요.

기능은 [Feature Request](https://github.com/jo-duchan/tapflow/issues/new?template=feature_request.yml) 템플릿으로 제안하세요. tapflow는 자체 호스팅 방식이므로 앱 데이터나 스트림이 외부 서비스를 거치게 하는 제안은 받아들이지 않습니다.

보안 취약점은 공개 이슈로 제보하지 마세요. [`SECURITY.md`](https://github.com/jo-duchan/tapflow/blob/main/SECURITY.md)에 설명된 대로 비공개로 제보하세요.
