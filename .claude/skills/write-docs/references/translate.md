<!-- Loaded by /write-docs when the step needs it. Rules for what to write are in docs/AGENTS.md. -->
## 9. KO 번역

영어가 원본이다(`docs/AGENTS.md`). 번역 도구는 이 스킬 폴더에 있다.

```sh
T=.claude/skills/write-docs/scripts/translate.mjs
node "$T" brief /tmp/brief.md ai-agents/mcp-server   # 인자는 모두 페이지다. `ai-agents`를 더하면 섹션 개요 페이지까지 번역해 덮어쓴다
# 메인테이너: Codex로 옮긴다(레포 밖, 읽기 전용, 모델 명시). 기본 모델은 gpt-6.1-terra.
mkdir -p /tmp/tr && codex exec -m gpt-6.1-terra -s read-only --skip-git-repo-check --ephemeral -C /tmp/tr -o /tmp/out.md - < /tmp/brief.md
node "$T" apply /tmp/out.md   # KO 파일 쓰기 + 링크·앵커·숨은 블록·KO 슬러그·<strong> 복원
```

- Codex가 없으면 직접 옮긴다. 브리프의 규칙(번역투 금지, 그대로 둘 것)은 사람에게도 같다.
- 브리프 규칙은 `translate-brief.md`, 용어는 `docs/AGENTS.md` 용어집에서 읽는다. 용어를 브리프에 따로 적지 않는다.
- `apply`는 git HEAD의 KO 페이지에서 복원하므로 KO를 손으로 고치기 전에 돌린다. 구조가 달라 복원할 수 없으면 실패하고 이유를 말한다. 섹션이 통째로 사라지면 도구는 그 KO 헤딩의 옛 슬러그를 알 수 없다. 그 id가 `frozen-ids.json`에 있으면 `docsMoves`가, 문서 안 링크가 가리키면 `docsAnchors`가 잡지만, 둘 다 아니면 잡는 테스트가 없다. 섹션을 없앨 때는 git HEAD의 KO 헤딩 id를 직접 보고 `<a id>`로 남긴다(`references/pages.md`의 "헤딩 id와 앵커").
- 그다음 KO를 검수한다. **KO 독자 렌즈는 EN 없이 돌린다.** KO 리뷰어 둘(Claude 서브에이전트, Codex `gpt-6.2-astra`)에게 `review ko-reader` 브리프를 같이 주고 병렬로 돌린다. 서브에이전트에게는 브리프 파일만 읽게 한다. EN을 함께 주면 리뷰어가 "EN과 뜻이 같은가"로 읽는다. 그러면 EN 구조를 그대로 옮긴 문장(동격이 된 관형어 겹침, "사용하는 사람이")과 EN에서부터 엉뚱하게 시작한 문단이 충실한 번역으로 보여 통과한다. AI 에이전트 QA 섹션에서 EN과 함께 받은 리뷰어 둘이 지적을 각각 27건씩 냈지만, 사용자가 KO만 읽고 바로 짚은 네 곳은 둘 다 놓쳤다. 뜻이 EN과 같은지는 의미 대조(`ko-meaning`)가 본다. 의미 대조는 KO 독자 렌즈의 지적을 모두 반영한 뒤 마지막에 돌린다(작업 순서 8). 독자 렌즈를 반영한 편집이 "~하려고"를 "~를 보장한다"로 바꾸는 일이 실제로 있었다. 지적은 작성자가 합친다. 여기에 `docs/AGENTS.md` 검수 체크리스트와 `/ai-tells ko detect`를 더한다. 고친 것을 **번역 / 브리프 / 원문** 문제로 나눠 적는다. 브리프 문제는 `translate-brief.md`를, 원문 문제는 EN을 고친다. 번역 자체의 문제(번역투, 의미 왜곡, 없는 내용 추가)가 두 섹션 연속 나오면 다른 모델(Sol, Astra)과 같은 브리프로 비교한다.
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
