<!-- Judgment cases for /write-docs. The writer reads them before writing, and scripts/translate.mjs adds them to every reviewer brief (the KO section also to the translation brief). Each case says why the fix is right and when it is not, so that a model learns the judgment rather than copying the surface. Add a case when a review finds a new kind of problem; change docs/AGENTS.md only when no principle there covers it. -->
# 사례

원칙을 실제 문장에 어떻게 적용했는지 모은 것이다. 같은 단어를 찾지 말고 같은 판단을 찾는다. "예외"에 적힌 상황에서는 같은 고침이 틀린다.

## 정보 설계

### 결과를 해석하고 같은 개념을 되풀이한 도입
- 맥락: AI Agent Flow Capture 도입부. 독자는 개발자이고, 저장한 플로우를 믿어도 되는지 알고 싶다.
- 원문: "Before it returns the flow, tapflow resets the device the way `tapflow flow run` does and replays the flow without an AI model. Only a flow whose replay passes is returned. A pass shows that every step could be done and that the elements the AI agent chose to check appeared."
- 문제: 핵심(반환 전에 검증한다)이 조건절 뒤에 묻혔다. 무엇을 확인하는지 말하는 대신 통과가 무슨 뜻인지 해석한다. 반환, 통과, 수행할 수 있었다를 다섯 번 되풀이한다.
- 개선: 목적 → 검증 절차 → 검증 범위와 경계로 문단을 나누고 "tapflow verifies each flow before it returns it."로 연다. 범위 문단에서는 무엇을 확인하는지 직접 쓰고, 확인하지 않는 것(좌표 기반 단계가 어디에 닿았는지)을 따로 쓴다.
- 이유: 독자의 질문은 "무엇을 믿을 수 있나"이고 그 답은 확인 대상과 경계다.
- 예외: 레퍼런스 표의 한 칸이라면 해석 없이 조건만 나열하는 편이 낫다.
- 지켜야 할 의미: 통과한 플로우만 반환한다. 좌표 기반 단계는 확인 없이 보낸다. 기대 요소가 없으면 화면 변화를 확인하지 않는다.

### 동작으로 연 기능 소개
- 맥락: AI Agent Flow Capture 첫 문장. 독자는 이 기능을 쓸지 정하려는 개발자다.
- 원문: "When an AI agent tests your app on a device, AI Agent Flow Capture saves the test the AI agent ran as a flow."
- 문제: 기능이 하는 일(저장한다)을 조건절 뒤에 두어, AI 에이전트가 테스트하면 늘 저장되는 것처럼 읽힌다. 독자가 이 기능으로 얻는 것(다시 쓸 수 있는 테스트)은 말하지 않는다.
- 개선: 독자가 할 수 있는 일과 그 가치로 연다. 예: "AI Agent Flow Capture lets you save a test an AI agent ran as a reusable flow." 저장이 언제 일어나는지는 그 조건을 다루는 문단에서 쓴다.
- 이유: 첫 문단은 "이걸로 무엇을 할 수 있나"에 답한다(정보 설계 원칙). 동작 순서로 시작하면 독자는 그 동작이 자기에게 무슨 뜻인지 스스로 풀어야 한다.
- 예외: 레퍼런스와 동작 원리 페이지는 동작 자체가 답이다. "lets you"를 모든 첫 문장의 틀로 쓰지 않는다. 같은 문형이 페이지마다 반복되면 그것도 상투다.
- 지켜야 할 의미: 저장은 기록(`capture: true`)을 켠 테스트에만 일어난다. "reusable"이 재생 검증을 통과했다는 보장을 덧붙이지 않게 한다.

### 선택 페이지를 구조 설명과 근거 없는 다수로 열기
- 맥락: 운영 섹션의 Deployment options 첫 문단. 독자는 릴레이와 에이전트를 어디에 둘지 고르려는 운영자다.
- 원문: "tapflow runs in two parts. The relay serves the dashboard and carries every stream and input between browsers and devices. The agent runs the simulators and emulators, usually on a Mac. Choose where each part runs from the setups below. Most teams start with one Mac running both."
- 문제: 첫 세 문장은 구성을 고르는 데 아무 영향이 없는 구조 설명이다. 선택을 실제로 묶는 조건(릴레이는 기기를 실행하는 Mac과 같은 LAN, 클라우드 불가)은 표 뒤로 밀렸다. "Most teams"는 사실 표에서 확인하지 않은 다수 주장이고, 독자를 한 구성으로 몬다.
- 개선: 고를 것과 가장 간단한 구성으로 열고, 둘째 문단에 선택을 묶는 경계와 그 이유를 둔다. 예: "Choose where the relay runs and which Macs run the devices. The simplest setup is one Mac that runs both, started with one command." 다음 문단에 같은 LAN 조건과 클라우드 미지원.
- 이유: 선택 페이지의 첫 문단은 "무엇을 고르나 + 무엇이 그 선택을 묶나"에 답한다. 기준 페이지(exploratory-runs)도 할 수 있는 일 → 한계 → 신뢰 경계 순으로 연다. "대부분"은 소스로 말할 수 없으므로 "가장 간단한"처럼 확인할 수 있는 성질로 바꾼다. 리뷰어가 "용어 정의가 없다"고 해도 정의 문장을 첫 문단에 되돌려 넣지 않는다(이 사례의 재작성 중 한 번 그렇게 했다). 처음 나올 때 이름("the tapflow agent")만 밝힌다.
- 예외: 개념 페이지(스트림 품질처럼 동작 원리가 답인 페이지)는 구조 설명으로 열어도 된다.
- 지켜야 할 의미: 같은 LAN은 지원 범위이고 코드가 막지는 않는다. 이유는 메커니즘("에이전트가 모든 프레임을 상시 보낸다")이 아니라 독자가 겪을 결과("그렇지 않으면 조작과 화면이 느려질 수 있다")로 쓴다. 이 사례의 2차 작성에서 메커니즘 문장을 넣었다가 사용자가 다시 지적했다. "화면이 인터넷으로 나간다"도 쓰지 않는다. 지원하는 rathole과 모순된다.

### 독자의 행동을 바꾸지 않는 내부 동작
- 맥락: MCP 서버의 지켜보기 절. 독자는 링크를 받아 화면을 보려는 사람이다.
- 원문: "이 링크는 `connect_device`가 반환하는 `watchUrl`이며 도구 설명에는 링크를 전달하도록 적혀 있습니다."
- 개선: "AI 에이전트는 테스트를 시작할 때 지켜보기 링크를 알려 주도록 안내받습니다. 링크를 받지 못했다면 `watchUrl`을 요청하세요."
- 이유: 독자가 할 일은 링크를 못 받았을 때 요청하는 것 하나다. 필드가 어느 도구에서 오는지는 그 일을 바꾸지 않는다. 서버 지침 글자 수, 탭 4개 제한, `type_text`의 반환 필드도 같은 판단으로 뺐다.
- 예외: MCP 도구 레퍼런스 표에서는 `watchUrl`을 반환한다는 사실이 곧 내용이다.
- 지켜야 할 의미: 링크 전달은 지침이지 보장이 아니다. 내부 동작(어느 도구, 누가 적은 지침)은 빼도 되지만 "안내받는다"는 한정은 남는다. 이 사례의 첫 개선안은 한정까지 지워 "알려 줍니다"가 됐고, 2차 평가에서 같은 사실을 받은 작성자 둘이 모두 "gives it to you"로 썼다.

### 아무도 묻지 않은 "켤 것이 없다"
- 맥락: 수동 QA 기능 페이지 6개(기기 조작, 딥 링크, 오디오, 스크린샷과 녹화, 댓글 등)의 도입부. 독자는 툴바에서 버튼을 보고 들어온 팀원이다.
- 원문: "There is nothing to turn on." / "The controls work as soon as the session starts, with nothing to turn on." / KO "따로 켤 설정은 없습니다."
- 문제: 버튼이 보이면 독자는 누르면 동작한다고 생각한다. 그 기대를 확인해 주는 문장은 정보가 없고, 페이지마다 붙으면 실제로 설정이 필요한 기능(Flow Capture의 **Capture my steps**, 네트워크 제어의 iOS 확장)이 덜 눈에 띈다. 오디오처럼 "On by default" 절이 따로 있는 페이지에서는 같은 사실의 반복이기도 하다.
- 개선: 문장을 뺀다. 설정이 필요한 기능에서만 무엇을 누가 켜는지 쓴다.
- 이유: 덜어 낸다(독자에게 아무것도 주지 않는 문장). 쓸지 판단하는 질문은 "이 문장이 없으면 독자가 무엇을 잘못하나"이고, 여기서는 답이 "없음"이다.
- 예외: 독자가 설정이 필요하다고 오해할 만한 기능(예: 다른 도구에서는 따로 켜야 하는 기능, 기본값이 꺼짐인 비슷한 기능이 옆 페이지에 있는 경우)은 한 번 쓴다. 기본 동작을 다루는 절이 있으면 거기서만 쓴다.
- 어떻게 남았나: 재작성 전 페이지에 있던 문장을 그대로 옮겼다. EN 독자 렌즈는 "문제없음"으로 넘겼고, 섹션 간 톤 점검은 이 문장이 없는 페이지를 오히려 맞추라고 했다. 리뷰어에게 기존 페이지의 공통 문형은 톤의 근거가 아니라 점검 대상이다.

### 고친 버그를 기능처럼 알리기
- 맥락: 댓글 페이지. 이미지만 있는 댓글을 릴레이가 거부하던 버그(#1306)를 #1311이 고친 뒤, 페이지의 "A comment needs text, even when it has an image."를 고치려던 참이다.
- 원문 후보: "A comment can be text, an image, or both."
- 문제: 독자는 보통의 댓글 앱처럼 이미지만으로도 보낼 수 있다고 생각한다. 그 기대를 확인하는 문장은 정보가 없다. 버그를 고친 쪽에게는 새 기능처럼 보여도 독자에게는 원래 그래야 하는 동작이다.
- 개선: 틀린 제한 문장을 빼기만 한다. 다른 앱과 달리 안 되는 것만 "안 된다"고 쓴다.
- 이유: 덜어 낸다. "이 문장이 없으면 독자가 무엇을 잘못하나"의 답이 "없음"이다. 고친 사람의 맥락(무엇이 안 됐었나)에 매몰되면 독자가 묻지 않은 것을 쓰게 된다.
- 예외: 레퍼런스(REST API)는 필드와 조건이 곧 내용이라 "`body`는 이미지가 있으면 생략 가능"처럼 쓴다. 독자가 반대로 기대할 만한 동작(다른 도구에서는 안 되는 것)이면 한 번 쓴다.

### 절 안에서 다른 대상으로 갔다 오기
- 원문: 지켜보기 화면을 설명하는 절 중간에 "팀원이 QA 세션의 기기 목록을 열면 사용 중으로 표시됩니다."
- 개선: 그 문장은 기기 연결과 해제를 다루는 "일반적인 작업 순서"로 옮긴다.
- 이유: 독자는 절 제목으로 내용을 예상한다. 대상이 바뀌면 지금 무엇을 읽는지 놓친다.

### 첫 문단에 정의 끼우기
- 원문: "확인한 경로는 단계를 담은 YAML 파일인 플로우로 저장해…"
- 개선: 첫 문단은 "플로우로 저장해 CI에서 실행할 수 있습니다"까지 쓰고, 정의는 저장을 다루는 절에서 한다.
- 예외: 개념 페이지의 첫 문단은 정의가 곧 핵심이다.

### 설명과 어긋난 예제
- 원문: "결과를 보여 주는 요소를 지정하세요"라고 쓴 페이지의 예제 프롬프트가 "check that the main screen loaded correctly".
- 개선: 예제도 "the home screen shows the Welcome title".
- 이유: 독자는 설명보다 예제를 복사한다.

## 문장

### 업계 용어를 풀어 쓴 과도한 단순화
- 맥락: 캡처한 플로우 편집 절. 독자는 테스트 자동화를 하는 개발자다.
- 원문: "replays the flow twice with `run_flow`, to catch a step that passes only sometimes."
- 개선: "to catch a flaky step."
- 이유: 이 독자에게 flaky는 정확하고 짧은 말이다. 풀어 쓰면 길어지고, 원인이 테스트 자체의 불안정성이라는 뜻이 흐려진다.
- 예외: 팀원 가이드처럼 비개발자가 읽는 페이지에서는 "불안정한 테스트"로 쓴다.

### 업계 용어 대신 만든 추상 개념
- 원문: "A step's name is what the replay uses to find the step's target. It is an element's selector or a position on the screen."
- 문제: 독자가 아는 selector와 좌표 대신 "이름"이라는 개념을 새로 세우고, 이름, 대상, 셀렉터, 위치의 관계를 독자가 맞춰야 한다.
- 개선: "The replay finds each step's target by a selector or by screen coordinates."
- 예외: 헤더 주석 문구(`Not named by …`)와 절 id(`how-steps-are-named`)는 제품과 링크에 있는 이름이라 바꾸지 않는다.

### 기계적인 능동형으로 주어가 줄지어 반복됨
- 원문: Secrets 목록의 "tapflow writes … / tapflow uses … / tapflow does not use … / tapflow names …"
- 문제: "누가 하는지 드러낸다"를 문장마다 적용해 같은 주어가 네 번 이어진다. 행위자는 처음부터 하나뿐이었다.
- 개선: 행위자가 같은 사실은 한 문장으로 합치거나, 대상을 주어로 세운다("A secret's value is used only for the verification and appears in neither the YAML nor the result.").
- 예외: 행위자가 바뀌는 곳(독자가 하는 일과 AI 에이전트가 하는 일이 섞이는 절차)에서는 주어를 매번 드러낸다.

### 한 생각을 둘로 끊기
- 원문: "tapflow 에이전트는 시뮬레이터와 에뮬레이터를 실행하는 프로세스입니다. Mac에서 실행합니다."
- 개선: "tapflow 에이전트는 시뮬레이터와 에뮬레이터를 실행하는 프로세스이며 보통 Mac에서 실행합니다."
- 이유: 앞 문장의 주어를 이어 받는 짧은 문장은 흐름을 끊는다.

### 하나를 가리키지 못하는 지시어
- 원문: "다른 컴퓨터에 있는 릴레이에는 그 주소를 사용합니다." / EN "its header comment says so"
- 개선: "릴레이가 다른 컴퓨터에 있으면 `TAPFLOW_RELAY_URL`에 그 컴퓨터의 주소를 넣으세요." / 무엇이 적히는지 명사로 쓴다.

### 원인 하나만 가리키는 해결
- 원문: "아직 릴레이에 접속할 수 없다면 외부 접속을 참고하세요."
- 개선: "…운영자에게 문의하거나 외부 접속을 참고하세요."
- 이유: 릴레이가 꺼졌을 수도, 네트워크 밖일 수도 있다.

### 역할을 관계절로, 설정을 사람으로 열기
- 원문: "운영자는 릴레이와, 기기가 실행되는 머신을 관리합니다. 운영자가 따로 설정할 것은 없습니다." / "AI 에이전트를 사용하는 사람이 자신의 컴퓨터에서 설정합니다."
- 개선: "릴레이 쪽에서는 따로 설정할 것이 없습니다." / "설정은 AI 에이전트를 쓸 컴퓨터에서 합니다."

### 독자가 고르지 않은 선택처럼 쓴 조건
- 원문: "시나리오를 플로우로 저장하지 않고 CI에서 실행할 수도 있습니다"
- 개선: "플로우가 없는 시나리오도 CI에서 실행할 수 있습니다"

### 책임 주체가 흐린 데이터 안내
- 원문: "MCP 서버로 다루는 내용이 네트워크 밖으로 나갑니다"
- 개선: "AI 에이전트는 읽은 내용을 자기 모델로 보냅니다. Claude Code나 Codex처럼 클라우드 모델을 쓰면…"
- 이유: 내용을 보내는 것은 tapflow가 아니라 AI 에이전트다.

### 팀원 페이지에서 뜻을 흐린 쉬운 말
- 맥락: 수동 QA의 Flow Capture와 QA Session. 독자는 비개발자를 포함한 팀원이다. 2026-12-02 품질 평가에서 네 페이지 모두 지적됐고, 복잡한 동작을 다루는 페이지일수록 심했다.
- 원문: "the picture of now", "What you go on from with **Continue anyway** is remembered", "the starting device is what raised it", "a step begun within 2 seconds", "Plenty of headroom", "Range: pick the part"
- 개선: "the current screen", "When you press **Continue anyway**, Match remembers the areas it marked", "starting a device raises CPU usage for a while", "a step that started within 2 seconds", "CPU and RAM under 70%", "Range: choose the steps"
- 이유: 독자 표가 정한 것은 "tapflow 고유 개념을 안다고 가정하지 않는다"이지 "흔한 말을 피한다"가 아니다. 현재 화면, 화면 전환, 범위처럼 팀원도 쓰는 말을 피해 돌려 말하면 문장이 길어지고 무엇을 가리키는지 흐려진다. 기준이 있는 표현(70%)이 있으면 느낌을 말하는 표현(여유가 충분함)보다 먼저 쓴다.
- 예외: 개발자만 아는 말(selector, flaky, assertion)은 팀원 페이지에서 처음 나올 때 풀어 쓴다. 풀어 쓰는 대상은 독자가 모르는 말이지 문장 전체가 아니다.
- 지켜야 할 의미: 고쳐 쓸 때 조건(같은 지점, 400 ms 안)과 범위를 빼지 않는다.

### 선택할 수 있는 일을 할 일처럼 나열한 문장
- 맥락: 수동 QA 개요의 첫 문단.
- 원문: "pick it in the dashboard, drive an iOS simulator or Android emulator, and leave comments and recordings for the team." / KO "…조작한 뒤 팀을 위해 댓글과 녹화 영상을 남깁니다."
- 문제: 쓰임의 본체(빌드 고르기, 조작)와 선택 사항(댓글, 녹화)을 한 줄의 동작 목록으로 묶어 녹화까지 늘 하는 일처럼 읽힌다. 번역은 그 단정을 그대로 옮긴다.
- 개선: 본체는 평서로, 선택 사항은 문장을 갈라 "할 수 있습니다"로 쓴다. "You can leave comments and recordings on the build for the team." / "발견한 문제는 빌드에 댓글이나 녹화 영상으로 남겨 팀에 공유할 수 있습니다."
- 이유: 나열은 항목의 지위를 같게 만든다. 필수와 선택이 섞이면 독자는 빠뜨린 단계가 있다고 생각한다.
- 예외: 번호 절차에서 각 단계가 실제로 모두 필요한 경우.
- 지켜야 할 의미: 선택 사항을 "권장"으로 바꾸지 않는다.

### 리뷰 지적마다 덧붙인 정의
- 맥락: 수동 QA 개요. 페이지 사이 흐름 점검이 "릴레이가 App Center와 QA Session에서 정의 없이 나온다"고 지적했다.
- 원문: 개요 도입에 "The dashboard is tapflow's web interface, served by the relay: the tapflow server that connects your browser to the devices." / KO "대시보드는 tapflow의 웹 인터페이스이고 브라우저와 기기를 잇는 tapflow 서버인 릴레이가 제공합니다."
- 문제: 개요 독자는 릴레이로 할 일이 없다. 정의를 지적받은 곳이 아니라 가장 앞에 끼워 넣어, 도입부가 무엇을 할 수 있나 → 구조 설명으로 흐려졌고 KO는 관형절이 겹쳤다.
- 개선: 개요에서 빼고 릴레이가 처음 나오는 문장(App Center의 APK 거부, QA Session의 Mac 제한)에 괄호로 짧게 둔다. "the relay (the tapflow server the dashboard runs on)"
- 이유: 용어는 독자가 그 용어로 무언가를 하는 자리에서 정의한다(정보 설계 원칙). 검색으로 바로 들어온 독자도 그 자리에서 읽는다.
- 예외: 섹션의 거의 모든 페이지가 쓰는 개념이면 개요에서 한 번 정의하고 각 페이지는 링크해도 된다.

### 정의 한 문장에 사실을 쉼표로 몰아넣기
- 맥락: Introduction의 Key concepts. 2026-12-19 영어 원어민 디자이너가 Get started 두 페이지를 읽고 고친 것이다.
- 원문: "**Relay** — the tapflow server between the browser and the agents. It serves the dashboard, stores accounts and uploaded builds, and carries the device screen and your input. A team runs one, on a Mac, a Linux server or in Docker, on the same LAN as the Macs that run the devices."
- 문제: 정의, 하는 일, 어디서 몇 개 돌리나가 한 덩어리다. 마지막 문장은 쉼표로 이은 전치사구 세 개라 무엇이 조건(같은 LAN)이고 무엇이 선택지(Mac, Linux, Docker)인지 독자가 풀어야 한다. "between", "carries"처럼 관계를 압축한 말은 무엇을 하는지 말하지 않는다.
- 개선: 정의 한 문장(무엇이고 무엇을 하나)으로 열고, 배치와 조건은 같은 항목의 다음 문단으로 내린다. 권장은 권장으로 쓴다("Keep it on the same local network (LAN) as …, so taps, swipes and the stream don't lag."). 디자이너 원문의 "must"는 코드가 강제하지 않아 권장으로 바꿨다. 예: "the central server that connects the browser dashboard to the tapflow agents. … Each team runs one relay on a Mac, a Linux server or in Docker. Keep it on the same local network (LAN) as the Macs that run the devices, so taps, swipes and the stream don't lag."
- 이유: 용어 목록의 독자는 처음 보는 이름을 훑으며 "이게 뭐지"만 먼저 묻는다. 정의와 운영 조건이 섞이면 그 답을 찾으려고 전부 읽어야 한다. 원어민 리뷰는 같은 페이지의 세 쓰임 목록에서도 "drive a device", "replay with no AI model"을 "control a device", "run automatically, without an AI model"로 바꿨다. 압축한 동사보다 독자가 겪는 동작이 먼저 읽힌다.
- 예외: 레퍼런스 표의 한 칸은 압축이 맞다. 정의가 한 가지 사실뿐이면 문단을 나누지 않는다.
- 지켜야 할 의미: 원어민 리뷰도 사실은 바꿀 수 있다. 같은 리뷰가 "Intel Macs are not supported"(Android는 테스트하지 않았을 뿐), "Only one session can use a device at a time"(지켜보기는 같은 기기를 함께 본다)로 쓴 곳은 문장 구조만 받고 사실은 소스대로 두었다. 다듬은 문장도 사실 표와 대조한다.

## 번역될 영어

### 관계절과 모호한 동사
- 원문: "Only a flow whose replay passes is returned." / "every step could be done" / "the way `tapflow flow run` does"
- 개선: "tapflow returns the flow only if the replay passes." / 무엇을 확인하는지 말하는 동사 / "the same way as `tapflow flow run`"
- 예외: 행위자가 중요하지 않은 결과 문장의 수동형은 괜찮다("The value is not written to the file.").

### 기대 동작의 should
- 원문: "it should give you a link" → KO "알려 줄 것입니다"
- 개선: "it is instructed to give you a link. If you do not get one, ask it for the `watchUrl`." KO "알려 주도록 안내받습니다."
- 이유: should는 지침이나 기대를 말한다. "~줄 것입니다"는 번역투이고, 현재형 단정("gives you", "알려 줍니다")은 보장으로 읽힌다. 아래 "독자의 행동을 바꾸지 않는 내부 동작" 사례와 같은 판단이다.

## KO 현지화

### 영어 구조를 따라간 범위 문장
- 원문: "각 단계가 제한 시간 안에 자기 요소를 찾고 기대 요소가 모두 화면에 나타나면 재생이 통과합니다."
- 문제: "자기 요소"는 한국어 기술 문서에서 쓰지 않는 말이다. "재생이 통과합니다"는 EN의 "the replay passes"를 옮긴 사물 주어다.
- 개선 방향: tapflow가 재생하면서 무엇을 확인하는지로 쓴다. 예: "tapflow는 재생하면서 각 단계의 대상 요소를 제한 시간 안에 찾는지, 기대 요소가 모두 화면에 나타나는지 확인합니다."
- 지켜야 할 의미: 좌표 기반 단계는 대상을 찾지 않으므로 이 확인에서 빠진다. 그 구분이 사라지면 안 된다.

### 사물 주어
- 원문: "CI는 저장한 플로우를 회귀 테스트로 실행할 수 있습니다."
- 개선: "저장한 플로우는 CI에서 회귀 테스트로 실행할 수 있습니다."

### 요청을 받는 행위자의 조사
- 원문: "AI 에이전트에 테스트를 요청" → "AI 에이전트에게"
- 예외: tapflow 에이전트는 프로세스라 "에"를 쓴다.

### 조각 문장
- 원문: "팀원 전체가 별도 설치 없이 확인할 수 있습니다. Xcode 없이."
- 개선: 앞 문장에 잇거나 뺀다.

### 시제
- 원문: "AI 에이전트를 사용하는 사람" (이미 쓰는 사람) → "AI 에이전트를 쓸 컴퓨터에서"

### 입으로 쓰지 않는 활용형
- 맥락: 외부 접속 KO 도입. "The relay host opens the connection outward"를 옮긴 문장.
- 원문: "릴레이 호스트가 외부로 연결을 열므로 사무실 네트워크에 포트 포워딩이나 고정 IP가 필요하지 않습니다."
- 문제: "열다 + -므로"의 "열므로"는 문법상 맞지만 말로는 거의 쓰지 않아 읽다가 걸린다. ㄹ 받침 동사(열다, 만들다, 걸다, 들다)에 "-므로"가 붙으면 같은 일이 생긴다.
- 개선: 동사를 바꾸거나 어미를 바꾼다. 예: "릴레이 호스트가 바깥으로 먼저 연결하므로", "연결을 열기 때문에".
- 이유: 번역 리뷰는 문법과 의미를 보므로 이런 활용형을 잘 잡지 못한다. 사용자가 렌더링된 페이지를 읽고 짚었다.
- 예외: "있으므로", "않으므로", "하므로"처럼 흔한 활용은 그대로 둔다.
- 지켜야 할 의미: 릴레이 호스트가 연결을 시작하므로 사무실 쪽에 인바운드 설정이 필요 없다는 인과.

### 무엇인지 드러나지 않는 번역어
- 원문: "기대 조건" → "기대 요소"(헤더 주석의 `expectation`)

### 개발자 용어 자리에 들어간 일상어
- 맥락: 2026-12-01 블라인드 평가. 두 하네스 모두에서 나왔다.
- 원문: "플로우를 돌려줍니다", "기기를 놓으면", "YAML을 손으로 고칩니다", "텍스트를 가리는 필드", "평문을 평문으로 남깁니다", "자기 모델로 보냅니다"
- 개선: "플로우를 반환합니다", "기기 연결을 해제하면", "YAML을 직접 편집합니다", "보안 입력 필드", "입력값을 평문으로 저장합니다", "사용하는 모델로 보냅니다"
- 이유: 한국 개발자 문서에서 쓰는 말이 따로 있다. 일상어로 풀면 친절해지는 것이 아니라 무엇을 가리키는지 흐려진다. 용어집에 행이 있는 말은 지키고, 없으면 용어집에 행을 더한다.
- 예외: 팀원 가이드처럼 비개발자가 읽는 페이지에서는 "기기를 다 쓰면"처럼 일상어가 맞을 수 있다.

## 의미 대조

### EN 표현으로 되돌린 의미 대조
- 맥락: KO 리뷰 편집을 마친 뒤 EN과 뜻을 맞추는 단계.
- 원문(리뷰 편집 후 KO): "AI 에이전트는 기기에 연결할 때 지켜보기 링크를 받으며 테스트를 요청한 사람에게 이 링크를 전달하도록 안내받습니다."
- 문제가 된 고침: "서버 지침은 AI 에이전트에게 이 링크를 테스트를 요청한 사람에게 전달하라고 지시합니다." EN "Its instructions tell it to give the link…"의 구조를 되살렸다. 같은 단계가 "기대 요소로 드러나지 않는 화면 변화"를 EN "useful expectation"에 맞춰 "쓸모 있는 기대 요소가 없을 때"로 바꿨다.
- 이유: "안내받는다"는 지침이지 보장이 아니라는 한정을 이미 지켰다. 바뀐 사실이 없으니 고칠 것이 없었다. 되돌린 문장은 메인테이너 평가에서 그 사례의 최하위로 꼽혔다.
- 판단: 의미 대조가 지적할 것은 사실, 조건, 보장 범위, 관계의 변화다. 표현이 EN과 다르다는 것은 지적 대상이 아니다.
- 예외: 표현 차이가 강도를 바꾸면 의미 변화다("~하려고" → "~가 없는지 확인", "can" → "합니다").
- 지켜야 할 의미: 링크 전달은 지침이다. 기대 요소가 모두 이미 화면에 있었으면 그 단계의 화면 변화는 확인되지 않는다.

## 외부 문서에서 본 판단

원문을 옮기지 않고 판단만 적는다. 좋은 문서도 전부가 본보기는 아니다.

- **Playwright, Generating tests (Recording a test):** 첫 문장은 독자가 할 일(run, perform actions), 둘째는 도구가 하는 일이다. 주어가 자연스럽게 번갈아 나온다. locator, assertion, flakiness는 정의 없이 쓴다. 독자가 아는 말이기 때문이다. "여러 요소가 맞으면 locator를 고친다"는 조건, 메커니즘, 이점(flakiness가 준다)을 한 문장에 묶는다. 서로 기대는 사실이라 나누지 않는다.
- **Playwright, Retries (Introduction):** 세 문장으로 무엇인지, 언제 쓰는지(flaky할 때), 어디서 설정하는지를 말한다. 그다음 절에서야 내부(worker 프로세스)를 설명한다. 독자가 결과를 이해하는 데 필요하기 때문이다.
- **React 한국어 문서, Effect로 동기화하기:** 소개가 상황 → "Effect를 사용하면 ~할 수 있습니다"의 가치 문장으로 끝난다. 제품 고유 용어 Effect는 번역하지 않고, 일반 개념(부수 효과)과 구분하는 메모를 한 번 단다. 다만 같은 페이지에도 "왜냐하면 … 발생합니다" 같은 번역투가 남아 있다.
