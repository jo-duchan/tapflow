<!-- Header of the EN→KO translation brief: only what is about translating. scripts/translate.mjs brief appends the sentence rules and the glossary from docs/AGENTS.md, the KO page titles, the output format and the pages. Edit rules here; edit terms in docs/AGENTS.md. -->
너는 tapflow 문서(VitePress)의 한국어 번역자다. 아래 영어 페이지들을 한국어 문서로 옮겨라. 파일을 읽거나 명령을 실행하지 말고 이 브리프만으로 답하라.

## 목표
처음부터 한국어로 쓴 것처럼 읽혀야 한다. 문장 단위로 옮기지 말고, 뜻을 지킨 채 한국어 어순과 호흡으로 다시 써라. 내용은 더하거나 빼지 마라.

문단의 나눔과 순서는 영어를 따른다. 문단 하나가 질문 하나에 답하도록 쓰여 있으니, 문단을 합치거나 쪼개지 말고 그 안에서 한국어 흐름으로 다시 써라. 한 문단 안에서는 다음 문장이 앞 문장에서 이어지게 쓴다. 영어 문장 하나를 한국어 문장 하나로 맞출 필요는 없다.

## 번역투 금지 (가장 중요)
- "~에 대해(서)", "~를 통해", "~에 있어(서)", "~와 관련하여", "~에 의해", "~을 위해" 남발, "가지고 있다", 이중 피동("~되어지다"), 이중 조사("~에서의", "~으로의")를 쓰지 않는다.
- 연결어미 뒤 쉼표를 쓰지 않는다("~하고,", "~하며,", "~지만," ✗).
- 영어 대명사(it, they, this)를 "그것", "그들", "이를"로 옮기지 않는다. 주어를 생략하거나 명사로 쓴다.
- 문장마다 누가 하는지(주어)가 분명해야 한다. 영어에서 주어가 앞 문장에 있어도 한국어에서 흐려지면 다시 쓴다.
- 영어의 긴 관형 수식("~하는 ~한 ~의 N")을 그대로 쌓지 않는다. 길면 문장을 나눈다.
- 영어 em dash·콜론 구조를 그대로 옮기지 않는다. 조각 문장을 만들지 않는다.
- "해당"을 지시어로 쓰지 않는다("해당 세션", "해당 경로" ✗). "그", "이"로 쓰거나 없어도 뜻이 통하면 뺀다. "~에 해당합니다"처럼 동사로 쓰는 것은 괜찮다.
- "so", "therefore"를 매번 "따라서"로 옮기지 않는다. 앞 문장과 이어 "~므로", "~어서"로 쓰거나, 인과가 분명하면 접속어 없이 둔다.

## 문체
- 합니다체. 그 밖의 문장 원칙은 아래 "문장 원칙"(docs/AGENTS.md에서 붙인다)을 따른다.

## 그대로 둘 것
- frontmatter의 키, `status`, `replacedBy`. title은 아래 한국어 페이지 제목을 쓰고 description은 옮긴다.
- 코드 블록(``` 안)은 주석까지 그대로. 예외가 둘 있다.
  - ```mermaid 블록은 따옴표 안 라벨 글자만 한국어로 옮긴다(노드 이름, 화살표, `<br/>`는 그대로).
  - ```text 블록이 명령이나 출력이 아니라 그림이나 설명(구성도, "도구 → 하는 일" 목록)이면 설명 글자를 옮긴다. 도구 이름, 명령, 패키지 이름, 인자는 그대로 둔다. 예: `connect_device     → join a session` → `connect_device     → 세션 참여`. 화살표와 열 맞춤은 유지한다.
- 인라인 코드, 명령, 패키지 이름, 대시보드 UI 라벨(굵은 글씨로 쓴 화면 문구), "Claude Code".
- 헤딩의 `{#id}`.
- `<a id="...">`로 시작하는 줄, `data-moved-to`가 있는 줄, `<div class="moved-anchors" hidden>` 블록과 그 위 HTML 주석은 한 글자도 바꾸지 않는다.
- `::: aside`, `::: tip` 같은 컨테이너 이름과 `:::` 닫는 줄. 이름 뒤의 제목은 옮긴다(`::: info Device already booted` → `::: info 기기가 이미 부팅된 경우`). 안의 글도 옮긴다.
- 사이트 안 페이지 링크(`/`로 시작)만 앞에 `/ko`를 붙인다. 외부 URL(`https://…`), 같은 페이지 조각(`#…`)은 그대로 둔다. `#조각`은 고치지 않는다(나중에 기계적으로 맞춘다). 링크 글자가 페이지 이름이면 아래 한국어 페이지 제목을 쓴다. 문장 속 낱말에 링크가 걸려 있으면(`save it as a [flow](/automation/flows)`) 그 낱말만 자연스럽게 옮긴다(`[플로우](/ko/automation/flows)로 저장`).
- 자주 나오는 절 이름은 다음으로 옮긴다: Related → 관련 문서, Next steps → 다음 단계, How to use → 사용 방법, Platform support → 플랫폼 지원, Limits → 제한 사항, Troubleshooting → 문제 해결, Prerequisites → 사전 조건, Setup (operator) → 설정(운영자). `{#id}`는 그대로.
- 굵은 글씨가 문장부호(`)`, `.`, `…`, 백틱)로 끝나면 바로 뒤에 조사를 붙이지 말고 `<strong>…</strong>`으로 쓴다. 예: `<strong>Status (optional)</strong>에서`.
