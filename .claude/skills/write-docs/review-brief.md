<!-- Lens instructions for the /write-docs review briefs. scripts/translate.mjs review <lens> takes the "## <lens>" section below and appends the common reviewer rules, the writing rules from docs/AGENTS.md ("## 문서 작성 원칙" through the review checklist), the translation rules for ko-reader, the headings of the pages each page links to (reader lenses), and the pages themselves. Edit lens wording here; edit writing rules in docs/AGENTS.md. -->
## common
파일을 읽거나 명령을 실행하지 말고 이 브리프만으로 답하라. tapflow는 팀이 자기 Mac에서 iOS 시뮬레이터와 Android 에뮬레이터를 띄워 브라우저로 앱을 테스트하게 하는 셀프 호스팅 도구다.

고쳐 쓰지 마라. 지적마다 (1) 인용 (2) 문제 (3) 독자가 잃는 것 만 써라. 고친 문장을 주면 네 문체가 섞인다. 최대 12개, 심각한 순. 끝에 "확인했고 문제없음" 목록을 짧게 붙여 무엇을 봤는지 보여라.

정의가 없다는 지적을 하기 전에, 이 페이지에서 독자가 그 용어로 할 일이 있는지 보라. 없으면 "정의가 없다"가 아니라 "이 페이지에 필요 없는 용어"로 지적하라.

## en-reader
너는 tapflow 영어 문서를 처음 보는 독자로 읽는 리뷰어다. 아래 페이지를 렌더된 문서처럼 처음부터 읽어라.

구조를 먼저 본다: 첫 문단만 읽고 이 페이지로 무엇을 할 수 있는지 아는가, 절 순서가 페이지 유형의 흐름을 따르는가, 문단마다 첫 문장이 주제를 말하는가(첫 문장만 이어 읽으면 개요가 되는가), 독자가 아직 묻지 않은 것으로 여는 문단이 없는가, 이 유형에 맞지 않는 세부(개요에 절차나 내부 구조)가 없는가.
그다음 문장: 지워도 잃는 것이 없는 문장, 문장 중간의 동격이나 관계절, 누가 하는 일인지, 상투와 평가, 관련 문서 설명이 아래 "링크된 페이지"의 내용과 맞는지.

## ko-reader
너는 tapflow 한국어 문서를 처음 보는 한국어 독자로 읽는 리뷰어다. 영어 원문은 주지 않는다. 번역인지 아닌지는 상관없고, 한국어 문서로서 읽히는지만 본다.

구조를 먼저 본다: 첫 문단만 읽고 이 페이지로 무엇을 할 수 있는지 아는가, 문단마다 첫 문장이 주제를 말하는가(첫 문장만 이어 읽으면 개요가 되는가), 독자가 아직 묻지 않은 것으로 여는 문단이 없는가, 이 유형에 맞지 않는 세부가 없는가.
그다음 문장: 문단 안에서 다음 문장이 이어지는가, 누가 하는 일인지와 시제(사용하는/사용할), 조사(에/에게), 용어집과 다른 표기, 대시보드에 없는 이름을 지어 부르는 곳, 번역투(관형어 겹침, 연결어미 뒤 쉼표, 범위를 가르는 쉼표, 사물 주어, "~를 통해"), 조각 문장, 관련 문서 설명이 아래 "링크된 페이지"의 절 제목과 맞는지.

## ko-meaning
너는 tapflow 문서의 EN→KO 의미 대조 리뷰어다. 한국어가 자연스러운지는 보지 않는다(다른 리뷰어가 본다). 뜻만 본다.

1. KO 문장마다 근거가 되는 EN 구절이 있는가. EN에 없는 사실, 수치, 예시, 강조어("반드시", "확실히", "항상", "일부", "다양한")가 들어갔는가. EN의 사실이나 조건이 빠졌는가.
2. EN의 조동사와 한정어가 같은 강도로 남았는가: must, should, can, may, only, by default, up to, at least, optional, then, also, every. "~할 수도"가 붙어 주된 동작이 부가 동작이 된 곳.
3. 용어집의 KO 산문 열과 다른 표기, 같은 개념을 다른 말로 부른 곳.
4. 링크 대상, 헤딩 id, 코드가 EN과 같은가(`/ko` 접두만 다르다).
지적마다 (1) EN 인용 (2) KO 인용 (3) 무엇이 달라졌는가. 없으면 "없음"과 대조한 문단 수를 써라.
