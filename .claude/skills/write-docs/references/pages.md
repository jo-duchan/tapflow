<!-- Loaded by /write-docs when the step needs it. Rules for what to write are in docs/AGENTS.md. -->
# 페이지 템플릿, 앵커, 등록, 미디어

## 페이지 템플릿

새 페이지는 frontmatter `title`·`description`이 필수다. 아래 템플릿은 본문만 보여 주므로, 어느 유형이든 이 머리말을 맨 위에 붙인다.

```md
---
title: {제목}
description: {한 문장. llms.txt 설명과 맞춘다}
---
```

**실험적이거나 지원 중단 예정인 페이지는 frontmatter에 `status`를 단다.** `status: experimental`, 또는 `status: deprecated`와 대체 페이지 `replacedBy: /경로`(`/ko` 없이, KO 페이지도 같은 값)다. 값이 없으면 정식이다. 페이지 맨 위 배너와 사이드바 배지, `llms-full.txt`의 `Status:` 줄은 이 값에서 만들어지므로 **경고 박스를 본문에 손으로 쓰지 않는다.** `llms.txt` 행 끝에는 `(experimental)` 또는 `(deprecated → https://www.tapflow.dev{replacedBy})`를 직접 붙이고, `pageStatus` 테스트가 frontmatter와 맞는지 검사한다. 정식 페이지 안의 실험적 절 하나는 H2 아래에 `<Badge type="warning" text="Experimental" />`(KO `text="실험적"`)를 단다. 상태가 약속하는 것은 `docs/AGENTS.md`의 "배지와 페이지 상태"에 있다(사용자 문서에는 설명 절을 두지 않는다). `pnpm docs:dev` 중 `status`를 바꾸면 사이드바는 dev 서버를 다시 띄워야 반영된다(config는 시작할 때 한 번 읽는다).

템플릿은 `docs/AGENTS.md` "1. 정보 설계"의 유형별 출발점이다(괄호 안이 그 유형). 흐름의 단계가 곧 절은 아니다. 학습의 "결과 확인"과 작업의 "확인"은 단계마다 적는 기대 결과로 들어간다. 순서는 유지하되 해당 없는 섹션은 생략한다. 문제 해결 유형은 `docs/troubleshooting/`의 기존 페이지를 본뜬다(증상 헤딩 아래 원인, 해결, 확인).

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
- 끝 절은 `docs/AGENTS.md` "1. 정보 설계"의 이름을 따른다. 링크마다 무엇이 있는지 한 줄을 붙인다.

## 헤딩 id와 앵커

- 다른 페이지가 링크할 만한 새 헤딩에는 EN/KO 양쪽에 같은 `{#english-id}`를 붙인다. KO 자동 슬러그는 한글(`#외부-접속`)이라 헤딩 문구만 고쳐도 링크가 끊긴다. VitePress 빌드는 `#앵커`를 검사하지 않으므로 `docsAnchors` 테스트가 대신 잡는다.
- 기존 헤딩 문구를 바꿀 때는 원래 슬러그를 `{#기존-id}`로 명시해 id를 유지한다.
- 배포된 코드나 README에 박힌 앵커(`docsAnchors`의 `LEGACY_URLS` 목록)는 옮기거나 바꾸지 않는다. 테스트가 원래 형태 그대로 검사한다.
- **한 번 렌더된 id는 없어지지 않는다.** `docs/.vitepress/frozen-ids.json`은 개편 직전(main `74bc7dc8`)에 렌더된 모든 id(EN + KO)이고, `docsMoves` 테스트가 페이지 이동을 따라가 지금도 그 id가 있는지 검사한다. 헤딩 문구를 바꾸면 `{#기존-id}`를 붙이거나, `<a id="기존-id"></a>`를 남기거나, 섹션이 다른 페이지로 갔다면 섹션이 원래 있던 페이지 맨 끝의 `<div class="moved-anchors" hidden>` 블록에 `<a id="기존-id" data-moved-to="/새/경로#id"></a>`를 한 줄 추가한다(블록이 없으면 다른 페이지의 것을 본떠 주석과 함께 만든다). 이미 옮겨진 적 있는 섹션이 또 옮겨 가면, 추가하기 전에 `docs/`에서 `data-moved-to`가 섹션이 방금 떠난 주소(`/그-페이지#그-id`, 경로와 id 둘 다)인 항목을 모두 찾아 새 위치로 바꾼다. id만으로 찾지 않는다. 다른 페이지에 같은 id가 있을 수 있다(`#default`). 항목은 실제 헤딩이 있는 페이지를 가리켜야 하고 다른 숨은 앵커를 가리키면 안 된다(`docsMoves`가 연쇄를 잡는다). 화면에는 보이지 않고, 그 id로 들어온 방문을 테마(`theme/MovedAnchors.vue`)가 새 위치로 보낸다. 리다이렉트는 `#조각`을 옮기지 못하기 때문이다. 이 파일은 다시 생성하지 않는다.

## 등록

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

## 미디어

- 정적인 상태(설정 패널, 토글 위치)는 스크린샷으로, 움직임이나 순서가 핵심인 것은 영상으로 보여 준다. 터미널 출력은 이미지 대신 텍스트로 쓴다.
- **위치(필수): 영상(mp4/webm/mov)은 `docs/public/media/`에 두고** 본문에서는 `/media/{파일}`로 가리킨다. `scripts/__tests__/docsMedia.test.mjs`가 강제한다. `docs/public/demo-thumbnail.png`(npm에 배포된 CLI README가 raw 주소로 씀)는 옮기지 않고, `og-image.jpg`를 옮기면 `moves.json`의 `files`에 리다이렉트를 넣는다.
- 권고(검사하지 않음): GIF보다 **짧은 무음 루프 영상 + poster 이미지**를 쓴다. 대략 5~15초, 한 클립에 동작 하나, 깜빡임 없이 만든다. 크기는 클립당 약 2MB 이하를 목표로 한다. 소개·설정 영상(`tapflow-demo.mp4`, `tapflow-setup.mp4`)처럼 성격상 긴 영상은 예외다. 현재 `docs/.vitepress/theme/VideoPlayer.vue`는 `src`/`poster`와 `controls`만 지원한다(muted/loop/autoplay 없음).
- **본문만 읽어도 이해되어야 한다.** 영상이 보여 주는 내용을 옆 문장이 말하고, 단계는 영상 없이도 따라갈 수 있어야 한다.
- 영상을 옮기면 옛 경로를 `docs/.vitepress/moves.json`의 `files`에 추가한다.
