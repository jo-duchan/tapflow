---
type: rules
topics: [docs, vitepress, contributing]
status: living
---

# docs — AGENTS.md

VitePress 1.x 기반 정적 문서 사이트. 작업하면서 겪은 삽질과 확인된 동작을 기록한다.


## 파일 구조

VitePress 표준 구조를 따른다. 사이드바·shiki 테마 주입은 `.vitepress/config.ts`, CSS 커스터마이징과 shiki 커스텀 테마는 `.vitepress/theme/`에 있다. 문서 본문은 영어가 `docs/`, 한국어가 `docs/ko/`. 페이지 이동 기록(리다이렉트의 원본)은 `.vitepress/moves.json`에, 영상은 `public/media/`에 둔다.


## 문서 작성 규칙

### 한/영 동시 작성 필수

모든 문서는 한국어(`docs/ko/`)와 영어(`docs/`) 두 버전을 함께 작성한다.

- 영어가 원본이다(2026-11-29부터). 내용을 바꿀 때는 영어를 먼저 고치고 한국어로 옮긴다. 한국어는 문장 단위로 옮기지 않고, 뜻을 지킨 채 한국어 어순과 호흡으로 다시 쓴다. 번역투는 `/ai-tells ko detect`로 확인한다.
- 메인테이너는 이 번역을 Codex(기본 `gpt-6.1-terra`)에 맡기고 결과를 검토한다. 브리프 생성과 결과 반영은 `/write-docs` 스킬의 번역 도구가 한다(용어집은 이 파일에서 읽는다). Codex가 없으면 직접 옮기면 된다.
- 새 페이지를 추가할 때는 `docs/ko/`와 `docs/` 양쪽에 파일을 만들고, `config.ts`의 `koSidebar`와 `enSidebar` 모두에 등록한다. `docs/public/llms.txt`에도 사이드바와 같은 섹션·같은 순서로 행을 추가한다(`scripts/__tests__/agentReadableDocs.test.mjs`가 영어 페이지 집합, 섹션 구성, KO 사이드바 대칭을 검사한다). 작성 절차 전체는 `/write-docs` 스킬(`.claude/skills/write-docs/`)에 있다.
- 페이지 URL은 섹션 접두사를 따른다(`/get-started/`, `/testing/`, `/ai-agents/`, `/automation/`, `/operate/`, `/reference/`, `/troubleshooting/`). `/testing/`·`/ai-agents/`·`/automation/`은 세 쓰임(수동 QA, AI 에이전트 QA, 자동화 QA) 섹션이다. 페이지를 옮기면 옛 URL을 `.vitepress/moves.json`에 추가하고 `node scripts/docs-redirects.mjs --write`로 `vercel.json`을 다시 만든다. 한 번 렌더된 헤딩 id는 `.vitepress/frozen-ids.json`에 고정되어 있어 없앨 수 없다(`docsMoves` 테스트). 자세한 규칙은 `/write-docs`의 `references/pages.md`에 있다.
- 내용·구조가 두 버전 간에 일치해야 한다. 한쪽에만 있는 섹션을 만들지 않는다.


### 문서는 릴리스 때 공개된다

tapflow.dev는 `main`이 아니라 `docs-production` 브랜치에서 배포되고, 그 브랜치는 릴리스 태그를 따라간다.
그래서 여기서 머지한 문서는 다음 릴리스 때 사이트에 나오고, 그 전에는 `main`의 Vercel Preview에서만 보인다.
미발행 기능을 미리 문서에 적어도 되는 건 이 때문이다.

이미 발행된 기능의 문서 오류는 릴리스를 기다리지 않고 내보낼 수 있다. 절차(체리픽)는 CONTRIBUTING.md의
"Docs follow releases"에 있다.

## 문서 작성 원칙

### 플랫폼 중립 언어

iOS/Android 양쪽을 지원하는 기능을 설명할 때 특정 플랫폼 도구명을 사용하지 않는다.

| ❌ | ✅ |
|----|-----|
| "no Xcode", "Xcode 설치 없이" | "no IDE", "별도 도구 설치 없이" |
| "Android Studio 불필요" | "개발 환경 설치 없이", IDE |
| `xcodebuild` | (iOS 전용 섹션에서만 허용) |

예외: 해당 섹션이 실제로 iOS 전용 또는 Android 전용인 경우 플랫폼명 명시 가능.

### 배지와 페이지 상태

- **플랫폼 배지는 한쪽 전용일 때만 단다.** 기본은 양쪽 지원이고 차이는 각 기능 페이지의 Platform support 표가 말한다. 문구는 `iOS only`/`Android only`, KO `iOS 전용`/`Android 전용`뿐이다. 맨 `iOS`는 '지원'으로 읽혀서 쓰지 않는다.
- **실험적·지원 중단 예정은 frontmatter `status` 하나로 표시한다**(`experimental`, 또는 `deprecated` + `replacedBy: /경로`). 배너·사이드바 배지·`llms-full.txt`가 여기서 만들어지므로 경고 박스를 손으로 쓰지 않는다. 형식은 `/write-docs`의 `references/pages.md`.
- **상태가 약속하는 것**(사용자 문서에 따로 설명하는 절은 두지 않는다. 배너 문장이 그 페이지에서 뜻을 말한다):
  - 실험적: 이름·옵션·동작이 마이너 릴리스에서도 바뀔 수 있고, 바뀌면 CHANGELOG에 적는다.
  - 정식: 바꾸지 않고 추가만 한다. 이름, 인자, 필드의 의미(단위, 좌표계)도 그대로다. 바꿔야 하면 지원 중단 예정을 거친다.
  - 지원 중단 예정: 아직 동작하고 대체 페이지(`replacedBy`)로 안내한다.
  - 정식 기능이 실험적 기능을 담으면 그 부분은 실험적 기능의 상태를 따른다(예: `run_flow`가 받는 플로우 내용은 플로우 레퍼런스의 상태).
- 정식 페이지 안의 실험적 절은 H2 아래 `<Badge type="warning" text="Experimental" />`(KO `실험적`)를 단다.
- 위 문구 밖의 `<Badge>`와 frontmatter와 맞지 않는 `llms.txt` 행은 `scripts/__tests__/pageStatus.test.mjs`가 막는다.

### 용어집

같은 개념은 한 표기로만 쓴다. **산문에만 적용한다.** 코드, 명령어, 설정 키, 파일 경로, 대시보드 UI 라벨은 원문 그대로 둔다(`tapflow relay start`, `relay.url`, **Select device**).

| 개념 | KO 산문 | EN 산문 | 쓰지 않는 표기 |
|---|---|---|---|
| relay | 릴레이 | relay | KO 산문의 `relay`, 리레이 |
| tapflow agent: 시뮬레이터·에뮬레이터를 띄우는 프로세스. 보통 Mac, Android만이면 Windows도(커뮤니티 지원) | 에이전트 | agent | KO 산문의 `agent`, 정의에서 Mac에만 한정하는 표현 |
| Claude Code처럼 MCP로 기기를 조작하는 AI 도구, 그리고 그 쓰임과 기능의 이름 | AI 에이전트(AI 에이전트 QA, AI 에이전트 Flow Capture) | AI agent (AI Agent QA, AI Agent Flow Capture) | "코딩 에이전트"/"coding agent", 맥락 없는 "에이전트"/"agent", 쓰임 이름으로서 "에이전트 QA", "Agents"(tapflow agent와 혼동). 예외: `tapflow init`이 쓰는 AGENTS.md를 읽는 도구는 "코딩 에이전트"(CLI 출력 문구와 같게, `docsGlossary`가 허용 목록으로 지킴) |
| 플로우 시크릿: `--secret NAME`으로 넘기고 파일에는 이름만 남는 값 | 시크릿 | secret | 비밀값, 비밀 값 |
| AI 에이전트나 플로우가 조작하는 기기를 브라우저에서 읽기 전용으로 보는 것(watch 링크) | 지켜보기, 지켜보다 | watch | 관전, 시청(시청은 영상 스트리밍에만) |
| 기록된 플로우를 모델 없이 처음부터 다시 돌리는 것 | 재생, 재생하다 | replay | 재실행, 다시 실행 |
| AI 에이전트가 테스트하며 거친 화면과 동작(플로우로 저장하는 대상) | (AI 에이전트가) 진행한 테스트 | the test (the AI agent ran) | 경로, path (파일 경로로 읽힌다) |
| CI 작업 안의 한 단계(GitHub Actions의 step) | CI 단계 | (CI) step | 단계(플로우 단계와 헷갈린다), 스텝 |
| MCP 서버가 연결 때 AI 에이전트에게 보내는 지시(server instructions) | 서버 지침 | server instructions | 안내, 지침만 단독 |
| AI 에이전트가 받는 테스트 방법 전체(서버 지침 + `get_testing_guide`) | 안내 | guidance | 지침 |
| 재생할 때 단계의 대상을 찾는 방법 | 셀렉터(selector), 화면 좌표 | selector, screen coordinates | "단계의 이름"을 개념으로 쓰는 것(헤더 주석 문구 `named`는 그대로 둔다) |
| 화면 좌표로 동작하는 단계(헤더 주석의 `Fragile`) | 좌표 기반 단계 | coordinate-based step | 좌표 단계, 위치 단계, position step |
| 셀렉터로 요소를 찾아 동작하는 단계 | 요소 기반 단계 | element-based step | 요소 단계, 요소를 대상으로 하는 단계, step that acts on an element |
| 도구나 tapflow가 결과를 돌려주는 것(`capture_flow`가 YAML을 반환) | 반환하다 | return | 돌려주다 |
| AI 에이전트가 `disconnect_device`로 기기를 내려놓는 것 | (기기) 연결 해제 | disconnect, release the device | 기기를 놓다 |
| 사람이나 AI 에이전트가 YAML을 고치는 것 | 직접 편집 | edit by hand | 손으로 고치다 |
| 입력값을 가리는 필드(비밀번호 칸) | 보안 입력 필드 | secure text field | 텍스트를 가리는 필드, 텍스트를 숨기는 필드 |
| 탭·길게 누르기 뒤 화면이 이렇게 바뀌어야 한다고 플로우 YAML에 적는 `expect`(Flow Capture Export가 씀). `capture_flow`의 `expect` 인자(기대 요소)와 다르다 | 터치 뒤 화면 확인 | expected effect | 기대 요소, expectation |
| 같은 조건에서 통과와 실패가 바뀌는 테스트나 단계 | flaky 테스트, flaky 단계(팀원 대상 페이지에서는 "불안정한 테스트") | flaky test, flaky step | 간헐적으로만 통과하는, passes only sometimes |
| 단계가 끝난 뒤 화면에 있어야 하는 요소(`capture_flow`의 `expect`, 헤더 주석의 `expectation`) | 기대 요소 | expectation | 기대 조건, 검증 조건, assertion(`assertVisible` 단계와 헷갈린다) |
| a flow's step (and a captured step) | 단계 | step | KO 산문의 "스텝" |
| device | 기기 | device | 디바이스 |
| directory | 디렉터리 | directory | 디렉토리 |
| simulator / emulator | 시뮬레이터 / 에뮬레이터 | simulator / emulator | 시뮬 |
| personal access token | 처음에 "개인 액세스 토큰(PAT)", 이후 PAT | "personal access token (PAT)" first, then PAT | 설명 없는 첫 PAT |
| team member | 팀원, 팀 전체 | teammate, the whole team | QA팀 |
| the person who sets up and runs tapflow (installs it, keeps the relay and agents running). Not a role: the first account is an Admin, but any Admin can invite, and an Admin need not be the operator | 운영자 | operator | "운영자(Admin)", "an operator (Admin)"처럼 역할과 같다고 쓰는 표기 |
| the machine the relay runs on (Mac, Linux or Docker host) | 릴레이 호스트 | relay host | 릴레이가 Mac이 아닐 수 있는 문맥의 "릴레이 Mac", "the Mac the relay runs on" |
| the Mac where the tapflow agent runs the simulators and emulators | 기기를 실행하는 Mac(팀원 페이지에서 앞서 나왔으면 "Mac") | the Mac that runs the devices (on teammate pages, "the Mac" once it is clear) | "agent Mac"/"에이전트 Mac"(운영 페이지는 섹션을 다시 쓸 때 맞춘다) |
| comment on a build | 댓글 | comment | 코멘트 |
| pinch (two-finger zoom) | 핀치 | pinch | 꼬집기, 핀치 줌 |
| long press | 길게 누르기 | long press, hold | 롱프레스, 롱 프레스, 롱탭 |
| toolbar (the bar beside the device screen) | 툴바 | toolbar | 도구 모음 |
| password | 비밀번호 | password | 암호(macOS 화면 문구를 그대로 옮길 때만 예외) |
| the picture of the screen a captured step began on (Flow Capture, `thumbnails`) | 팀원 페이지는 사진, 레퍼런스(REST API)는 썸네일 | photo (teammate pages), thumbnail (reference) | 그림 |
| revoke a token (PAT, invitation link) | 폐기, 폐기하다 | revoke | 토큰에 쓰는 "취소"(삭제 예약 취소, 실행 취소와 헷갈린다) |
| reset a device before a run (`tapflow flow run`, `capture_flow`) | (기기) 초기화 | reset | 리셋, 재설정(비밀번호 재설정과 헷갈린다) |
| a build's review status | 리뷰 상태 | review status | 검토 상태 |
| bundle ID | bundle ID | bundle ID | 번들 ID |
| deep link | 딥 링크 | deep link | KO 산문의 "딥링크" (UI 라벨 **Deeplink**(툴팁), **Open a deeplink**(접근성 이름), **Deeplink URL**은 그대로) |
| dashboard token Type **Agent** (`agent`), for a tapflow agent on another host | **Agent** 유형 토큰(또는 **Agent** 유형 PAT), 처음에 스코프 `agent`를 괄호로 한 번 병기 | Agent-type token (or Agent-type PAT), scope `agent` in parentheses once | "agent 토큰"/"agent token" 단독(AI 에이전트용으로 읽힌다), 스코프 없는 "PAT"만으로 종류 지시 |
| dashboard token Type **API** (`view, builds:write`) | API 유형 토큰(또는 API 유형 PAT), 스코프를 괄호로 한 번 병기 | API-type token (or API-type PAT), scopes in parentheses once | "view-scope PAT", "API 토큰", 스코프 없는 "PAT"만으로 종류 지시 |

- 약어는 페이지에서 처음 나올 때 풀어 쓴다(AVD, PAT, TLS 등). 업계에서 그대로 쓰는 약어(API, URL, CI)는 예외다.
- 새 용어가 두 번 이상 나오면 이 표에 행을 추가한다.
- 툴바·비밀번호·리뷰 상태·bundle ID 행은 2026-11-29에 추가했다. 그 전에 쓴 페이지에는 "번들 ID", "암호"가 남아 있고, 섹션을 다시 쓸 때 맞춘다.
- 기존 헤딩의 표기를 바꿀 때는 앵커가 깨지지 않게 원래 id를 `{#기존-id}`로 명시한다.

### 목표와 우선순위

목표는 규칙을 많이 지킨 문서가 아니다. 독자가 가장 적은 노력으로 정확한 정보를 얻어 일을 끝내는 문서다. 아래 원칙은 명령이 아니라 판단 기준이다. 원칙마다 왜 있는지, 언제 맞지 않는지를 함께 적었다. 원칙을 지킨 문장이 더 나빠지면 원칙이 아니라 문장을 기준으로 고른다.

원칙이 부딪히면 이 순서를 따른다. 하위 원칙을 무시해도 된다는 뜻은 아니다.

1. 기술적 정확성과 의미 보존. 자연스럽게 하려고 조건, 예외, 보장 범위를 바꾸지 않는다.
2. 독자의 이해와 목표 달성
3. 명확성. 독자가 여러 문장을 조합해 뜻을 추론하지 않아도 되는가.
4. 자연스러움. 문단 전체가 그 언어로 처음 쓴 글처럼 읽히는가.
5. 간결성과 정보 밀도
6. 형식과 문체의 일관성

### 독자

쓰기 전에 이 페이지의 독자가 누구이고 무엇을 이미 아는지 정한다. 독자가 아는 말은 설명 없이 쓰고, tapflow 고유 개념은 안다고 가정하지 않는다.

| 쓰임과 페이지 | 주 독자 | 설명 없이 써도 되는 말 | 설명이 필요한 말 |
|---|---|---|---|
| 수동 QA, 팀원 가이드 | 앱을 테스트하는 팀원(PM, 디자이너, QA 포함) | 앱, 빌드, 화면, 로그인 | 시뮬레이터, 에뮬레이터, 릴레이, QA 세션 |
| AI 에이전트 QA, 자동화 QA | 개발자, QA·테스트 자동화 엔지니어 | MCP, CI, YAML, selector, assertion, flaky, 회귀 테스트, 좌표 | 플로우, 캡처, 기대 요소(expectation), 헤더 주석, tapflow 에이전트 |
| 운영(Operate) | 릴레이와 Mac을 세팅하는 운영자 | Docker, 포트, TLS, 환경 변수, 서비스 | 릴레이, tapflow 에이전트, PAT 유형 |
| 레퍼런스 | 값을 찾아보는 개발자 | 해당 기술의 표준 용어 | tapflow 고유 필드의 의미와 단위 |

같은 사실도 독자에 따라 다르게 쓴다. 팀원 가이드에서 "불안정한 테스트"라고 풀어 쓸 말을 자동화 QA에서는 flaky라고 쓴다.

### 1. 정보 설계 (문장을 쓰기 전에)

| tapflow 페이지 | 유형 | 독자와 목적 | 흐름 |
|---|---|---|---|
| 소개, 빠른 시작, 팀원 가이드 | 학습 | 처음 써 보는 사람 | 목표 → 준비 → 단계 → 결과 확인 |
| 운영 how-to (Environment setup, Upload from CI 등) | 작업 | 정해진 일을 하려는 운영자 | 결과 → 전제 → 단계 → 확인 |
| 문제 해결 (`troubleshooting/`) | 문제 해결 | 증상을 겪고 있는 사람 | 증상 → 원인 → 해결 → 확인 |
| 레퍼런스 (CLI, Configuration, REST API) | 참조 | 값을 찾아보는 사람 | 개요 → 항목(표) → 예제 |
| 개념 (Performance, Security) | 설명 | 원리를 알고 싶은 사람 | 개념 → 배경 → 원리 → 활용 |
| 기능 페이지 (Audio, Network Control, Flow Capture 등) | 설명 + 작업 | 무엇이고 어떻게 쓰는지 알고 싶은 사람 | 가치 → 사용 방법 → 검증·지원 범위 → 제한 → 참조 |
| 쓰임 개요 (수동 QA, AI 에이전트 QA, 자동화 QA) | 설명 | 어디서 시작할지 알고 싶은 사람 | 가치 → 쓰는 흐름 → 하위 페이지 |

흐름은 템플릿이 아니다. 독자가 필요한 정보를 필요한 때 얻게 하는 순서이고, 빈 절을 채우려고 쓰지 않는다.

- **독자가 먼저 알아야 하는 것을 앞에 둔다.** 보통은 이 페이지로 할 수 있는 일과 그 가치다. 다만 시작 전에 알아야 할 경고나 전제(기기 초기화로 다른 앱이 로그아웃된다)는 가치보다 앞설 수 있다. 배경, 내부 구조, 도구 이름은 "어떻게 하나"에 답하는 자리에서 꺼낸다.
- **문단과 절에 역할을 하나씩 준다.** 쓰기 전에 문단마다 역할(목적, 절차, 검증 범위, 예외, 참조)과 답하는 질문을 한 줄로 적는다. 그 줄이 문단의 첫 문장이 된다. 역할이 같은 정보는 한 문단에 묶고, 역할이 다르면 나눈다. 한 절이 다른 화면이나 다른 사람 이야기로 갔다가 돌아오면 그 사실은 제자리가 따로 있다.
- **내부 동작은 독자의 판단이나 행동을 바꿀 때만 쓴다.** 묻는 질문은 "이걸 모르면 독자가 무엇을 잘못하나"다. 필드 이름, 도구 설명의 문구, 글자 수, 탭 수 제한은 대개 답이 "없음"이다. 반대로 검증이 무엇을 확인하고 무엇을 확인하지 않는지는 독자가 결과를 믿을지 정하는 데 필요하므로 쓴다. 레퍼런스 페이지는 예외다. 거기서는 필드와 값이 곧 내용이다.
- **"믿어도 되는가"에는 메커니즘과 경계로 답한다.** 무엇이 어떤 순서로 일어나고 무엇을 확인하는지 직접 쓰고, 확인하지 않는 것을 따로 쓴다. 결과를 해석하는 문장("통과했다면 ~라는 뜻입니다")이나 평가("안정적입니다")로 대신하지 않는다.
- **용어는 독자가 그 용어로 무언가를 하는 자리에서 정의한다.** 독자가 아는 업계 용어는 정의하지 않는다. tapflow가 새로 만든 개념은 독자가 아는 말로 무엇인지 먼저 말한다. 업계 용어로 충분히 말할 수 있으면 새 개념을 만들지 않는다(대상을 "단계의 이름"이라 부르지 말고 "selector나 화면 좌표로 찾는다"고 쓴다). 단, 제품의 필드나 출력 문구에 이미 있는 이름은 바꾸지 않는다.
- **같은 사실은 한 곳에서 말한다.** 반복은 새 정보나 이해를 더할 때만 둔다. 다른 페이지가 설명한 것은 링크하고, 관련 문서 설명은 대상 페이지의 절 제목 말로 쓴다.
- **확인한 동작만 조건과 함께 쓴다.** 소스에서 확인하지 못한 것, 계획, 문서를 만들며 내린 결정의 흔적은 쓰지 않는다.

### 제목

- 핵심 키워드를 넣고 30자 안의 평서문으로 쓴다. 같은 층의 제목은 같은 형태로 맞춘다.
- 기존 제목은 앵커 때문에 함부로 바꾸지 않는다.

### tapflow 고유 규칙

- **AI 에이전트가 모델로 보내는 데이터는 AI 에이전트를 주어로 쓴다.** 그 데이터는 AI 에이전트와 모델 서비스의 일이다. 독자가 AI 에이전트를 연결하는 자리(MCP 서버, 개요, 탐색적 실행)에서만 이유 한 줄과 할 일을 쓰고 보안, 홈, `llms.txt`에는 쓰지 않는다.
- **대시보드가 이름을 붙이지 않은 화면에 이름을 지어 부르지 않는다.** 이름 있는 화면은 대시보드 표기를 그대로 쓴다.
- **역할 표는 역할마다 할 일이 다를 때만 둔다.**

### 문장

#### 2. 문장

- **독자에게 가장 익숙하고 정확한 말을 고른다.** 쉬운 말이 늘 명확한 것은 아니다. 개발자 페이지에서 flaky를 "가끔만 통과하는 단계"로 풀면 길어지고 뜻도 흐려진다. 독자 표의 "설명 없이 써도 되는 말"을 따른다.
- **누가 무엇을 하는지가 독자에게 분명하게 한다.** 독자가 할 일은 독자에게 말하고(EN `you`), 지시는 명령형으로 쓴다. 문장마다 주어를 다시 세울 필요는 없다. 주어가 앞 문장에서 분명하면 이어 쓰거나 생략하고, 대상이나 결과가 더 중요하면 수동형도 쓴다. 같은 주어("tapflow는", "The AI agent")로 시작하는 문장이 줄지어 있으면 문장을 합치거나 구조를 바꾼다. 행위자가 바뀌는 곳(운영자, 팀원, AI 에이전트)에서는 반드시 드러낸다.
- **동작과 확인 대상을 직접 쓴다.** "~를 보여 줍니다", "~라는 뜻입니다"처럼 결과를 해석하지 않는다.
- **문장 길이는 생각의 단위로 정한다.** 두 생각이 섞인 문장은 나누고, 한 생각이나 서로 기대는 사실(조건과 결과, 원인과 해결)은 한 문장에 둔다. 짧게 자른 문장이 이어지지 않으면 관계를 독자가 추론해야 한다. 문단을 소리 내어 읽어 이어지는지 본다.
- **조건은 독자의 상황으로, 지시 앞에 쓴다.** 흔한 경우를 먼저 쓰고 예외를 뒤에 쓴다.
- **구체적으로 쓴다.** 수치와 기준, 실제 명령·플래그·화면 라벨을 쓴다. 지시어는 가리키는 것이 하나뿐일 때 쓴다. 안 될 때의 안내는 가능한 원인을 덮는다.
- **덜어 낸다.** 메타 담화, 평가, 상투, 본문에서 상태 되풀이("(실험적)")는 독자에게 아무것도 주지 않는다. 기능이 가능하게 하는 일은 "할 수 있습니다"로 쓴다.
- **같은 것은 한 이름으로 부른다**(용어집). 약어는 처음 나올 때 풀어 쓰되, 독자가 아는 업계 약어(API, URL, CI, MCP, YAML)는 그대로 쓴다.
- **KO**: 한국어로 처음 쓴 문서처럼 읽혀야 한다. EN 문장과 1:1로 대응시키지 않고 의미를 지킨 채 나누고 합치고 순서를 바꾼다. 한국 개발자가 실제로 쓰는 말(flaky 테스트, 셀렉터, 어서션)을 고른다. 요청을 받는 행위자(AI 에이전트, 팀원)에는 "에게", 목적지(릴레이, 기기, 설정)에는 "에"를 쓴다. 번역투 목록은 `translate-brief.md`에 있다.

#### 3. 번역될 영어 (EN)

EN이 원본이라 EN의 구조는 번역에 남는다. 그렇다고 EN을 단순하게 만드는 것이 목표는 아니다. 개발자가 읽기 좋은 영어가 먼저고, 아래는 번역할 때 뜻이 흐려지는 곳을 피하는 기준이다(Microsoft의 [global communications](https://learn.microsoft.com/en-us/style-guide/global-communications/writing-tips)).

- 문장 중간에 끼운 동격과 관계절은 번역하면 관형어가 겹친 명사구가 된다. 덧붙일 정보가 핵심이 아니면 따로 쓰거나 뺀다.
- `it`, `this`, `so`가 앞 절 전체를 가리키면 번역에서 대상이 흐려진다("says so"). 가리키는 것을 명사로 쓴다.
- `only`와 `not`은 꾸미는 말 옆에 둔다. 조동사(must, should, can, may)의 강도는 의도한 대로 고른다.
- 관용구, 라틴어 약어, 세미콜론과 문장 중간의 em dash는 번역에서 깨지기 쉽다.
- 동작을 직접 말하는 동사를 쓴다("could be done", "the way X does"보다 "checks", "the same way as").

#### 빌드 상태 표현

상태 값(`Backlog` / `In Progress` / `Done` / `Rejected`, `packages/relay/src/api/builds.ts`)의 뜻을 설명할 때 이 문구를 쓴다.

| Status | EN | KO |
|--------|----|----|
| Done | Stakeholders approved | 이해관계자 승인 완료 |
| Rejected | Issues found, needs fixes | 문제 발견, 수정 필요 |
| In Progress | Ready for review | 리뷰 준비 완료 |
| Backlog | Not yet ready | 준비 전 |

#### GitHub Actions 예제

`${{ }}` 표현식을 `run:` 스크립트 안에 직접 넣지 않는다. GitHub는 표현식을 먼저 치환하고 스크립트를 셸에 넘기므로, 커밋 메시지나 PR 제목처럼 밖에서 들어온 값이 셸 명령으로 실행될 수 있다(스크립트 인젝션). 멀티라인이면 YAML 들여쓰기도 깨진다. 표현식은 `env:`에서 셸 변수로 묶고 `run:`에서는 `"$VAR"`로 쓴다.

```yaml
# ❌ 밖에서 온 값이 셸 코드로 치환되고 YAML 들여쓰기도 깨진다
-F "body=Branch: ${{ github.ref_name }}
Commit: ${{ github.sha }}"

# ✅ env에서 묶은 뒤 $'\n'로 잇는다
env:
  BRANCH: ${{ github.ref_name }}
  COMMIT: ${{ github.sha }}
run: |
  COMMENT="Branch: $BRANCH"$'\n'"Commit: $COMMIT"
```

#### 보조 본문 (`::: aside`)

본문보다 한 단계 낮은 글이다. 상자 없이 작은 글씨와 옅은 색으로 나온다(`config.ts`의 컨테이너, `custom.css`의 `.aside`).

- **쓰는 곳**: 건너뛰어도 흐름이 끊기지 않는 곁가지 사실. 용어 구분("수식어 없는 '에이전트'는 tapflow 에이전트"), 이름이 같은 다른 제품과 무관하다는 안내 같은 것.
- **쓰지 않는 곳**: 놓치면 실패하는 내용은 `::: warning`, 알아 두면 좋은 팁은 `::: tip`이다. 상자는 눈을 끌고 aside는 눈을 덜 끈다. 독자가 꼭 읽어야 하면 aside가 아니다.
- EN/KO 같은 자리에 둔다.

#### 검수 체크리스트 (사람에게 보이기 전에 먼저 거른다)

규칙 위반을 찾는 목록이 아니라 독자 쪽에서 묻는 질문이다. 리뷰어 브리프도 같은 질문으로 본다.

- **정보 설계**: 독자가 먼저 알아야 하는 것이 앞에 있는가. 문단마다 역할이 하나인가. 내부 설명이 사용 방법을 가리지 않는가.
- **독자 이해**: 이 독자에게 맞는 설명 수준인가. 독자가 아는 업계 용어를 풀어 쓰거나, 업계 용어로 될 것을 새 개념으로 만들지 않았는가. 읽은 뒤 실제로 기능을 쓸 수 있는가.
- **자연스러움**: 문단 전체가 이어지는가. 같은 주어나 같은 구조가 반복되는가. 지나치게 잘게 자른 곳이 있는가. 코드 주석이나 구현 설명처럼 읽히는가. KO는 번역문처럼 읽히는가.
- **정확성**: 검증 범위와 지원 범위를 정확히 말하는가. 단순하게 쓰다 뜻이 흐려지거나, 기능에 없는 보장이 들어가지 않았는가.
- **정보 밀도**: 새 정보 없는 반복이 있는가. 나누다가 정보 간 관계가 약해진 곳이 있는가.
- **형식**: 다이어그램 라벨은 페이지 언어로, 같은 대상은 같은 라벨로 쓰고 `<br/>`로 나눠 잘리지 않게 한다. 수치는 성격(최대, 평균, 약)까지 맞춘다. KO 굵은 글씨가 문장부호로 끝나면 바로 뒤에 조사를 붙이지 않는다(`<strong>`을 쓰거나 띄운다, `docsKoBold`).

판단의 근거가 된 사례(무엇이 문제였고 어떻게 고쳤고 언제는 그렇게 하지 않는지)는 `/write-docs`의 `cases.md`에 있다. 작성자와 리뷰어가 함께 읽는다.

원칙의 우선순위, 문서 유형과 흐름, 정보 구조, 제목은 토스 [technical-writing](https://github.com/toss/technical-writing) 가이드를 참고해 tapflow에 맞게 다시 썼다. 원문(CC BY-NC-SA 4.0)을 옮기지 않고 원칙만 가져왔다. 문장 원칙은 Diátaxis, Google developer documentation style guide, Microsoft Writing Style Guide의 Global English를 읽고 판단 기준으로 정리했다. 층으로 나누는 구성은 Cursor pstack의 technical-writing 스킬과 Gemini CLI의 docs-writer 스킬을 참고했다. docs 말투는 우리 규칙대로 합니다체를 유지한다.

## 확인된 동작 및 주의사항

### 1. sh/bash 코드블럭에서 `<placeholder>` 사용 금지

shiki의 sh/bash TextMate grammar은 `<url>`, `<port>`, `<name>` 등 angle bracket을 **HTML 태그**로 토크나이즈한다.
`<url>` → `<ur` = `entity.name.tag` (초록), `l` = 일반 텍스트 (검정) → 색이 깨진다.

**커뮤니티 컨벤션** (Vite, VitePress, Vitest 공식 docs 동일):
- `sh` 코드블럭: 실행 가능한 커맨드 형태만. 옵션은 생략.
- `<placeholder>` 표기: 테이블 셀 인라인 코드로만 사용.

```md
<!-- ❌ -->
```sh
tapflow status [--relay <url>]
```

<!-- ✅ -->
```sh
tapflow status
```

| Option | Description |
|--------|-------------|
| `--relay <url>` | Relay URL |
```

---

### 2. `.VPNav` background-color 직접 지정 금지

VitePress는 `--vp-nav-bg-color: var(--vp-c-bg)` 로 nav 배경을 내부에서 처리한다.
`.VPNav`에 `background-color`를 명시하면 VitePress 내부 스타일과 충돌해 의도치 않은 레이어 문제가 생긴다.

배경색은 `--vp-c-bg` 변수만 조정한다.

---

### 3. 다크 모드 구분선(divider-line) 보이지 않는 문제

VitePress 기본값 `--vp-c-gutter: #000000` (dark)이 우리 배경 `#0a0a0a`에서 안 보인다.

```css
/* custom.css */
.dark {
  --vp-c-gutter: #2a2a2a;
}
```

---

### 4. `--vp-c-brand-1` 변경 시 UI 컨트롤 오염

`--vp-c-brand-1` 을 바꾸면 nav active, sidebar active, next page link뿐 아니라
**Search 입력창 border, dark mode Switch hover border** 도 같이 바뀐다.

UI 컨트롤 border를 브랜드 색이 아닌 텍스트 색으로 유지하려면 별도 오버라이드 필요:

```css
.VPSwitch:hover { border-color: var(--vp-c-text-1) !important; }
.search-bar:focus-within { border-color: var(--vp-c-text-1) !important; }
.DocSearch-Form { border-color: var(--vp-c-text-2) !important; }
.DocSearch-Button:hover { border-color: var(--vp-c-text-1) !important; }
```

---

### 5. 사이드바 level-1 active indicator

VitePress CSS는 기본적으로 level-2 이상에만 `.indicator` 활성화 스타일을 적용한다.
level-1 항목에도 표시하려면 명시적으로 추가해야 한다.

```css
.VPSidebarItem.level-1.is-active > .item > .indicator {
  background-color: var(--vp-c-brand-1);
}
```

---

### 6. 헤딩 안 인라인 코드 폰트 불일치

`h1`/`h2`/`h3` 안의 `` `code` `` 는 기본적으로 모노폰트·코드 색상이 적용되어 헤딩과 이질감이 생긴다.

```css
.vp-doc h1 code,
.vp-doc h2 code,
.vp-doc h3 code {
  font-family: inherit;
  font-size: 0.95em;
  font-weight: 600;
  color: inherit;
  letter-spacing: inherit;
}
```

---

### 7. 섹션 구분에 `---` 사용 금지

VitePress는 `h2`에 기본으로 `border-top: 1px solid var(--vp-c-divider)`를 적용한다.
`---`(`<hr>`)를 h2 앞에 쓰면 `<hr>` + h2 border-top이 겹쳐 구분선이 두 줄로 렌더링된다.

- ❌ 섹션 사이에 `---` 추가
- ✅ `---` 없이 `## Section` 바로 작성 — h2 border-top이 구분선 역할을 함

기존 파일을 편집할 때 `---`가 있으면 제거한다. 다른 docs 페이지(`ios-agent.md`, `quick-start.md` 등)는 모두 `---`를 쓰지 않는다.

---

### 8. 코드블럭 `.line` span의 display

`.line` span에 `display: block` 을 주면 `<pre>` 안의 `\n` 텍스트 노드와 겹쳐 빈 줄이 생기고 코드블럭 높이가 깨진다.
`display: inline-block; width: 100%` 을 사용한다.

```css
.vp-doc div[class*='language-'] pre code .line {
  display: inline-block;
  width: 100%;
}
```
