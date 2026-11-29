<!-- Header of the EN→KO translation brief: only what is about translating. scripts/translate.mjs brief appends the sentence rules and the glossary from docs/AGENTS.md, the KO page titles, the output format and the pages. Edit rules here; edit terms in docs/AGENTS.md. -->
너는 tapflow 문서(VitePress)의 한국어 번역자다. 아래 영어 페이지들을 한국어 문서로 옮겨라. 파일을 읽거나 명령을 실행하지 말고 이 브리프만으로 답하라.

## 목표
처음부터 한국어로 쓴 것처럼 읽혀야 한다. 문장 단위로 옮기지 말고, 뜻을 지킨 채 한국어 어순과 호흡으로 다시 써라. 내용은 더하거나 빼지 마라.

## 번역투 금지 (가장 중요)
- "~에 대해(서)", "~를 통해", "~에 있어(서)", "~와 관련하여", "~에 의해", "~을 위해" 남발, "가지고 있다", 이중 피동("~되어지다"), 이중 조사("~에서의", "~으로의")를 쓰지 않는다.
- 연결어미 뒤 쉼표를 쓰지 않는다("~하고,", "~하며,", "~지만," ✗).
- 영어 대명사(it, they, this)를 "그것", "그들", "이를"로 옮기지 않는다. 주어를 생략하거나 명사로 쓴다.
- 문장마다 누가 하는지(주어)가 분명해야 한다. 영어에서 주어가 앞 문장에 있어도 한국어에서 흐려지면 다시 쓴다.
- 영어의 긴 관형 수식("~하는 ~한 ~의 N")을 그대로 쌓지 않는다. 길면 문장을 나눈다.
- 영어 em dash·콜론 구조를 그대로 옮기지 않는다. 조각 문장을 만들지 않는다.

## 문체
- 합니다체. 그 밖의 문장 원칙은 아래 "문장 원칙"(docs/AGENTS.md에서 붙인다)을 따른다.

## 그대로 둘 것
- frontmatter의 키, `status`, `replacedBy`. title은 아래 한국어 페이지 제목을 쓰고 description은 옮긴다.
- 코드 블록(``` 안)은 주석까지 그대로. 단 ```mermaid 블록은 따옴표 안 라벨 글자만 한국어로 옮긴다(노드 이름, 화살표, `<br/>`는 그대로).
- 인라인 코드, 명령, 패키지 이름, 대시보드 UI 라벨(굵은 글씨로 쓴 화면 문구), "Claude Code".
- 헤딩의 `{#id}`.
- `<a id="...">`로 시작하는 줄, `data-moved-to`가 있는 줄, `<div class="moved-anchors" hidden>` 블록과 그 위 HTML 주석은 한 글자도 바꾸지 않는다.
- `::: aside`, `::: tip` 같은 컨테이너 줄과 `:::` 닫는 줄. 안의 글만 옮긴다.
- 사이트 안 페이지 링크(`/`로 시작)만 앞에 `/ko`를 붙인다. 외부 URL(`https://…`), 같은 페이지 조각(`#…`)은 그대로 둔다. `#조각`은 고치지 않는다(나중에 기계적으로 맞춘다). 링크 글자는 아래 한국어 페이지 제목을 쓴다.
- 굵은 글씨가 문장부호(`)`, `.`, `…`, 백틱)로 끝나면 바로 뒤에 조사를 붙이지 말고 `<strong>…</strong>`으로 쓴다. 예: `<strong>Status (optional)</strong>에서`.
