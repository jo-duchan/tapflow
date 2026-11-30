---
name: write-docs
description: tapflow VitePress 사용자 문서(docs/)를 쓰거나 고칠 때 쓴다. 새 페이지, 기존 페이지 갱신, 섹션 재작성, 검토, EN→KO 번역, 사용자 피드백 반영을 모두 포함한다. 사실 표(소스 file:line), 유형별 흐름에 맞춘 개요, 같은 사실 grep, 작성 맥락 없는 적대적 리뷰(사실·독자), Codex 번역 도구, 렌더링 스크린샷까지의 절차. 내부 AGENTS.md·작업 로그·contributing/에는 쓰지 않는다(그쪽은 /context-sync).
---

아래 대상으로 VitePress 문서를 쓰거나 고친다: **$ARGUMENTS**

이 스킬은 절차다. 무엇이 좋은 문장인지, 용어는 어떻게 쓰는지 같은 규칙은 `docs/AGENTS.md`에만 있다(같은 규칙을 두 곳에 적으면 어긋난다). 규칙이 바뀌면 그 파일을 고치고, 여기에는 포인터만 둔다. 예외는 번역에만 해당하는 규칙(번역투, 그대로 둘 것)을 담은 `translate-brief.md`다. 번역 브리프는 문장 원칙과 용어집을 `docs/AGENTS.md`에서 그때그때 붙인다.

## 사전 준비

- `docs/AGENTS.md`: 한/영 작성, 플랫폼 중립 언어, 배지와 페이지 상태, 용어집, 원칙이 충돌할 때의 순서, 문서 유형과 흐름, 정보 구조, 제목, 문장 원칙, 보조 본문, 검수 체크리스트, 빌드 상태 표현, GitHub Actions 예제, 그리고 "확인된 동작 및 주의사항"(sh 코드블럭의 `<placeholder>` 금지, `---` 구분선 금지 등)의 정본. 읽고 따른다.
- `docs/.vitepress/config.ts`: 현재 사이드바 구조.
- 고치는 작업이면 대상 페이지 EN/KO 양쪽.

## 모드

- **새 페이지**: `docs/AGENTS.md` "문서 유형과 흐름"에서 유형을 고르고 3절의 템플릿에서 시작한다. 등록 3곳(EN 사이드바, KO 사이드바, `llms.txt`)을 빠뜨리지 않는다.
- **기존 페이지 갱신**: 페이지 구조와 헤딩 id를 유지한 채 고친다. frontmatter가 없으면 이번에 `description`을 추가한다.
- **섹션 재작성**: 사이드바 섹션 하나(예: AI 에이전트 QA)의 페이지를 EN부터 다시 보고 KO를 새로 옮긴다. 아래 "작업 순서"의 단계를 모두 밟는다. 섹션 하나가 PR 하나다.
- **사용자 피드백 반영**: 지적받은 문장만 고치지 않는다. 같은 원인이 페이지의 다른 곳, 다른 페이지에도 있는지 본다(같은 사실 grep, 체크리스트). KO만 지적받아도 원본인 EN이 원인인지 먼저 본다. 지적마다 "어떤 규칙이 있었으면 이걸 막았나"를 묻고, 없으면 그 규칙을 `docs/AGENTS.md`(번역에만 해당하면 `translate-brief.md`)에 ❌/✅ 한 쌍과 함께 같은 PR로 넣는다. 용어 문제면 용어집 행을 추가한다.

**사실이 바뀌는 모든 변경**(명령·플래그·기본값·숫자·UI 레이블·동작 조건): 같은 사실이 나오는 곳을 `docs/` 전체(EN + KO, `docs/public/llms.txt` 포함)에서 grep해 같은 변경에서 모두 고친다. 한 곳만 고치면 나머지가 틀린 채 남는다(`android-34`가 세 페이지에, "포트 4000"이 `configure` 페이지에 남았던 것처럼).

## 1. 독자 — 페이지 유형이 정한다

페이지 유형, 그 유형의 독자와 절 순서는 `docs/AGENTS.md`의 "문서 유형과 흐름"에 있다. 쓰기 전에 유형을 하나 정한다(섞는다면 무엇과 무엇을). 7절의 개요는 그 흐름으로 만든다.

모든 유형에 공통으로 적용한다.

- **첫 문단은 이 페이지로 무엇을 할 수 있게 되는지 말한다**(`docs/AGENTS.md` "정보 구조"). 기능 페이지라면 지원 플랫폼과 기본 켜짐 여부도 첫 문단에서 알 수 있어야 한다.
- **검색으로 바로 들어와도 읽혀야 한다.** 사이드바 순서로 왔다고 가정하지 않고, 전제조건은 링크로 건다.
- **용어는 독자가 그 용어로 무언가를 해야 하는 자리에서 정의한다.** 설정값을 넣는 문장, 화면에서 찾는 문장 같은 곳이다. 그런 자리가 없는 페이지에서는 정의하지 않고 링크만 건다(`docs/AGENTS.md` "정보 구조"). 정의와 표기는 `docs/AGENTS.md` 용어집을 따른다.
- 누가 하는 일인지는 `docs/AGENTS.md` "문장"의 주어 규칙을 따른다.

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
  - 소스에서 못 찾으면 쓰지 않고 완료 보고에 "미확인"으로 적는다. 다른 docs 페이지는 근거가 아니다.
  - 고치는 작업이면 지금 페이지에 있는 사실도 전부 표에 넣는다. #1273에서 잡힌 사실 오류 중 셋(초대 링크 주소의 순서, **Change password** 누락, Android Studio에 Mac이 필요하다는 서술)은 그 PR이 손대지 않은 문장에 있었다.
- **작성 후**: 쓴 문서를 다시 읽으며 사실마다 목록과 대조한다. 샘플 출력은 실제 출력 코드와 글자 단위로 맞춘다.

## 3. 페이지 템플릿

새 페이지는 frontmatter `title`·`description`이 필수다. 아래 템플릿은 본문만 보여 주므로, 어느 유형이든 이 머리말을 맨 위에 붙인다.

```md
---
title: {제목}
description: {한 문장. llms.txt 설명과 맞춘다}
---
```

**실험적이거나 지원 중단 예정인 페이지는 frontmatter에 `status`를 단다.** `status: experimental`, 또는 `status: deprecated`와 대체 페이지 `replacedBy: /경로`(`/ko` 없이, KO 페이지도 같은 값)다. 값이 없으면 정식이다. 페이지 맨 위 배너와 사이드바 배지, `llms-full.txt`의 `Status:` 줄은 이 값에서 만들어지므로 **경고 박스를 본문에 손으로 쓰지 않는다.** `llms.txt` 행 끝에는 `(experimental)` 또는 `(deprecated → https://www.tapflow.dev{replacedBy})`를 직접 붙이고, `pageStatus` 테스트가 frontmatter와 맞는지 검사한다. 정식 페이지 안의 실험적 절 하나는 H2 아래에 `<Badge type="warning" text="Experimental" />`(KO `text="실험적"`)를 단다. 상태가 약속하는 것은 `docs/AGENTS.md`의 "배지와 페이지 상태"에 있다(사용자 문서에는 설명 절을 두지 않는다). `pnpm docs:dev` 중 `status`를 바꾸면 사이드바는 dev 서버를 다시 띄워야 반영된다(config는 시작할 때 한 번 읽는다).

템플릿은 `docs/AGENTS.md` "문서 유형과 흐름"의 유형별 출발점이다(괄호 안이 그 유형). 흐름의 단계가 곧 절은 아니다. 학습의 "결과 확인"과 작업의 "확인"은 단계마다 적는 기대 결과로 들어간다. 순서는 유지하되 해당 없는 섹션은 생략한다. 문제 해결 유형은 `docs/troubleshooting/`의 기존 페이지를 본뜬다(증상 헤딩 아래 원인, 해결, 확인).

**튜토리얼** (학습. 처음부터 끝까지 따라 하면 결과가 보이는 페이지)
```md
# {무엇을 해내는가}
{끝나면 무엇이 되어 있는지 1~2문장}
::: info 시작하기 전에   ← 하드웨어, OS, 필요한 권한, 준비물. 걸리는 시간 안내는 넣지 않는다(설치 가이드에서 드물고, 오래 걸리는 다운로드는 그 도구가 진행을 보여 준다)
## 1. {단계}   ← 단계마다 실행할 것과 기대 결과(실제 출력)
## 다음 단계
```

**How-to** (작업. 목표가 있는 운영자, 동작만 쓰고 배경 설명은 링크로 뺀다)
```md
# {결과를 말하는 제목}
{이 페이지로 무엇을 설정하게 되는지. 전제조건 링크}
## {단계 또는 시나리오}   ← 옵션 전체 목록은 레퍼런스로 링크
## 문제 해결 / 관련 문서
```

**기능 페이지** (설명 + 작업. 팀원 관점)
```md
---
title: {기능 이름}
description: {한 문장. llms.txt 설명과 맞춘다}
---
# {기능 이름}
<Badge type="info" text="iOS only" />   ← 한쪽 플랫폼 전용인 페이지에만 단다. 기본은 양쪽 지원이라 양쪽 배지는 달지 않는다. 한쪽 전용인 절은 그 절 제목 아래에 단다. 문구는 "iOS only"/"Android only", KO "iOS 전용"/"Android 전용"뿐이다(맨 "iOS"는 '지원'으로 읽혀 금지, `pageStatus` 테스트가 검사). 차이는 Platform support 표가 말한다
{무엇을 하고 누구에게 쓸모 있는지 1~2문장, 기본 켜짐 여부}
<VideoPlayer ... />   ← 있으면
## How to use          ← 대시보드에서의 단계
## Platform support    ← iOS/Android 표: 지원 여부, 전제조건, 차이
## Limits
## Setup (operator)    ← 운영자 작업이 필요한 기능만. 팀원이 건너뛸 수 있게 분리
## Troubleshooting     ← 이 기능에 한정된 증상. 공통 증상은 /troubleshooting 아래 영역 페이지 링크
## Related
```
KO 절 이름은 `translate-brief.md`의 대응을 따르고 `{#id}`는 EN과 같게 둔다.

**레퍼런스** (참조. 찾아보는 사용자, 명령형, 표 중심. 사용 예가 필요하면 표 아래에 둔다)
```md
# {대상}
{이 페이지가 다루는 범위 1문장}
## {항목}   ← 표: 이름 / 설명 / 기본값. 사용 흐름은 가이드로 링크
```

**개념** (설명. 동작 원리와 트레이드오프. 개념 → 배경 → 원리 → 활용)
```md
# {주제}
{무슨 질문에 답하는 페이지인지}
## {개념}   ← 그림이나 표. 절차는 how-to로 링크
## 관련 문서
```

공통 요소:
- 건너뛰어도 되는 심화 내용은 `::: tip` / `::: details`로 묶어 처음 보는 독자가 흐름을 놓치지 않게 한다("Good to know" 역할).
- 끝 절은 `docs/AGENTS.md` "문서 유형과 흐름"의 이름을 따른다. 링크마다 무엇이 있는지 한 줄을 붙인다.

## 4. 헤딩 id와 앵커

- 다른 페이지가 링크할 만한 새 헤딩에는 EN/KO 양쪽에 같은 `{#english-id}`를 붙인다. KO 자동 슬러그는 한글(`#외부-접속`)이라 헤딩 문구만 고쳐도 링크가 끊긴다. VitePress 빌드는 `#앵커`를 검사하지 않으므로 `docsAnchors` 테스트가 대신 잡는다.
- 기존 헤딩 문구를 바꿀 때는 원래 슬러그를 `{#기존-id}`로 명시해 id를 유지한다.
- 배포된 코드나 README에 박힌 앵커(`docsAnchors`의 `LEGACY_URLS` 목록)는 옮기거나 바꾸지 않는다. 테스트가 원래 형태 그대로 검사한다.
- **한 번 렌더된 id는 없어지지 않는다.** `docs/.vitepress/frozen-ids.json`은 개편 직전(main `74bc7dc8`)에 렌더된 모든 id(EN + KO)이고, `docsMoves` 테스트가 페이지 이동을 따라가 지금도 그 id가 있는지 검사한다. 헤딩 문구를 바꾸면 `{#기존-id}`를 붙이거나, `<a id="기존-id"></a>`를 남기거나, 섹션이 다른 페이지로 갔다면 섹션이 원래 있던 페이지 맨 끝의 `<div class="moved-anchors" hidden>` 블록에 `<a id="기존-id" data-moved-to="/새/경로#id"></a>`를 한 줄 추가한다(블록이 없으면 다른 페이지의 것을 본떠 주석과 함께 만든다). 이미 옮겨진 적 있는 섹션이 또 옮겨 가면, 추가하기 전에 `docs/`에서 `data-moved-to`가 섹션이 방금 떠난 주소(`/그-페이지#그-id`, 경로와 id 둘 다)인 항목을 모두 찾아 새 위치로 바꾼다. id만으로 찾지 않는다. 다른 페이지에 같은 id가 있을 수 있다(`#default`). 항목은 실제 헤딩이 있는 페이지를 가리켜야 하고 다른 숨은 앵커를 가리키면 안 된다(`docsMoves`가 연쇄를 잡는다). 화면에는 보이지 않고, 그 id로 들어온 방문을 테마(`theme/MovedAnchors.vue`)가 새 위치로 보낸다. 리다이렉트는 `#조각`을 옮기지 못하기 때문이다. 이 파일은 다시 생성하지 않는다.

## 5. 등록

새 페이지는 세 곳에 등록한다.

1. **`docs/.vitepress/config.ts`의 `enSidebar`와 `koSidebar` 양쪽.** 섹션은 독자가 하는 일로 나뉜다. 현재 그룹은 `config.ts`에서 본다. Manual QA / AI Agent QA / Automation QA는 tapflow의 세 쓰임(VISION.md)이다. KO 사이드바는 EN과 같은 트리이고 링크에는 `/ko`만 붙는다(테스트가 검사한다).
2. **`docs/public/llms.txt`**: 사이드바와 같은 섹션, 같은 순서에 `- [제목](https://www.tapflow.dev/{경로}): {한 줄 설명}` 행을 추가한다. 페이지 집합, 섹션과 순서, URL 형식은 `agentReadableDocs` 테스트(`pnpm test:scripts`)가 검사한다. 설명 문구는 검사하지 않으므로 frontmatter `description`과 같게 맞춘다.
3. 파일 경로:

| 위치 | EN | KO |
|---|---|---|
| Get started (튜토리얼·소개) | `docs/get-started/{slug}.md` | `docs/ko/get-started/{slug}.md` |
| Manual QA (기능 페이지) | `docs/testing/{slug}.md` | `docs/ko/testing/{slug}.md` |
| AI Agent QA (AI 에이전트가 MCP로 기기를 쓰는 페이지) | `docs/ai-agents/{slug}.md` | `docs/ko/ai-agents/{slug}.md` |
| Automation QA (flow와 그 재생) | `docs/automation/{slug}.md` | `docs/ko/automation/{slug}.md` |
| Operate (운영자 how-to) | `docs/operate/{slug}.md` | `docs/ko/operate/{slug}.md` |
| 레퍼런스 | `docs/reference/{slug}.md` | `docs/ko/reference/{slug}.md` |
| 문제 해결 | `docs/troubleshooting/{slug}.md` | `docs/ko/troubleshooting/{slug}.md` |

URL 접두사가 곧 섹션이다. slug는 UI 위치가 아니라 대상 이름으로 짓는다. 섹션 개요는 `index.md`가 아니라 형제 파일로 둔다(`docs/testing.md` → `/testing`, `docs/troubleshooting.md` → `/troubleshooting`).

**페이지를 옮기거나 없앨 때**: 옛 URL을 `docs/.vitepress/moves.json`의 `pages`에 `"옛 경로": "새 경로"`로 추가하고 `node scripts/docs-redirects.mjs --write`로 `docs/vercel.json`을 다시 만든다. 항목 하나가 EN·KO·`.md` 네 개의 308 리다이렉트가 된다. 이미 옮긴 페이지를 또 옮기면 항목을 이어 붙이지 말고 기존 항목의 목적지를 고친다(연쇄 금지). 레포 안의 링크는 새 경로로 고친다. README처럼 이미 배포된 URL 중 `#fragment`가 있는 것은 `LEGACY_URLS`에 넣는다(fragment가 없는 URL은 `docsMoves`가 지킨다).

## 6. 미디어

- 정적인 상태(설정 패널, 토글 위치)는 스크린샷으로, 움직임이나 순서가 핵심인 것은 영상으로 보여 준다. 터미널 출력은 이미지 대신 텍스트로 쓴다.
- **위치(필수): 영상(mp4/webm/mov)은 `docs/public/media/`에 두고** 본문에서는 `/media/{파일}`로 가리킨다. `scripts/__tests__/docsMedia.test.mjs`가 강제한다. `docs/public/demo-thumbnail.png`(npm에 배포된 CLI README가 raw 주소로 씀)는 옮기지 않고, `og-image.jpg`를 옮기면 `moves.json`의 `files`에 리다이렉트를 넣는다.
- 권고(검사하지 않음): GIF보다 **짧은 무음 루프 영상 + poster 이미지**를 쓴다. 대략 5~15초, 한 클립에 동작 하나, 깜빡임 없이 만든다. 크기는 클립당 약 2MB 이하를 목표로 한다. 소개·설정 영상(`tapflow-demo.mp4`, `tapflow-setup.mp4`)처럼 성격상 긴 영상은 예외다. 현재 `docs/.vitepress/theme/VideoPlayer.vue`는 `src`/`poster`와 `controls`만 지원한다(muted/loop/autoplay 없음).
- **본문만 읽어도 이해되어야 한다.** 영상이 보여 주는 내용을 옆 문장이 말하고, 단계는 영상 없이도 따라갈 수 있어야 한다.
- 영상을 옮기면 옛 경로를 `docs/.vitepress/moves.json`의 `files`에 추가한다.

## 7. 개요와 작성

**사실 표에서 문장으로 바로 가지 않는다.** 사실 표는 재료이고 그 재료를 어디에 둘지는 개요가 정한다. 개요 없이 쓰면 사실 하나가 문장 하나가 되고 문단은 서로 다른 사실이 나란히 놓인 목록이 된다(AI 에이전트 QA 섹션의 첫 초안이 그랬다. 사실은 다 맞았는데 사용자는 "여러 명이 자기 할 말만 하는 글"이라고 읽었다).

**개요**: 페이지마다 다음을 적는다.
- 유형과 흐름(1절, `docs/AGENTS.md` "문서 유형과 흐름").
- 첫 문단 한두 문장: 이 페이지로 무엇을 할 수 있는가(`docs/AGENTS.md` "정보 구조").
- 절마다 독자의 질문 하나, 그리고 그 답을 이루는 문단의 순서. 문단마다 "이 문단은 무엇에 답하는가"를 한 줄로. 그 한 줄이 문단의 첫 문장이 된다(`docs/AGENTS.md` "문단 첫 문장은 그 문단의 주제를 말한다"). 개요는 쓰기 전에 쓰는 도구다. 페이지 옆에 따로 남기지 않는다. 쓴 뒤에는 첫 문장들이 개요 역할을 한다.
- 사실 표의 각 행이 어느 문단에 들어가는지. 어디에도 들어가지 않는 사실은 이 페이지의 것이 아닐 수 있다(다른 페이지로 링크).

섹션 재작성과 새 페이지는 개요를 사용자에게 먼저 보이고 확인받은 뒤 쓴다. 문장보다 순서를 고치는 비용이 훨씬 작다.

**작성**: `docs/AGENTS.md`의 "문서 작성 규칙", "문서 작성 원칙", "확인된 동작 및 주의사항" 전부를 따른다. 정보 구조, 문장 원칙, 검수 체크리스트는 쓰는 동안과 리뷰 전에 한 번씩 다시 읽는다. 용어집에 없는 표기를 새로 만들지 않는다. 문단을 쓰면 소리 내어 읽듯 처음부터 다시 읽는다(검수 체크리스트).

글을 자연스럽게 만드는 방법은 예시를 흉내 내는 것이 아니다. 문장마다 "이걸 지우면 처음 보는 독자가 잃는 게 있나"를 묻고, 없으면 지운다. 나머지는 8절의 독자 렌즈가 맡는다. 이 스킬에 "이렇게 고쳤다" 예시 모음을 두지 않는 이유도 같다. 모델은 예시의 겉모양을 따라 하고, 그러면 새 상투가 생긴다.

## 8. 적대적 리뷰 (작성 맥락 없는 눈)

쓴 사람은 자기가 왜 그 문장을 썼는지 알아서 그 문장이 필요한지 못 본다. 리뷰는 작성 대화를 보지 않은 서브에이전트(Agent 도구)가 한다. 두 렌즈를 병렬로 돌린다. 섹션 재작성과 새 페이지는 생략하지 않는다. 작은 갱신(문장 몇 개)은 사실 렌즈만 돌려도 된다.

**브리프는 손으로 쓰지 않는다.** 독자 렌즈와 KO 렌즈의 브리프는 스크립트가 만든다. 모든 렌즈가 같은 규칙(`docs/AGENTS.md`의 "문서 작성 원칙"부터 검수 체크리스트까지)을 받고, 독자 렌즈는 페이지가 링크하는 페이지의 제목·절 제목도 받는다. 렌즈별 지시는 `review-brief.md`에 있다. 사실 렌즈만 예외다. 소스와 대조해야 하므로 레포 안에서 서브에이전트로 돌린다.

```sh
T=.claude/skills/write-docs/scripts/translate.mjs
node "$T" review en-reader /tmp/rv-en.md ai-agents     # EN 독자 렌즈
node "$T" review ko-reader /tmp/rv-ko.md ai-agents     # KO 독자 렌즈: KO만, 번역 규칙 포함
node "$T" review ko-meaning /tmp/rv-m.md ai-agents     # EN↔KO 의미 대조
```

손으로 쓰던 때는 렌즈마다 받는 규칙이 달랐다. KO 독자 렌즈에는 용어집과 체크리스트가 없었고 의미 대조에는 규칙이 아예 없었다. 링크된 페이지를 보는 렌즈가 없어 관련 문서 설명이 대상 페이지와 어긋나도 아무도 몰랐다.

**공통 규칙 (프롬프트에 넣는다)**
- 리뷰어는 **고쳐 쓰지 않는다.** 지적마다 위치(파일:줄 또는 인용), 문제, 독자가 잃는 것(또는 "없음")만 낸다. 고친 문장을 받으면 리뷰어 문체가 섞인다. 고치는 것은 작성자다.
- 기준은 `docs/AGENTS.md`다. 독자·KO 렌즈는 브리프에 담긴 그 규칙만 읽는다. 사실 렌즈는 그 파일을 직접 읽게 한다.
- 지적 상한(렌즈당 10개 안팎)과 "확인했고 문제없음" 목록을 요구한다. 아무것도 못 찾았을 때도 무엇을 봤는지 보인다.
- 작성자의 의도나 설명을 프롬프트에 넣지 않는다. 바뀐 파일 목록과 렌즈만 준다.

**사실 렌즈**
- 페이지의 주장마다 소스와 대조한다(`file:line`). 작성자의 사실 표를 주지 않는다(그 표가 틀렸을 수 있다).
- 조건 없는 단정, 수치의 성격(기본값/상한), 다른 페이지에 남은 같은 사실, EN과 KO가 같은 말을 하는지.

**독자 렌즈**
- 처음 보는 사람으로 렌더된 페이지를 읽는다(`pnpm docs:build` 결과의 HTML이나 render-check 스크린샷, 또는 markdown).
- 구조를 먼저 본다(`docs/AGENTS.md` "문서 유형과 흐름", "정보 구조"). 첫 문단만 읽고 이 페이지로 무엇을 할 수 있는지 아는가, 절의 순서가 유형의 흐름을 따르는가, 문단마다 답하는 질문이 하나인가, 문단 첫 문장만 이어 읽으면 개요가 되는가, 다음 문장이 앞 문장에서 이어지는가, 구현 세부가 핵심보다 앞에 오지 않는가.
- 그다음 문장: 지우면 잃는 것, 정의 없이 나온 용어, 기준 없는 목록, 상태·평가를 되풀이하는 문장, 상투, 문서가 문서를 설명하는 문장, 곁가지 사실, 누가 하는 일인지(독자, AI 에이전트, 운영자, tapflow), 관계절이나 동격으로 끼운 정의(EN, "번역될 영어로 쓴다").
- `/ai-tells en detect`와 `/ai-tells ko detect`의 규칙 파일(`.claude/ai-tells/rules-*.md`)을 함께 본다.
- 리뷰 모델: Claude 서브에이전트와 Codex를 같은 프롬프트로 둘 다 돌린다. 첫 섹션(AI 에이전트 QA)에서 겹친 지적은 약 1/3이었다. Claude는 용어와 순서를, Codex는 결과가 늦게 나오는 곳과 평가성 주장을 더 잡았다. 둘 다 문단 흐름은 놓쳤다. 위의 구조 항목은 그래서 있다.

**처리**: 지적마다 고침 / 반려(이유)를 적는다. 반려 이유는 "범위 밖"이 아니라 사실이어야 한다("독자가 잃는 것 없음"이 아니라 "이 문장이 없으면 X를 모른다"). 반려하려면 "지적대로 고치면 독자가 무엇을 잃는가"를 쓴다. "다른 페이지도 이렇게 쓴다"는 반려 이유가 아니다. 그 페이지도 같은 문제를 가졌을 수 있다(AI 에이전트 QA에서 "경로" 지적을 이 이유로 반려했고 메인테이너가 같은 지적을 했다). **지적은 문장을 끼워 넣어 고치지 않는다.** "조건이 빠졌다", "관계를 말하라"는 지적마다 그 자리에 문장을 하나씩 더하면 문단이 여러 목소리의 목록이 된다. 지적이 닿는 문단을 개요에 비춰 다시 쓴다. 개요가 틀렸으면 개요부터 고친다. "정의 없이 나온 용어" 지적에는 먼저 이 페이지에서 독자가 그 용어로 할 일이 있는지 묻는다. 없으면 정의를 덧붙이지 않고 그 용어를 뺀다. AI 에이전트 QA 개요에 연결 구조를 설명하는 문단이 남았고, 지적이 올 때마다 그 문단에 "MCP는 ~의 약자입니다", 릴레이 정의가 붙었다. 독자는 개요에서 그 구조로 할 일이 없었다.

## 9. KO 번역

영어가 원본이다(`docs/AGENTS.md`). 번역 도구는 이 스킬 폴더에 있다.

```sh
T=.claude/skills/write-docs/scripts/translate.mjs
node "$T" brief /tmp/brief.md ai-agents ai-agents/mcp-server   # EN 페이지들 → 자립형 브리프
# 메인테이너: Codex로 옮긴다(레포 밖, 읽기 전용, 모델 명시). 기본 모델은 gpt-6.1-terra.
mkdir -p /tmp/tr && codex exec -m gpt-6.1-terra -s read-only --skip-git-repo-check --ephemeral -C /tmp/tr -o /tmp/out.md - < /tmp/brief.md
node "$T" apply /tmp/out.md   # KO 파일 쓰기 + 링크·앵커·숨은 블록·KO 슬러그·<strong> 복원
```

- Codex가 없으면 직접 옮긴다. 브리프의 규칙(번역투 금지, 그대로 둘 것)은 사람에게도 같다.
- 브리프 규칙은 `translate-brief.md`, 용어는 `docs/AGENTS.md` 용어집에서 읽는다. 용어를 브리프에 따로 적지 않는다.
- `apply`는 git HEAD의 KO 페이지에서 복원하므로 KO를 손으로 고치기 전에 돌린다. 구조가 달라 복원할 수 없으면 실패하고 이유를 말한다. 섹션이 통째로 사라지면 도구는 그 KO 헤딩의 옛 슬러그를 알 수 없다. 그 id가 `frozen-ids.json`에 있으면 `docsMoves`가, 문서 안 링크가 가리키면 `docsAnchors`가 잡지만, 둘 다 아니면 잡는 테스트가 없다. 섹션을 없앨 때는 git HEAD의 KO 헤딩 id를 직접 보고 `<a id>`로 남긴다(4절).
- 그다음 KO를 검수한다. **KO 독자 렌즈는 EN 없이 돌린다.** KO 리뷰어 둘(Claude 서브에이전트, Codex `gpt-6.2-astra`)에게 `review ko-reader` 브리프를 같이 주고 병렬로 돌린다. 서브에이전트에게는 브리프 파일만 읽게 한다. EN을 함께 주면 리뷰어가 "EN과 뜻이 같은가"로 읽는다. 그러면 EN 구조를 그대로 옮긴 문장(동격이 된 관형어 겹침, "사용하는 사람이")과 EN에서부터 엉뚱하게 시작한 문단이 충실한 번역으로 보여 통과한다. AI 에이전트 QA 섹션에서 EN과 함께 받은 리뷰어 둘이 지적을 각각 27건씩 냈지만, 사용자가 KO만 읽고 바로 짚은 네 곳은 둘 다 놓쳤다. 뜻이 EN과 같은지는 KO 사실 렌즈(작업 순서 9)가 본다. 지적은 작성자가 합친다. 여기에 `docs/AGENTS.md` 검수 체크리스트와 `/ai-tells ko detect`를 더한다. 고친 것을 **번역 / 브리프 / 원문** 문제로 나눠 적는다. 브리프 문제는 `translate-brief.md`를, 원문 문제는 EN을 고친다. 번역 자체의 문제(번역투, 의미 왜곡, 없는 내용 추가)가 두 섹션 연속 나오면 다른 모델(Sol, Astra)과 같은 브리프로 비교한다.
- 작은 수정(문장 몇 개)은 KO를 직접 고친다. 문단 단위로 다시 쓸 때만 다시 번역한다.

## 10. 렌더링 확인

빌드가 통과해도 다이어그램 라벨이 잘리거나 레이아웃이 어긋날 수 있다. 바꾼 페이지를 EN/KO 모두 찍어서 본다.

```sh
pnpm docs:build
node .claude/skills/write-docs/scripts/render-check.mjs /tmp/shots get-started/introduction ko/get-started/introduction
```

- 스크립트가 미리보기 서버를 매번 새로 띄운다. 이전 빌드에서 띄운 서버는 예전 파일 목록을 들고 있어서 다이어그램이 그려지지 않는다.
- 옮겨진 `#조각`을 넣으면 테마가 넘겨 준 최종 위치를 출력한다.
- 스크린샷에서 볼 것: 다이어그램 라벨, 표, aside와 배너 위치, 다크 모드에서의 대비.

## 작업 순서

모든 모드 공통이다. 사용자 피드백 반영은 등록(7)을 빼고 모두 한다. 개요는 지적받은 문단의 것만 다시 세우고 사실 표와 리뷰의 범위는 지적받은 문장과 같은 원인이 닿는 곳으로 좁혀도 된다.

1. 사전 준비 파일 읽기, 모드와 페이지 유형 정하기
2. 사실 표(2절). 표가 없으면 다음으로 가지 않는다
3. 개요(7절). 섹션 재작성과 새 페이지는 사용자에게 보이고 확인받는다. 개요가 없으면 다음으로 가지 않는다
4. EN 작성/수정(7절, `docs/AGENTS.md`). 개요의 순서대로, 문단 단위로
5. 쓴 EN을 사실 표와 다시 대조(2절 "작성 후"). 샘플 출력은 글자 단위로
6. 같은 사실 grep, EN/KO와 `llms.txt`의 다른 출현 수정
7. 새 페이지라면 사이드바 EN/KO와 `llms.txt` 등록(5절)
8. 적대적 리뷰(8절) → 반영(문단 단위로)
9. KO 번역과 KO 검수(9절). 섹션 재작성과 새 페이지는 KO까지 쓴 뒤 사실 렌즈를 한 번 더 돌린다(EN과 KO가 같은 말을 하는지, 8절). 이 KO 사실 렌즈는 `review ko-meaning` 브리프로 EN과 KO를 나란히 받고 두 가지를 대조한다. (1) KO 문장마다 근거가 되는 EN 구절이 있는가(번역기가 덧붙인 문장, "일부"·"확실히" 같은 말). (2) EN의 조동사와 한정어(must, should, can, may, only, by default, up to)가 KO에서 같은 강도로 남았는가(should→"반드시", only 누락, override→"무시"). 자연스러움은 KO 독자 렌즈가, 뜻은 이 렌즈가 맡는다
10. `pnpm docs:build`, `pnpm test:scripts`, 렌더링 확인(10절). `docs/reference/cli.md`를 고쳤다면 `pnpm --filter tapflow test`도(CLI 플래그와 문서의 일치 `cliDocsParity`는 cli 패키지 테스트다). `#앵커`, EN/KO 헤딩 구조, 굵은 글씨 뒤 조사, 컨테이너 이름은 `test:scripts`가 검사한다(`docsAnchors`, `docsLocaleParity`, `docsKoBold`, `docsAside`)
11. `/ai-tells en detect`, `/ai-tells ko detect`. detect는 게이트일 뿐 자동으로 고치지 않는다. `rewrite`를 자동 호출하지 않는다(`/ai-tells` §0). P0/P1(EN)과 S1(KO)은 보고에 적고 사람이 판단한다
12. 리뷰 전후 diff를 본다. 리뷰를 반영하면서 늘어난 문장마다 그 문단이 답하는 질문에 필요한지 묻는다. 지적에 답하려고 덧붙인 정의, 예외, 실패 처리는 대개 하위 페이지 몫이다. 필요 없으면 빼고, 지적은 반려(이유)로 적는다
13. 사용자에게 보고(아래). 사람에게 보이기 전에 위 단계로 걸렀어야 한다

## 완료 보고

```
## 모드 / 유형
- {새 페이지 | 갱신 | 섹션 재작성 | 피드백 반영} / {학습 | 작업 | 문제 해결 | 참조 | 설명 | 설명 + 작업}

## 개요
- 페이지마다: 첫 문단(무엇을 할 수 있는가), 절별 질문과 문단 순서

## 변경 파일
- docs/...
- docs/ko/...

## 사실 표
| 사실 | 성격 | 조건·예외 | file:line |
- 미확인: {소스에서 못 찾아 쓰지 않은 것 | 없음}

## 같은 사실의 다른 출현
- grep "{패턴}" docs/ → {고친 파일 | 없음}

## 적대적 리뷰
- 사실 렌즈: N건 — {지적 → 고침 | 반려(이유)}
- 독자 렌즈: N건 — {지적 → 고침 | 반려(이유)}

## KO 검수
- 번역 / 브리프 / 원문 문제: {각각 고친 것}

## 등록 (새 페이지)
- config.ts {EN 섹션} > "{EN 레이블}" / {KO 섹션} > "{KO 레이블}", llms.txt {섹션}

## 빌드·테스트·렌더링
- pnpm docs:build / pnpm test:scripts / render-check {페이지}

## AI tells detect
- EN: P0/P1 N건, KO: S1 N건 — {인용 또는 "없음"}
```
