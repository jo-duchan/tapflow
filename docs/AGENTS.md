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
- 페이지 URL은 섹션 접두사를 따른다(`/get-started/`, `/testing/`, `/ai-agents/`, `/automation/`, `/operate/`, `/reference/`, `/troubleshooting/`). `/testing/`·`/ai-agents/`·`/automation/`은 세 쓰임(수동 QA, AI 에이전트 QA, 자동화 QA) 섹션이다. 페이지를 옮기면 옛 URL을 `.vitepress/moves.json`에 추가하고 `node scripts/docs-redirects.mjs --write`로 `vercel.json`을 다시 만든다. 한 번 렌더된 헤딩 id는 `.vitepress/frozen-ids.json`에 고정되어 있어 없앨 수 없다(`docsMoves` 테스트). 자세한 규칙은 `/write-docs` §4·§5에 있다.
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
- **실험적·지원 중단 예정은 frontmatter `status` 하나로 표시한다**(`experimental`, 또는 `deprecated` + `replacedBy: /경로`). 배너·사이드바 배지·`llms-full.txt`가 여기서 만들어지므로 경고 박스를 손으로 쓰지 않는다. 형식은 `/write-docs` §3.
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
| 단계가 재생될 때 찾는 기준(셀렉터나 화면 위치) | (단계의) 이름 | (a step's) name | — |
| a flow's step (and a captured step) | 단계 | step | KO 산문의 "스텝" |
| device | 기기 | device | 디바이스 |
| directory | 디렉터리 | directory | 디렉토리 |
| simulator / emulator | 시뮬레이터 / 에뮬레이터 | simulator / emulator | 시뮬 |
| personal access token | 처음에 "개인 액세스 토큰(PAT)", 이후 PAT | "personal access token (PAT)" first, then PAT | 설명 없는 첫 PAT |
| team member | 팀원, 팀 전체 | teammate, the whole team | QA팀 |
| the person who sets up and runs tapflow (installs it, keeps the relay and agents running). Not a role: the first account is an Admin, but any Admin can invite, and an Admin need not be the operator | 운영자 | operator | "운영자(Admin)", "an operator (Admin)"처럼 역할과 같다고 쓰는 표기 |
| the machine the relay runs on (Mac, Linux or Docker host) | 릴레이 호스트 | relay host | 릴레이가 Mac이 아닐 수 있는 문맥의 "릴레이 Mac", "the Mac the relay runs on" |
| comment on a build | 댓글 | comment | 코멘트 |
| pinch (two-finger zoom) | 핀치 | pinch | 꼬집기, 핀치 줌 |
| long press | 길게 누르기 | long press, hold | 롱프레스, 롱 프레스, 롱탭 |
| toolbar (the bar above the device screen) | 툴바 | toolbar | 도구 모음 |
| password | 비밀번호 | password | 암호(macOS 화면 문구를 그대로 옮길 때만 예외) |
| a build's review status | 리뷰 상태 | review status | 검토 상태 |
| bundle ID | bundle ID | bundle ID | 번들 ID |
| deep link | 딥 링크 | deep link | KO 산문의 "딥링크" (UI 라벨 **Open a deeplink**, **Deeplink URL**은 그대로) |
| dashboard token Type **API** (`view, builds:write`) | API 유형 토큰(또는 API 유형 PAT), 스코프를 괄호로 한 번 병기 | API-type token (or API-type PAT), scopes in parentheses once | "view-scope PAT", "API 토큰", 스코프 없는 "PAT"만으로 종류 지시 |

- 약어는 페이지에서 처음 나올 때 풀어 쓴다(AVD, PAT, TLS 등). 업계에서 그대로 쓰는 약어(API, URL, CI)는 예외다.
- 새 용어가 두 번 이상 나오면 이 표에 행을 추가한다.
- 툴바·비밀번호·리뷰 상태·bundle ID 행은 2026-11-29에 추가했다. 그 전에 쓴 페이지에는 "번들 ID", "암호"가 남아 있고, 섹션을 다시 쓸 때 맞춘다.
- 기존 헤딩의 표기를 바꿀 때는 앵커가 깨지지 않게 원래 id를 `{#기존-id}`로 명시한다.

### 원칙이 충돌할 때

문서는 틀린 내용 없이, 처음 보는 독자가 가장 적게 헤매도록 쓴다. 아래 원칙이 서로 부딪히면 이 순서를 따른다.

1. 기술적 정확성. 문장을 자연스럽게 하려고 조건이나 예외를 지우지 않는다.
2. 독자의 이해와 목표 달성
3. 정보의 완전성. 간결한 문서와 정보가 빠진 문서는 다르다.
4. 구조와 표현의 일관성
5. 간결함과 자연스러움

### 문서 유형과 흐름

독자가 이 페이지를 왜 여는지가 유형을 정하고 유형이 절의 순서를 정한다. "독자는 이미 tapflow 사용자다"라고 가정하지 않는다. 그 가정이 온보딩 경로에서 정의 없는 용어와 역할 구분 없는 안내를 만들었다(팀원을 대상으로 한 페이지가 27개 중 2개였다).

| tapflow 페이지 | 유형 | 독자와 목적 | 흐름 |
|---|---|---|---|
| 소개, 빠른 시작, 팀원 가이드 | 학습 | 처음 써 보는 사람 | 목표 → 준비 → 단계 → 결과 확인 |
| 운영 how-to (Environment setup, Upload from CI 등) | 작업 | 정해진 일을 하려는 운영자 | 결과 → 전제 → 단계 → 확인 |
| 문제 해결 (`troubleshooting/`) | 문제 해결 | 증상을 겪고 있는 사람 | 증상 → 원인 → 해결 → 확인 |
| 레퍼런스 (CLI, Configuration, REST API) | 참조 | 값을 찾아보는 사람 | 개요 → 항목(표) → 예제 |
| 개념 (Performance, Security) | 설명 | 원리를 알고 싶은 사람 | 개념 → 배경 → 원리 → 활용 |
| 기능 페이지 (Audio, Network Control, Flow Capture 등) | 설명 + 작업 | 무엇이고 어떻게 쓰는지 알고 싶은 팀원·개발자 | 가치 → 사용 방법 → 플랫폼 지원·제한 → 설정 |
| 쓰임 개요 (수동 QA, AI 에이전트 QA, 자동화 QA) | 설명 | 이 쓰임이 무엇이고 어디서 시작할지 알고 싶은 사람 | 가치 → 쓰는 흐름 → 하위 페이지 |

쓰임 개요에는 절차 세부(설치 명령, 토큰 유형, 주소 형식)와 내부 구조(어떤 부품을 거쳐 기기에 닿는지)를 넣지 않는다. 단계마다 무엇을 하는지, 어디서 하는지, 무엇이 필요한지만 쓰고 하위 페이지로 링크한다. AI 에이전트 QA 개요가 npm, "API 유형", `ws://`, 연결 구조 문단을 담았다가 모두 빠졌다.

- 흐름은 고정 템플릿이 아니다. 유형을 섞을 수 있다. 흐름의 단계가 곧 절은 아니다. "확인"은 단계마다 적는 기대 결과일 수 있다. 형식을 맞추려고 빈 절을 만들지 않는다.
- 문제 해결 페이지는 "어떻게 고치나"에 답한다. 오류 문구는 검색되도록 헤딩에 그대로 두고 항목마다 원인, 해결, 확인까지 쓴다. 환경(플랫폼, 버전)에 따라 해결이 다르면 그 차이를 쓴다.
- 같은 유형의 페이지는 절 이름과 순서를 같게 둔다(KO 끝 절은 "관련 문서", 튜토리얼은 "다음 단계"). 독자는 한 페이지에서 익힌 위치를 다음 페이지에서도 찾는다.

### 정보 구조

- **첫 문단은 핵심부터 쓴다.** 제목 아래 첫 문단만 읽어도 "이 페이지로 무엇을 할 수 있는가"를 알아야 한다. 기능의 정의와 독자가 얻는 가치는 한 생각으로 보고 한 문장에 함께 쓸 수 있으면 나누지 않는다. "~를 사용하면 ~를 플로우로 저장해 CI에서 회귀 테스트로 실행할 수 있습니다." 이 묶음은 페이지가 다루는 기능에만 적용한다. 그 문장에 나오는 다른 용어는 아래 규칙대로 따로 정의한다.
- **용어는 그 용어를 주어로 한 문장이나 링크로 정의한다.** 다른 말을 하는 문장 중간에 동격(`a flow, a YAML file of the steps,`)으로 끼우지 않는다. 정의는 독자가 그 용어로 무언가를 해야 하는 자리(설정값을 넣는다, 화면에서 찾는다)에 둔다. 그런 자리가 없으면 정의하지 않고 링크만 건다. 약어를 푸는 것만으로는 독자가 할 수 있게 되는 일이 없다. tapflow 고유의 개념은 독자가 아는 말로 무엇인지 먼저 말하고, tapflow 것이라는 점과 자세한 문서 링크를 붙인다. ❌ "플로우는 테스트 단계를 나열한 YAML 파일입니다"(아무 YAML에나 맞는다) ✅ "플로우는 tapflow 형식의 YAML로 쓴 UI 테스트이며 tapflow가 단계별로 재생합니다." 첫 문단에서 정의까지 하면 핵심 문장이 흐려진다. ❌ "확인한 경로는 단계를 담은 YAML 파일인 플로우로 저장해…" ✅ 첫 문단은 "플로우로 저장해 CI에서 실행할 수 있습니다"까지, 저장을 다루는 절에서 "플로우는 테스트 단계를 적은 YAML 파일입니다."
- **일반론이나 문제 제기로 시작하지 않는다.** "~할 때가 많습니다", "~는 중요합니다"로 여는 문장은 독자에게 아무것도 주지 않는다.
- **구현 세부는 핵심 뒤에 둔다.** 도구 이름, 인자, 내부 동작은 "어떻게 하나"를 묻는 절에서 처음 꺼낸다. 첫 문단에 `connect_device`와 `capture: true`가 나오면 순서가 틀렸다.
- **문단 하나는 질문 하나에 답한다.** 무엇을 하는가, 믿어도 되는가, 무엇과 같은가는 각각 다른 문단이다. 질문이 바뀌면 문단을 나눈다.
- **문단 첫 문장은 그 문단의 주제를 말한다.** 독자가 아직 묻지 않은 배경이나 곁가지로 문단을 열지 않는다. 문단마다 첫 문장만 이어 읽으면 페이지의 개요가 되어야 한다. ❌ 연결 방식을 다루는 문단을 "이 기기는 팀원이 QA 세션에서 쓰는 기기와 같습니다"로 연다. ✅ "AI 에이전트는 릴레이를 거쳐 기기에 닿습니다."
- **"믿어도 되는가"는 메커니즘과 경계로 답한다.** 무엇이 어떤 순서로 일어나는지(초기화 → 재생 → 통과할 때만 반환)를 쓰고, 그것이 보장하지 않는 것을 따로 한 문장으로 쓴다. "안정적입니다" 같은 평가로 대신하지 않는다.
- **다음 문장은 앞 문장에서 이어진다.** 문장마다 주어가 바뀌고 서로 다른 사실이 나란히 놓이면 사실이 맞아도 독자는 연결을 스스로 추론해야 한다. 문장은 독자가 다음에 궁금해할 순서로 놓는다.
- **기본에서 세부로 간다.** 개념 → 사용법 → 예제 → 심화 순서로 둔다. 코드나 명령을 보여 주기 전에 무엇을 위한 것인지 먼저 말한다. 실행 결과가 눈에 보이지 않는 명령이면 코드 뒤에 무엇이 되었는지, 다음에 무엇을 하는지 한 문장으로 쓴다.
- **다른 페이지가 이미 설명한 것은 링크한다.** 같은 설명을 두 곳에 두면 한쪽만 고쳐진다.
- **관련 문서 설명은 링크된 페이지가 쓰는 말로 요약한다.** 그 페이지의 절 제목을 보고 쓴다. EN 설명을 직역하지 않는다. ❌ "플로우를 얻는 방법"(`where flows come from` 직역) ✅ "플로우를 만드는 방법과 플로우를 재생하고 결과를 확인하는 방법"(자동화 QA의 절 제목)

### 제목

- 핵심 키워드를 넣고 30자 안으로 쓴다.
- 평서문으로 쓴다. 질문형("~하려면?")이나 조건절로 끝나는 제목("~에 도달하려면")은 쓰지 않는다.
- 같은 층의 제목은 같은 형태로 맞춘다. 작업 단위 how-to의 H2는 "무엇을 한다"(`## 빌드 업로드`)처럼, 레퍼런스의 H2는 대상 이름(`## tapflow doctor`)으로 쓴다.
- 이 규칙은 새 제목에 적용한다. 기존 제목은 앵커 때문에 함부로 바꾸지 않는다.

### 한 페이지에는 주제 하나

- 제목이 `####`(H4)까지 내려가면 페이지를 나눌 신호로 본다. H3까지만 쓴다.
- 여러 기능을 한 페이지에서 소개해야 하면, 개요 페이지를 두고 각 기능 페이지로 링크한다(표 한 칸에 기능 설명을 몰아넣지 않는다).

### 문장

- **누가 하는 일인지에 따라 주어를 정한다.** 독자가 하는 일은 독자를 주어로 쓴다("설정에서 토큰을 만들면 ~할 수 있습니다"). 시스템이 스스로 하는 일은 시스템을 주어로 둔다("tapflow가 기기를 초기화합니다", "AI 에이전트가 `capture_flow`를 호출합니다"). 독자가 직접 하지 않는 일을 명령형으로 쓰지 않는다. 운영자, 팀원, AI 에이전트처럼 할 일이 다른 사람이 섞이면 문장마다 누구인지 드러낸다. 번역에서 주어가 흐려지기 쉬우니 검토할 때 따로 본다.
- **역할은 주절의 주어로 쓰고 할 일을 동사로 쓴다.** 관계절(`The operator, who runs …, has …`)로 역할을 설명하지 않는다. 그 자리에서 할 일이 없는 역할은 이름을 꺼내지 않는다. ❌ "운영자는 릴레이와, 기기가 실행되는 머신을 관리합니다. 운영자가 따로 설정할 것은 없습니다." ✅ "릴레이 쪽에서는 따로 설정할 것이 없습니다."
- **설정 절차는 장소를 먼저 말하고 독자를 행위자로 둔다.** "~하는 사람이", `Whoever …` 대신 어디서 하는지로 연다. ❌ "AI 에이전트를 사용하는 사람이 자신의 컴퓨터에서 설정합니다." ✅ "설정은 AI 에이전트를 쓸 컴퓨터에서 합니다."
- **조건은 독자가 처한 상황으로 쓴다.** 독자가 일부러 하지 않은 선택처럼 쓰지 않는다. ❌ "시나리오를 플로우로 저장하지 않고 CI에서 실행할 수도 있습니다" ✅ "플로우가 없는 시나리오도 CI에서 실행할 수 있습니다"
- **기본을 먼저 쓰고 조건은 따로 쓴다.** 문장 끝에 `as long as …`로 조건을 매달지 않는다. 조건이 독자가 갖춰야 할 것이면 그 자체를 한 문장으로 쓴다("AI 에이전트를 쓸 컴퓨터에서 릴레이에 접속할 수 있어야 합니다").
- 능동형으로 쓴다.
- 메타 담화("이 절에서는 ~를 설명합니다")를 쓰지 않는다. 바로 내용으로 들어간다.
- "빠르게", "적당히" 대신 수치나 기준을 쓴다(5분, 1280px, 기본 4000번 포트).
- **기능이 가능하게 하는 일은 단정하지 않는다.** "AI 에이전트는 기기를 조작해 앱을 테스트합니다"가 아니라 "테스트할 수 있습니다"로 쓴다.
- **한 문장에는 생각 하나를 담는다.** 조건, 예외, 결과가 한 문장에 몰리면 나눈다. 다만 짧게 만드는 것 자체가 목표는 아니다.
- **확인한 동작만 쓴다.** 소스에서 확인하지 못한 동작, 성능, 호환성은 쓰지 않는다(`/write-docs` 사실 표의 "미확인"). 계획은 본문에 쓰지 않고 필요하면 이슈로 링크한다.
- **처음 보는 독자가 이유를 모를 문장은 쓰지 않는다.** 문서를 만들며 내린 결정의 흔적(왜 이 페이지에는 상태 배너가 없는지 등)을 본문에 남기지 않는다.
- **절차는 실제 순서대로 쓴다.** "MCP 서버를 설치하고 AI 에이전트에 연결합니다"보다 "npm으로 설치하고 AI 에이전트의 MCP 설정에 등록합니다. 이때 릴레이 주소와 토큰을 넣습니다"처럼 쓴다.
- **역할 표는 역할마다 할 일이 다를 때만 둔다.** "링크를 열어 지켜본다"처럼 선택 사항뿐인 역할은 표에 넣지 않는다.
- **KO는 완전한 문장으로 쓴다.** "수동 업로드 없이."처럼 조각 문장을 독립 문장으로 두지 않고, 앞 문장에 잇거나 부사절로 쓴다. 어순은 주어 → 부사어 → 서술어다. "CI에서 빌드를 올리면 팀원 전체가 App Center에서 바로 확인할 수 있습니다." ✅ "팀원 전체가 별도 설치 없이 확인할 수 있습니다. Xcode 없이." ❌
- **요청을 받는 행위자에는 "에게", 목적지에는 "에"를 쓴다.** AI 에이전트, 팀원, 운영자처럼 요청이나 지시를 받아 움직이는 쪽은 "에게"다("AI 에이전트에게 테스트를 요청합니다"). 릴레이, 기기, 설정처럼 무언가가 들어가거나 닿는 곳은 "에"다("AI 에이전트의 MCP 설정에 등록합니다", "에이전트에 적용됩니다"). tapflow 에이전트는 프로세스이므로 "에"를 쓴다. 한 문장에 "에게"가 둘 나오면 문장을 다시 짠다.
- EN의 em dash 뒤 짧은 덧붙임(`— no manual uploads`)은 영어에서 자연스러우니 써도 된다. KO로 옮길 때 그 모양을 따라 조각 문장을 만들지 않는다.

#### 번역될 영어로 쓴다 (EN)

EN이 원본이고 KO는 번역이다. EN 문장의 구조는 번역에 그대로 남는다. 동격은 KO에서 관형어가 겹친 명사구가 되고, 관계절은 쉼표로 끊긴 문장이 된다.

- 문장 중간에 동격이나 관계절을 넣지 않는다. 덧붙일 정보는 따로 한 문장으로 쓰거나 뺀다.
- 쉼표가 셋을 넘는 문장은 나눈다. 구나 절을 셋 넘게 잇지 않는다.
- 수식어를 겹치지 않는다(`API-type personal access token issued in the dashboard`는 두 문장으로).
- `that`, `who`를 생략하지 않는다. 주어 → 동사 → 목적어 어순을 지킨다.
- 근거: Microsoft Writing Style Guide의 [global communications](https://learn.microsoft.com/en-us/style-guide/global-communications/writing-tips), Google Technical Writing의 [short sentences](https://developers.google.com/tech-writing/one/short-sentences).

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

2026-11-29 시작하기 섹션 검토에서 나온 지적을 모았다. 사람이 다시 짚지 않도록 작성자(사람이든 AI든)가 먼저 본다.

- **첫 문단만 읽고 이 페이지로 무엇을 할 수 있는지 아는가.** 모르겠다면 첫 문단이 일반론, 구현 세부, 곁가지로 시작한 것이다("정보 구조").
- **문단 첫 문장만 이어 읽으면 개요가 되는가.** 안 된다면 주제가 아닌 문장으로 연 문단이 있다.
- **문단을 소리 내어 읽었을 때 이어지는가.** 문장마다 다른 사람이 자기 할 말만 붙인 것처럼 읽히면, 문장을 고치지 말고 그 문단이 답할 질문부터 다시 정해 새로 쓴다.
- **문서가 문서를 설명하지 않는다.** "이 문서에서 '에이전트'는 ~을 뜻한다", 상태 배지의 뜻 같은 문서 자체의 약속은 본문 절로 두지 않는다. 꼭 필요하면 위의 보조 본문(`::: aside`)으로 쓴다.
- **곁가지 사실은 흐름 밖으로.** "Microsoft App Center와는 관계없다"처럼 정의와 무관한 안내는 정의 문장 사이에 끼우지 않는다. 모아서 보조 본문으로 둔다.
- **상태를 본문에서 되풀이하지 않는다.** "(실험적)" 표시는 사이드바와 배너가 한다. "가장 성숙한 방식" 같은 평가도 쓰지 않는다.
- **없어도 되는 문장은 뺀다.** 읽는 사람이 묻지 않은 것을 미리 답하는 문장("수동 테스트는 나머지 둘에 의존하지 않는다")은 근거가 있을 때만 둔다.
- **넓은 말 대신 구체적으로.** "커뮤니티가 지원한다"처럼 뜻이 넓은 말은 무엇을 뜻하는지(누가 테스트하는지, 어디에 조건이 있는지)로 바꾸거나 링크로 넘긴다.
- **AI 에이전트가 모델로 보내는 데이터는 AI 에이전트를 주어로 쓴다.** 호스팅 모델이 받는 것은 tapflow가 아니라 그 AI 에이전트와 모델 서비스의 일이다. 보안, 홈, `llms.txt`에는 이 단서를 달지 않고, 독자가 AI 에이전트를 연결하는 자리(MCP 서버, 개요)에서만 이유 한 줄과 할 일을 쓴다. ❌ "MCP 서버로 다루는 내용이 네트워크 밖으로 나갑니다"(tapflow가 보내는 것처럼 읽힌다) ✅ "AI 에이전트는 읽은 내용을 자기 모델로 보냅니다. 클라우드 모델을 쓰면 … 외부로 나가면 안 되는 데이터로는 테스트를 요청하지 마세요."
- **화면에 없는 이름을 붙이지 않는다.** 대시보드가 이름을 붙이지 않은 화면(AI 에이전트 watch 링크로 여는 화면 등)은 "~ 페이지"라는 이름을 지어 부르지 말고 "이 링크로 여는 화면"처럼 쓴다. 이름 있는 화면은 대시보드의 표기를 그대로 쓴다.
- **조건이 있는 사실은 조건과 함께 쓴다.** "아무것도 설치할 필요가 없다", "외부로 나가지 않는다"처럼 단정하기 전에 예외(Tailscale을 쓰는 경우, 터널을 쓰는 경우)를 소스에서 확인한다. 예외가 있으면 범위를 좁혀 쓴다.
- **목록은 기준이 먼저다.** 핵심 개념, 비교 표, 다음 단계처럼 항목을 고르는 목록은 무엇을 넣는지 기준을 정하고 고른다. 한 쓰임(수동 QA)의 시점으로만 고르지 않는다.
- **수치는 성격까지 맞춘다.** 상한이면 "최대", 평균이면 "평균", 어림이면 "약". 소스의 값이 무엇인지 확인한다.
- **다이어그램 라벨**은 페이지 언어로 쓰고, 같은 대상은 다이어그램끼리 같은 라벨로, 상자에서 잘리지 않게 `<br/>`로 나눈다.
- **KO 굵은 글씨 뒤 조사**: `**Status (optional)**에서`처럼 문장부호로 끝나는 굵은 글씨 바로 뒤에 조사를 붙이면 굵게 닫히지 않는다. `<strong>…</strong>`을 쓰거나 띄어 쓴다(`docsKoBold` 테스트가 잡는다).
- **KO 표현**: "설치하지 않습니다"보다 "설치할 필요가 없습니다", "부류"보다 "종류", "할 수 있는 작업"보다 "작업 권한"처럼 읽는 사람 쪽에서 자연스러운 말을 고른다.

원칙의 우선순위, 문서 유형과 흐름, 정보 구조, 제목, 페이지 분할, 문장 원칙은 토스 [technical-writing](https://github.com/toss/technical-writing) 가이드(문서 유형, 정보 구조, 문장, AI와 함께 쓰기)를 참고해 tapflow에 맞게 다시 썼다. 원문(CC BY-NC-SA 4.0)을 옮기지 않고 원칙만 가져왔다. 용어 정의, 문단 첫 문장, 역할과 설정 절차, 조건의 위치, 신뢰의 메커니즘, 번역될 영어 규칙은 Diátaxis, Google Technical Writing, Microsoft Writing Style Guide와 Stripe·Vercel·Linear·Playwright 문서를 읽고 보탰다. docs 말투는 우리 규칙대로 합니다체를 유지한다.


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
