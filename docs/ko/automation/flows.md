---
title: 플로우 레퍼런스
description: "tapflow flow run이 AI 모델 없이 재생하는 YAML 플로우 형식입니다. 파일 구조, 단계 종류, 셀렉터, 플로우 실행과 종료 코드, tapflow flow import로 Maestro 플로우 변환하기, 실행을 지켜보는 링크를 다룹니다."
---

# 플로우 레퍼런스

플로우는 YAML로 작성한 UI 테스트 시나리오이며 `tapflow flow run`이 AI 모델 없이 재생합니다. 대부분의 플로우는 처음부터 작성하는 대신 [Flow Capture](/ko/testing/flow-capture)나 [AI 에이전트 Flow Capture](/ko/ai-agents/agent-flow-capture)로 저장합니다([자동화 QA](/ko/automation) 참고). 이 페이지에서는 플로우를 읽고 직접 편집하거나 작성하는 데 필요한 형식과 실행 방법을 다룹니다.

## 플로우 파일 구조

플로우 하나는 아래 최상위 키로 이루어집니다.

```yaml
name: login-smoke
appId: com.example.app
steps:
  - clearState
  - launchApp
  - assertVisible: "로그인"
  - tapOn: { id: "com.example.app:id/email" }
  - inputText: "user@example.com"
  - pressKey: Enter
  - tapOn: "로그인"
  - assertVisible: { label: "주문 목록", timeout: 15 }
```

| 키 | 필수 | 설명 |
|-----|------|------|
| `name` | 아니오 | 리포트에 표시되는 이름. 생략하면 파일명을 씁니다. |
| `appId` | 조건부 | 테스트 대상 앱의 bundle ID. `clearState`를 인자 없이 쓸 때 필요합니다. `--build`로 실행하면 그 빌드의 bundle ID와 비교합니다([실행할 플로우 고르기](#choosing-flows)). |
| `tags` | 아니오 | 플로우에 붙이는 태그 목록. `--include-tags`·`--exclude-tags`로 실행할 플로우를 고를 때 씁니다. 태그에는 쉼표를 쓸 수 없습니다. |
| `viewport` | 아니오 | 플로우의 좌표를 만든 화면 크기 `{ width, height }`(iOS는 포인트, Android는 픽셀). 좌표 기반 단계가 있는 플로우는 기기가 보고한 화면 크기가 다르면 첫 단계 전에 거부됩니다. [좌표 탭](#tapping-a-point)을 참고하세요. |
| `steps` | 예 | 위에서 아래로 순서대로 실행되는 단계 목록. |

좌표는 어디서나 0~1로 정규화합니다. 셀렉터가 화면 요소를 직접 가리키므로 플로우에 좌표를 직접 적을 일은 거의 없습니다. 좌표는 앱이 그려진 화면을 기준으로 합니다. 앱이 가로로 그려져 있으면 `[0.5, 0.1]`은 가로 화면의 위쪽 가운데입니다.

이후 릴리스에서 추가된 키나 단계, 값의 형태를 쓴 플로우는 이전 버전의 `tapflow`나 MCP 서버가 아무것도 실행하기 전에 거부합니다. 오류에는 읽지 못한 단계나 키가 나오거나, 그 키의 값 형식이 틀렸다고 나옵니다(이전 버전은 `inputText: { secret: PASSWORD }`를 문자열이어야 하는 값으로 읽습니다). 그런 형태를 쓰기 전에 CI를 포함해 플로우를 실행하는 모든 곳의 `tapflow`를 업데이트하고 AI 에이전트가 플로우를 실행한다면 MCP 서버도 업데이트하세요.

## 단계 {#스텝}

아래 단계로 대부분의 시나리오를 표현할 수 있습니다.

| 단계 | 형태 | 동작 |
|------|------|------|
| `clearState` | 키워드 또는 `clearState: <bundleId>` | 앱 데이터를 초기화합니다. 키워드 형태는 최상위 `appId`를 씁니다. |
| `launchApp` | 키워드 또는 `launchApp: { restart, arguments, env }` | 테스트 대상 빌드를 실행한 다음 앱 화면이 자리 잡을 때까지 기다립니다. UI 트리 요소의 역할·라벨·id가 1초 동안 그대로이면 화면이 뜬 것으로 보므로 스플래시를 첫 화면으로 착각하지 않습니다. 게임처럼 UI 트리 요소가 없는 화면도 1초 뒤에 넘어갑니다. 라벨이 계속 바뀌는 화면은 처음 읽힌 뒤 3초가 지나면 넘어가고 화면을 전혀 읽지 못하면 셀렉터 기본 대기 시간이 지나야 넘어갑니다. 이 대기 때문에 단계가 실패하지는 않습니다. 1초 넘게 그대로 있는 스플래시는 첫 화면으로 잘못 볼 수 있습니다. 앱이 이미 실행 중이면 마지막 화면을 앞으로 가져오기만 합니다. `restart: true`를 지정하거나 실행 인자를 넘기면 다시 시작합니다([상태 초기화](#상태-초기화)). 실행 인자를 넘기는 방법은 [실행 인자](#launch-arguments)에 있습니다. |
| `tapOn` | 셀렉터 또는 `[x, y]` | 매칭된 요소에서 기기가 탭이 닿는다고 답한 지점을 탭합니다([탭이 닿는 곳](#where-a-touch-lands)). 좌표를 주면 그 지점을 탭합니다. [좌표 탭](#tapping-a-point)을 참고하세요. 행 끝의 스위치처럼 요소 안의 한 지점을 탭하려면 `at`을 더합니다([요소 안 탭](#tapping-inside-an-element)). 옆에 `expect`를 두면 탭한 뒤 화면이 그렇게 바뀌는지 확인합니다([터치 뒤 화면 확인](#expected-effects)). |
| `turnOn` / `turnOff` | 셀렉터 | 스위치나 체크박스를 켜진 상태 또는 꺼진 상태로 만듭니다. 이미 그 상태이면 누르지 않습니다. 눌러도 바뀌지 않으면 실패합니다. `tapOn`처럼 `expect`도 둘 수 있습니다. [스위치와 체크박스](#switches-and-checkboxes)를 참고하세요. |
| `inputText` | 문자열, `{ text, replace: true }` 또는 `{ secret: NAME }` | 포커스된 입력 필드에 텍스트를 입력합니다. `replace: true`이면 필드에 있던 내용 뒤에 덧붙이지 않고 그 내용을 바꿉니다. Android에서는 Android 13 이상이 필요하고 그보다 낮은 기기에서는 그 단계가 실패합니다. iOS에서는 네이티브 텍스트 필드에 앱 안에서 텍스트를 넣습니다. 붙여넣을 때처럼 앱의 입력 규칙이 적용되므로, 필드가 받는 글자 수를 넘는 경우처럼 필드가 거부한 텍스트는 아무것도 입력되지 않은 채 그 단계가 실패합니다. 웹 뷰 안의 필드처럼 그 밖의 필드에는 붙여넣기로 입력합니다. 홈 화면에서 연 앱처럼 tapflow가 시작하지 않은 앱의 필드도 붙여넣기로 입력될 수 있습니다. 이를 피하려면 플로우를 `clearState` 다음 `launchApp`으로 시작하세요. `launchApp`만으로는 이미 실행 중인 앱을 다시 시작하지 않습니다([상태 초기화](#상태-초기화)). 필드가 붙여넣기를 받지 않으면 숫자로만 된 텍스트는 키 하나씩 입력합니다. 텍스트에 숫자가 아닌 글자가 있거나 `replace: true`이면 그 단계는 실패합니다. 비밀번호처럼 플로우 파일에 적으면 안 되는 값은 [시크릿](#secrets)을 참고하세요. |
| `pressKey` | 키 이름 또는 `{ code, modifiers }` | 키보드 키를 누릅니다(`Enter`, `Backspace`, `Escape` 등). 조합 키는 `{ code: ArrowLeft, modifiers: [shift] }`처럼 함께 누를 키를 `shift`, `ctrl`, `alt`, `meta` 중에서 적습니다. Android에서 여러 키를 함께 누르려면 Android 13 이상이어야 합니다. 키보드 언어를 바꾸는 `CapsLock`도 마찬가지입니다. 그보다 낮은 버전에서도 복사, 붙여넣기, 잘라내기(`ctrl`이나 `meta`와 C, V, X)는 되고, `Space`나 `Enter`처럼 `shift`가 결과를 바꾸지 않는 키는 `shift` 없이 누릅니다. 다른 조합 키는 앱의 문제가 아니라 기기의 한계로 실패합니다. |
| `imeAction` | 키워드 | 포커스된 필드의 동작 키를 누릅니다. 화면 키보드 모서리의 완료, 다음, 검색, 이동 키입니다. 앱이 그 키에 반응한다면 `pressKey: Enter` 대신 이 단계를 쓰세요. 어떤 동작 키가 눌렸는지 확인하는 Android 앱은 Enter를 무시합니다. Android 11 이상에서 동작합니다. |
| `swipe` | `{ from, to, durationMs? }` | 두 지점 사이를 스와이프합니다. 좌표는 0~1. `durationMs`는 밀리초 단위 숫자이며 기본값 300, 최대 2147483647입니다. 소수(예: 250.5)도 허용됩니다. |
| `scroll` | 키워드, `scroll: <방향>` 또는 `{ direction, until }` | 화면을 스크롤합니다. 인자 없는 형태는 아래로 스크롤합니다. `until`을 주면 그 요소가 화면에 나올 때까지 스크롤합니다. [요소까지 스크롤](#scrolling-to-an-element)을 참고하세요. |
| `openUrl` | URL 문자열 | 딥 링크나 URL을 엽니다. |
| `assertVisible` | 셀렉터 | 요소가 나타날 때까지 기다립니다. 나타나지 않으면 실패합니다. `checked`를 더하면 스위치나 체크박스가 켜지거나 꺼질 때까지 기다립니다. [스위치 상태 확인](#checking-a-switch)을 참고하세요. |
| `assertNotVisible` | 셀렉터 | 요소가 사라질 때까지 기다립니다. 사라지지 않으면 실패합니다. |
| `assertField` | 문자열 또는 `{ value, exact, id, timeout }` | 포커스된 입력 필드의 값을 확인합니다. [필드 값 확인](#checking-a-field)을 참고하세요. |
| `pressButton` | 버튼 이름 | 하드웨어 버튼을 누릅니다. [하드웨어 버튼](#hardware-buttons)을 보세요. |
| `longPressOn` | 셀렉터, `[x, y]` 또는 `{ on, durationMs? }` | 매칭된 요소에서 터치가 닿는 지점이나 좌표를 누른 채로 유지합니다. 기본 1000ms, 최대 60000ms입니다. 시간을 바꾸려면 셀렉터나 좌표를 `on` 아래에 둡니다. `on` 옆에 `at`을 둘 수 있고, `tapOn`처럼 `expect`도 둘 수 있습니다. |
| `pinch` | `{ on, scale, durationMs? }` | 요소나 지점의 중심을 두고 두 손가락으로 핀치합니다. [핀치](#pinch)를 보세요. |
| `setOrientation` | `portrait` 또는 `landscape` | 기기를 세로나 가로로 돌립니다. [화면 방향과 접힘 상태](#orientation-and-posture)를 보세요. |
| `setPosture` | `folded` 또는 `unfolded` | 폴더블 기기를 접거나 펼칩니다. [화면 방향과 접힘 상태](#orientation-and-posture)를 보세요. |
| `setNetwork` | `offline` 또는 `online` | 기기를 오프라인이나 온라인으로 전환합니다. [오프라인 동작 확인](#going-offline)을 보세요. |

고정된 `sleep` 단계는 없습니다. 대기는 언제나 조건 기반입니다. 화면 전환을 기다리려면 `assertVisible`에 `timeout`을 주면 됩니다.

### 셀렉터

`tapOn`, `turnOn`, `turnOff`, `assertVisible`, `assertNotVisible`, `longPressOn`, 그리고 `pinch`의 `on`은 셀렉터로 요소를 지정합니다. 셀렉터는 아래 형태로 쓸 수 있습니다.

```yaml
# 문자열 하나 — 아래 순서로 해석합니다
- tapOn: "로그인"

# 같은 문자열 + 대기 시간(초), Maestro와 같은 형태
- assertVisible: { text: "환영합니다", timeout: 20 }

# 식별자로 명시
- tapOn: { id: "com.example.app:id/login" }

# 라벨로 명시 + 대기 시간(초)
- tapOn: { label: "로그인", timeout: 20 }

# 라벨이 겹치면 요소 종류로 좁힘
- tapOn: { label: "New Orders", role: button }

# 라벨 없는 행 — 같은 종류 중 N번째를 지정(0부터)
- tapOn: { role: cell, index: 2 }

# 값 확인 — 라벨 전체가 같아야 함(일부만 같은 라벨은 안 됨)
- assertVisible: { label: "합계 ₩32,000", exact: true }
```

문자열 하나만 쓴 셀렉터는 **정확한 식별자 → 정확한 라벨 → 부분 라벨 → 정확한 플레이스홀더** 순서로 해석합니다. 앞 순서에서 일치하는 요소를 찾으면 뒤 순서는 확인하지 않습니다.

플레이스홀더(placeholder)는 비어 있는 입력 필드에 흐리게 보이는 안내 문구입니다. 라벨도 식별자도 없는 입력 필드는 플레이스홀더로 찾을 수 있습니다. 플레이스홀더는 가장 마지막에 확인하므로 라벨이 같은 문자열인 요소가 있으면 그 요소가 먼저 매칭됩니다. 플레이스홀더는 일부만 같아서는 매칭되지 않습니다. iOS에서는 값을 입력한 뒤에도 같은 플레이스홀더로 그 필드를 찾을 수 있습니다. Android의 UI 트리에는 플레이스홀더가 없어서 Android에서는 플레이스홀더로 찾지 못합니다.

`label:`로 쓴 셀렉터는 라벨만 봅니다. `label:`은 정확히 같은 라벨이 없으면 그 문자열을 포함한 라벨로 넘어갑니다. `exact: true`를 함께 쓰면 라벨 전체가 같은 요소만 찾습니다. 합계나 수량처럼 값을 확인할 때 씁니다. `exact` 없이 쓰면 "합계 ₩32,000"이 "합계 ₩32,0001"에서도 통과합니다. `exact`와 함께 쓸 수 있는 키는 `label`뿐입니다.

`tapOn`, `longPressOn`, `pinch`의 셀렉터가 여러 요소에 매칭되거나 `turnOn`, `turnOff`의 셀렉터가 여러 스위치나 체크박스에 매칭되면 단계가 즉시 실패하고 후보를 나열합니다. 첫 번째 요소를 임의로 고르지 않으므로 애매한 셀렉터는 조용히 잘못된 곳을 탭하는 대신 눈에 보이게 실패합니다. `checked`가 없는 `assertVisible`은 존재 여부만 보므로 하나 이상 매칭되면 통과합니다. [`checked`](#checking-a-switch)를 쓰면 스위치나 체크박스 하나로 좁혀져야 합니다.

이 단계들의 셀렉터가 아무 요소에도 매칭되지 않거나 여러 요소에 매칭되어 단계가 실패하면 러너는 실패 순간의 화면에서 대신 쓸 만한 줄을 최대 3개 출력합니다(예: `try: tapOn: "로그인"`). `longPressOn`과 `pinch`에도 제안은 `tapOn`으로 쓰이므로 셀렉터를 원래 단계에 사용하세요. 각 셀렉터는 그 화면에서 정확히 요소 하나를 탭하는지 확인한 것이며 [실행 기록](#run-records)에도 남습니다. 입력 필드는 입력된 값이 드러나지 않도록 라벨이 아니라 `id`나 플레이스홀더로 제안합니다. 이미지는 대소문자, 공백, 구두점을 무시하고 비교한 이름이 셀렉터와 같을 때만 제안합니다. 이미지 이름은 대개 화면에 보이는 글자가 아니라 에셋 이름이기 때문입니다. `assertVisible` 실패에는 제안하지 않습니다. 기대한 문구가 없는 것은 앱이 바뀐 탓일 수도 있어서 비슷한 문구로 바꾸면 회귀를 놓칠 수 있기 때문입니다.

매칭이 애매하면 객체 형태에 구분자를 더합니다.

- `role` — 요소 종류(`button`·`text`·`cell`·`input` 등)로 좁힙니다. 버튼과 그 안의 텍스트가 라벨을 공유할 때 유용합니다.
- `index` — 0부터 세는 순번으로, 남은 매칭 중 N번째를 고릅니다. 라벨·id가 없어 `role`만으로도 여럿이 잡히는 행에 씁니다.

객체 형태는 `id`·`label`·`role` 중 하나는 있어야 하고, `role`·`index`는 그 집합을 더 좁힙니다. `{ text }`는 문자열 하나에 `timeout`만 더한 형태라 다른 키와 함께 쓸 수 없습니다. 문자열 하나와 같은 순서로 해석해 부분 라벨도 매칭되므로 값을 확인할 때는 `{ label, exact: true }`를 씁니다.

`timeout`은 초 단위이며 기본값은 10초, 최대 2147483.647초(약 24.8일)입니다. 셀렉터마다 개별로 지정할 수 있습니다. 밀리초로 환산해 0이 되는 값(예: 0.0004초)은 거부됩니다.

권한 요청이나 로그인 요청처럼 앱 위에 뜨는 시스템 알림도 UI 트리에 들어 있으므로 `tapOn: "Don't Allow"`처럼 알림 버튼의 라벨을 셀렉터로 써서 누를 수 있습니다. 알림이 떠 있는 동안 그 아래의 앱 요소는 가려진 것으로 봅니다([탭이 닿는 곳](#where-a-touch-lands)). iOS에서 가로로 그려진 앱 위의 알림은 트리에 없어서 버튼을 셀렉터로 찾을 수 없지만 그 아래 앱 요소는 여전히 가려진 것으로 봅니다. Android에서는 앱 앞에 뜬 대화상자가 트리에 나옵니다.

### 요소까지 스크롤 {#scrolling-to-an-element}

한 번 스와이프로 얼마나 스크롤되는지는 실행할 때마다 다릅니다. 손을 뗄 때의 속도와 플랫폼에 따라 목록이 더 가거나 덜 가기 때문입니다. 목록 아래쪽의 행을 눌러야 한다면 스와이프 횟수 대신 `until`로 도착할 요소를 적으세요.

```yaml
- scroll: { until: "Row 16" }
- tapOn: "Row 16"
```

위쪽으로 찾으려면 `scroll: { direction: up, until: { id: "header" } }`처럼 `direction: up`을 추가하세요.

- 먼저 화면을 한 번 읽고 요소가 이미 보이면 스크롤하지 않습니다.
- 텍스트나 `{ label }`로 쓴 `until`은 화면에 라벨이 정확히 같은 요소가 없으면 그 텍스트를 포함하는 라벨에도 맞습니다. 그래서 `until: "Row 2"`는 Row 20에서 멈춥니다. 다른 라벨의 일부가 되는 라벨은 `until: { label: "Row 2", exact: true }`로 쓰세요. Flow Capture는 정확한 라벨로 탭할 요소를 찾을 수 있으면 `until`을 이렇게 씁니다.
- 요소가 목록이 들어오는 쪽 가장자리에 걸려 잘려 있으면 아직 도착하지 않은 것으로 봅니다. 아래로 스크롤하면 화면 아래쪽 가장자리입니다. 그런 요소는 가운데를 눌러도 위에 겹친 탭 바가 눌릴 수 있어서 한 번 더 스크롤합니다.
- 화면 안에 있어도 기기가 그 요소의 가운데에 터치가 닿지 않는다고 답하면 한 번 더 스크롤합니다. 탭 바 아래로 들어간 행처럼 UI 트리에는 온전히 보이는 요소가 그렇습니다. 기기가 판정하지 못하면 예전처럼 화면 가장자리만 보고 판단합니다.
- 찾는 동안에는 드래그한 뒤 잠깐 멈췄다가 손을 뗍니다. 그래서 목록이 미끄러지지 않고 한 번에 손가락이 움직인 만큼만(위아래는 화면의 40%) 움직이므로 찾는 한 걸음이 요소를 지나쳐 미끄러지지 않습니다. 다만 목록이 보이는 영역이 한 걸음보다 짧으면 요소를 건너뛸 수 있습니다. 대신 긴 목록에서는 fling할 때보다 오래 걸립니다. 두 번 연속 스크롤해도 아무것도 움직이지 않으면(드래그하면 원래 페이지로 돌아가는 페이저 등) 다음 스크롤은 fling으로 합니다. Android에서 에뮬레이터의 터치 채널이 끊겨 adb로 터치할 때는 모든 스크롤이 fling입니다.
- 기다리는 시간은 `until` 셀렉터의 `timeout`입니다. 적지 않으면 60초와 실행의 기본 대기 시간(`--timeout`) 중 긴 쪽입니다. 에뮬레이터는 화면을 한 번 읽는 데 2초 넘게 걸려서 기본 셀렉터 대기 시간으로는 몇 번밖에 스크롤하지 못하기 때문입니다.
- 세 번 연속 스크롤해도 아무것도 움직이지 않으면 목록 끝에 닿은 것으로 봅니다. 시계나 카운트다운처럼 저절로 바뀌는 글자는 움직임으로 치지 않습니다. 스크롤 뒤 화면이 바뀌었는데 움직인 요소가 없으면 스크롤 없이 이어서 읽고, 연달아 두 번 읽는 동안 모두 바뀐 부분만 저절로 바뀌는 것으로 봅니다. 행이 들어오면서 사라지는 "Loading…" 같은 자리 표시는 한 번 바뀌고 멈추므로 스크롤 때문에 바뀐 것으로 봅니다. 목록 끝에서는 요소가 잘린 채로라도 보이고 기기가 그 가운데에 닿으면 통과합니다. 요소가 없거나 가려져 있으면 그 자리에서 실패합니다. 화면 아래에 고정된 버튼처럼 잘린 요소가 두 번 스크롤하는 동안 제자리에 있어도 기기가 그 가운데에 닿으면 도착한 것으로 봅니다. 화면의 다른 요소도 함께 멈춰 있었다면 페이저가 드래그를 되돌렸을 수 있으므로 먼저 한 번 fling해 봅니다.
- 화면을 꽉 채운 긴 텍스트 하나만 스크롤되는 화면은 스크롤해도 그대로인 것으로 읽혀 목록 끝으로 판정될 수 있습니다. 끝에 닿으면 다음 항목을 불러오는 목록은 화면을 두 번 읽는 사이(2~5초)에 새 항목이 나와야 합니다.

### 요소 길게 누르기 {#holding-an-element}

`longPressOn`에 셀렉터만 주면 1000ms 동안 누릅니다. 두 플랫폼 모두 이 정도면 길게 누르기로 인식합니다. 다른 시간 동안 누르려면 셀렉터를 `on` 아래에 둡니다.

```yaml
- longPressOn: "메시지"
- longPressOn: { on: "메시지", durationMs: 2500 }
- longPressOn: { on: { id: "row-3" }, durationMs: 2500 }
```

adb fallback으로 스트리밍하는 Android 기기에서 길게 누르려면 같은 릴리스의 android-agent가 필요합니다. 이전 에이전트는 길게 누르기를 탭으로 보내면서도 성공으로 알리므로 `longPressOn` 뒤에는 길게 눌러야 나타나는 요소를 `assertVisible`로 확인하세요.

`durationMs`는 셀렉터 안이 아니라 옆에 둡니다. `{ label: "메시지", durationMs: 2500 }`은 거부됩니다. 문자열 셀렉터를 `label:`로 바꾸면 매칭 방식까지 달라지기 때문입니다. `label:`은 식별자를 보지 않습니다.

### 요소 안 탭 {#tapping-inside-an-element}

라벨도 식별자도 없는 컨트롤이 있습니다. SwiftUI Toggle은 라벨이 있는 행인데 그 중심을 눌러도 아무 일도 일어나지 않고 실제로 동작하는 스위치는 라벨도 식별자도 없이 행 끝에 있습니다. 이럴 때는 행을 셀렉터로 고르고 그 안의 어디를 누를지 `at`으로 지정합니다. `tapOn`에서는 셀렉터의 객체 형태 안에 `id`, `label`, `role`, `text`와 함께 쓰고, `longPressOn`에서는 `on` 옆에 씁니다. 스위치를 반대로 바꾸는 것이 아니라 켜거나 끄려면 `at`이 필요 없는 [`turnOn`이나 `turnOff`](#switches-and-checkboxes)를 쓰세요.

```yaml
- tapOn: { label: "Airplane Mode", at: { role: switch } }
- tapOn: { label: "Volume", at: [0.9, 0.5] }
- longPressOn: { on: "Message", at: [0.1, 0.5], durationMs: 1500 }
```

- `at: { role }`은 고른 요소 안에서 그 역할의 요소를 하나 찾아 그 중심을 누릅니다. 실행할 때마다 다시 찾으므로 오른쪽에서 왼쪽으로 쓰는 언어, 더 넓은 화면, 회전한 화면에서도 레이아웃을 따라갑니다.
- `at: [x, y]`는 고른 요소의 프레임 안 비율(0~1)입니다. 안에 있는 어떤 요소로도 가리킬 수 없는 지점에 씁니다. 레이아웃이 바뀌어도 비율은 그대로라서 누르려던 컨트롤이 그 지점에서 벗어날 수 있습니다. 역할로 찾을 수 있는 컨트롤이면 `at: { role }`을 쓰세요.
- 그 역할의 요소가 안에 없거나 둘 이상일 때(하나를 임의로 고르지 않습니다), 요소가 화면 밖에 있을 때, 지점이 고른 요소 바깥의 컨트롤, 그중 터치를 받는 컨트롤에 가려 있을 때는 셀렉터의 `timeout`까지 다시 확인한 뒤 이유를 알리고 실패합니다.
- 좌표로 쓴 `on`에는 `at`을 붙일 수 없고, `pinch`에는 `at`이 없습니다.
- Flow Capture는 탭한 요소에 라벨도 식별자도 없고 그 요소가 라벨이나 식별자가 있는 컨트롤 안에 있으면 `at`을 씁니다. 대시보드와 MCP 모두 같습니다. 스위치나 체크박스를 켜거나 끈 탭은 대신 [`turnOn`이나 `turnOff`](#switches-and-checkboxes)로 기록합니다.
- 이 기능보다 오래된 `tapflow` CLI나 MCP 서버는 `at`이 든 플로우를 거부합니다. CI가 쓰는 `tapflow`도 업데이트하세요.

### 스위치와 체크박스 {#switches-and-checkboxes}

`tapOn`은 스위치를 지금 상태의 반대로 바꿉니다. 그래서 스위치를 켜려고 쓴 플로우라도 이미 켜져 있었다면 꺼 버립니다. `turnOn`과 `turnOff`에는 원하는 상태를 적습니다. 스위치나 체크박스가 그 상태가 되어야 단계가 통과합니다.

```yaml
- turnOn: "Wi-Fi"
- turnOff: { id: "settings.notifications" }
- turnOn: { role: switch, index: 1 }
```

- 이미 원하는 상태이면 누르지 않습니다. 이때 결과의 단계 이름 끝에 `already on`이나 `already off`가 붙습니다.
- 아니면 한 번 누르고 상태가 바뀌거나 셀렉터의 `timeout`이 지날 때까지 화면을 다시 읽습니다. 반응이 느린 앱에서는 두 번째 탭이 첫 번째를 되돌릴 수 있어서 두 번 누르지 않습니다.
- SwiftUI Toggle의 행처럼 셀렉터로 찾은 요소 안에 스위치나 체크박스가 하나 있으면 그것을 누릅니다. `at`을 쓰지 않아도 됩니다. 둘 이상이면 단계가 실패하고 하나를 지정하라고 알려 줍니다.
- 같은 이름이 스위치와 옆의 텍스트에 모두 있으면 스위치를 씁니다. Android에서는 텍스트에만 이름이 있는 경우가 많습니다. 설정 앱의 행처럼 어디를 눌러도 켜지고 꺼지는 행이면 행의 제목으로 스위치를 찾으므로 `turnOn: "Bold text"`처럼 쓸 수 있습니다. 단, 화면이 행의 제목을 알려 주어야 합니다. 텍스트 옆의 스위치를 직접 눌러야 하거나, 한 행에 스위치가 여러 개이거나, 같은 텍스트가 화면의 다른 곳에도 있으면 누르지 않고 실패합니다. 이때는 스위치를 `id`로, 또는 `role`과 `index`로 지정하세요.
- 켜짐이나 꺼짐을 알리지 않는 요소는 누르지 않고 실패합니다. 이 기능이 없는 이전 버전의 iOS·Android 에이전트는 꺼진 상태를 알리지 않으므로 `turnOff`가 스위치를 실제로 껐어도 실패합니다. Mac의 에이전트를 업데이트하세요.
- 이전 버전의 `tapflow`나 MCP 서버는 이 단계가 있는 플로우를 거부합니다. CI에서 쓰는 `tapflow`도 업데이트하세요.
- 스위치를 켜면 나타나는 설정처럼 화면의 다른 변화도 확인하려면 옆에 [`expect`](#expected-effects)를 둡니다. 실행의 셀렉터 기본 대기 시간까지 기다리고, 셀렉터의 `timeout`이 더 길면 그 시간까지 기다립니다.
- 스위치가 이미 원하는 상태이면 누르지 않으므로 `expect`도 확인하지 않습니다. 이때 단계 이름에는 `already on`이나 `already off` 뒤에 `expect not checked`가 붙습니다. 스위치를 눌렀는지와 관계없이 화면에 있어야 하는 요소는 다음 단계에서 `assertVisible`로 확인하세요.

```yaml
- turnOn: { id: "wifi" }
  expect:
    appear: [{ text: "사용 가능한 네트워크" }]
```

### 스위치 상태 확인 {#checking-a-switch}

스위치나 체크박스를 누르지 않고 상태만 확인하려면 `assertVisible`에 `checked`를 더합니다. 켜짐은 `true`, 꺼짐은 `false`입니다.

```yaml
- assertVisible: { id: "wifi", checked: true }
- assertVisible: { text: "Notifications", checked: false }
```

- 스위치나 체크박스를 찾는 방법은 `turnOn`과 같습니다. 셀렉터의 `timeout`이 지날 때까지 그 상태가 되지 않으면 실패합니다. 셀렉터가 여러 개에 매칭되면 하나만 남을 때까지 `timeout` 동안 화면을 다시 읽습니다.
- 화면이 막 바뀌었을 때는 앱이 저장된 값을 불러오기 전이라 스위치가 기본값으로 보일 수 있습니다. 그래서 화면이 바뀐 뒤 0.6초 동안, 계속 움직이는 화면이면 1.2초 동안 상태를 더 확인하고 통과합니다.
- 켜짐이나 꺼짐을 알리지 않는 요소는 `checked: false`로 확인해도 실패합니다. 일부만 선택된 체크박스는 Android에서는 꺼짐으로 읽히고 iOS에서는 상태를 알 수 없습니다.
- `assertNotVisible`에는 `checked`를 쓸 수 없습니다. 스위치가 꺼져 있는지 확인하려면 `assertVisible`에 `checked: false`를 쓰세요.
- 이전 버전의 `tapflow`나 MCP 서버는 여기에 `checked`를 쓴 플로우를 거부합니다. `turnOn`이 추가되기 전의 iOS·Android 에이전트는 꺼진 상태를 알리지 않으므로 `checked: false`가 항상 실패합니다. Mac의 에이전트를 업데이트하세요.

[`expect`](#expected-effects)에 쓰는 `checked`는 터치한 뒤의 상태를 그 단계 안에서 확인합니다.

### 좌표 탭 {#tapping-a-point}

UI 트리에 이름이 없는 곳(게임, 지도, 캔버스)은 셀렉터로 가리킬 수 없습니다. 그럴 때는 좌표를 줍니다. 좌표는 앱이 그리는 화면 기준 0~1이고 가로 화면이면 가로 화면 기준입니다.

```yaml
- tapOn: [0.42, 0.61]
- longPressOn: { on: [0.5, 0.5], durationMs: 1500 }
```

좌표 탭은 마지막 수단입니다. 요소가 나타날 때까지 기다리지 않고 UI 트리에 나오는 화면 요소들이 움직임을 멈출 때까지만(최대 3초) 기다립니다. 게임처럼 요소 하나 안에서 그려지는 움직임은 알아채지 못합니다. 화면 크기나 레이아웃이 바뀌면 다른 곳을 누릅니다. 모든 `swipe`, `until` 없는 `scroll`, 좌표로 하는 `longPressOn`과 `pinch` 앞에서도 똑같이 기다립니다. 그래서 움직이는 목록을 멈추려는 좌표 탭은 목록이 멈춘 뒤에 누릅니다. 셀렉터로 가리킬 수 있으면 셀렉터를 쓰고 좌표 탭 앞에는 그 화면이 떴는지 `assertVisible`로 확인하세요.

좌표는 그 지점에 무엇이 있는지 확인할 방법이 없어서 실행 결과에 `delivered`로 남습니다. 최상위에 `viewport`가 있으면 좌표 기반 단계가 있는 플로우는 크기가 다른 기기에서 첫 단계 전에 환경 실패(종료 코드 `2`)로 거부됩니다. 좌표 기반 단계는 좌표를 쓰는 `tapOn`, `longPressOn`, `pinch`와 `swipe`입니다. 기기를 세로로 들었든 가로로 들었든 같은 크기로 보고 크기를 보고할 수 없는 기기는 거부하지 않습니다. Flow Capture는 좌표 기반 단계가 있는 플로우에 Verify를 실행한 기기의 크기를 적습니다.

```yaml
viewport: { width: 402, height: 874 }
steps:
  - launchApp
  - tapOn: [0.42, 0.61]
```

### 탭이 닿는 곳 {#where-a-touch-lands}

`tapOn`, `turnOn`, `turnOff`, `longPressOn`, 셀렉터로 가리킨 `pinch`는 요소 프레임의 중심을 바로 누르지 않습니다. 먼저 기기에 그 요소의 어디를 누르면 터치가 그 요소에 닿는지 묻고 그 지점을 누릅니다. 탭 바나 떠 있는 버튼, 반투명 막이 요소 일부를 덮으면 보이는 부분을 누릅니다. 두 번 연달아 같은 지점이 나와야 누르므로 스크롤이 멈추는 중인 목록은 멈출 때까지 기다립니다.

- 요소 전체가 터치를 받는 다른 요소에 덮여 있으면 셀렉터 `timeout`까지 다시 확인하다가 `is covered by …: a touch on it would land on that instead`로 실패합니다.
- 요소가 화면 밖에 있거나 계속 움직이면 그 이유로 실패합니다.
- 시스템 알림 아래의 앱 요소는 알림이 닫힐 때까지 알림에 가려진 것으로 봅니다.
- iOS는 XCUITest의 판정을, Android는 접근성 트리의 그리기 순서를 씁니다. Android에서 터치를 받는다고 표시되지 않은 요소만 덮고 있으면 기기가 판정하지 못합니다.
- 기기가 판정하지 못하면(이전 버전 에이전트나 릴레이 포함) 예전처럼 중심을 누르고 그 단계를 `unchecked`로 남깁니다. `tapflow flow run`은 통과한 플로우에도 `! 1 touch not checked to land on its element`로 시작하는 줄로 알리고 [플로우 실행 기록 (Flow Runs)](/ko/automation/runs)과 Verify도 같은 내용을 보여 줍니다.

접근성 정보가 없는 오버레이는 어느 플랫폼에서도 이 판정에 잡히지 않습니다. 접근성 요소가 아닌 UIView로 만든 반투명 막이 그런 예입니다. 그 막이 탭을 가로채도 탭은 닿은 것으로 판정됩니다. 화면이 단계에서 기대한 대로 바뀌지 않으므로 아래의 [터치 뒤 화면 확인](#expected-effects)으로 이런 탭을 잡을 수 있습니다. 터치를 막는 오버레이에 접근성 식별자를 붙이면 기기가 무엇을 덮는지 판정할 수 있습니다.

요소를 누르기 전에는 화면을 읽어서 본 마지막 변화 뒤 0.6초가 지날 때까지 기다리므로 화면 전환 뒤에 플로우에서 따로 기다릴 필요가 없습니다. iOS와 Android 모두 같습니다. iOS는 새 화면이 밀려 들어오는 동안 터치를 무시하지만 UI 트리에는 새 화면의 최종 위치가 이미 나오기 때문입니다. 기다리지 않으면 터치는 전달되고 요소에 닿았다고 보고되지만 아무 일도 일어나지 않습니다.

- 다음 경우에 화면이 바뀐 것으로 봅니다. 앞 단계가 기기에 동작을 보낸 뒤 화면이 달라졌을 때, 결과를 읽지 않는 단계(`pressButton: back`, 키, `openUrl`)를 실행했을 때, 화면을 읽었을 때 아직 움직이고 있었을 때입니다.
- 바뀌지 않은 화면을 누를 때는 기다리지 않습니다. 실행의 첫 터치도 실행 중에 화면이 움직이는 것을 읽지 않았다면 기다리지 않습니다. MCP의 `tap`이나 `run_flow`는 AI 에이전트가 그 기기에서 직전에 한 동작(`tap`, `run_flow`, 입력이나 앱 실행)을 기준으로 셉니다.
- Android 에뮬레이터에서는 애니메이션 없이 화면이 바뀐 뒤의 탭이 약 0.3초 더 걸립니다. 새 액티비티는 전환이 끝난 뒤에야 트리에 나오므로 시간이 더 들지 않습니다.
- 좌표를 누를 때는 이 대기를 하지 않고 대신 화면이 멈출 때까지 기다립니다([좌표 탭](#tapping-a-point)).

### 터치 뒤 화면 확인 (`expect`) {#expected-effects}

탭이 다른 곳에 닿았거나 보이지 않는 막이 탭을 가로채면 탭은 보냈어도 화면은 바뀌지 않습니다. `tapOn`, `turnOn`, `turnOff`, `longPressOn` 옆에 `expect`를 두면 탭한 뒤 화면이 그렇게 바뀌는지 확인합니다.

```yaml
- tapOn: "저장"
  expect:
    appear:
      - { text: "저장됨", role: text }
    gone:
      - { id: "save.button" }
- tapOn: { id: "wifi" }
  expect:
    appear: [{ id: "wifi", checked: true }]
```

- `appear`의 요소는 모두 나타나야 하고 `gone`의 요소는 하나도 남지 않아야 합니다. 실행의 셀렉터 기본 대기 시간(`--timeout`, 기본 10초. `turnOn`과 `turnOff`는 셀렉터의 `timeout`이 더 길면 그 시간) 동안 화면을 다시 읽다가 조건을 만족하지 못하면 무엇이 빠졌는지 알리고 단계는 제품 실패로 처리됩니다. 그동안 화면을 한 번도 읽지 못했다면 환경 실패로 처리됩니다. 실행 상세에는 빠진 요소가 모두 나옵니다. 저절로 바뀌는 요소라면 지울 줄이, 숫자만 바뀌는 요소라면 바꿔 넣을 줄이 함께 나옵니다([실행 상세](/ko/automation/runs#run-detail)).
- 탭하기 전 화면이 이미 그 모습이었다면 실패합니다. 탭이 무언가를 했다는 근거가 없기 때문입니다. 앞선 실행이 남긴 데이터 때문에 통과하는 일을 막습니다.
- 요소는 `id`나 `text` 중 하나로 가리키고 `role`, `checked`(스위치·체크박스가 켜짐), `selected`로 좁힙니다. `text`는 라벨과 정확히 같아야 합니다.
- `appear`에 있고 `text`가 있는 요소에 `ignoreNumbers: true`를 붙이면 그 텍스트의 숫자 자리에 어떤 숫자가 와도 맞습니다. 대신 터치 뒤에는 그런 텍스트 하나가 글자 그대로 터치 전보다 많은 요소에 보여야 합니다. `Cart 4`가 `Cart 5`가 되면 통과하고 `Cart 4`가 그대로면 실패합니다. 서버에 쌓이는 개수처럼 실행마다 다른 숫자에 쓰세요. `id`가 없는 요소는 그동안 같은 모양의 다른 텍스트가 저절로 바뀌어도 통과할 수 있습니다. 캐러셀의 `Step 2 of 5`가 그런 예입니다. 좌표로 터치하는 단계에서 터치 전 화면을 읽지 못했다면 환경 실패로 처리됩니다.
- Flow Capture는 Match에서 재생할 때와 Verify에서 실행할 때 두 번 모두 본 변화만 `expect`로 적습니다. 몇 분 간격으로 두 번 보면 저절로 바뀌는 숫자는 대개 다르게 보이기 때문입니다. Match가 지켜보지 못한 탭은 Verify가 본 변화를 그대로 적습니다. 다이얼로그가 넣은 탭, 그리고 Match가 도중에 멈췄다면 그 뒤의 탭이 그렇습니다.
- 입력 칸, 비밀번호 칸, 화면 키보드, 키보드에 완전히 가려진 요소와 때로는 키보드 바로 위의 요소, 시크릿 값이 들어간 라벨은 쓰지 않습니다. 저절로 바뀌는 텍스트도 쓰지 않습니다. 시각, 날짜, 네 자리 이상의 숫자, "3분 전"·"250ms" 같은 시간, 식별자 없이 숫자만 있는 라벨, 탭으로 숫자만 바뀐 "41 items" 같은 개수, 화면이 자리 잡은 뒤 1.5초 사이에 숫자가 바뀐 텍스트가 여기에 해당합니다. 아이콘 폰트로 그린 아이콘(다른 폰트에서는 네모로 보임)이나 폭 없는 공백처럼 아무것도 보이지 않는 텍스트도 쓰지 않습니다. 그런 요소는 식별자가 있으면 식별자로 적습니다. `appear`와 `gone`에 각각 4개까지 적고, 식별자가 있는 요소와 화면 위쪽 요소를 먼저 고릅니다.
- `expect`가 없으면 러너는 터치한 뒤 화면이 어떻게 바뀌었는지 확인하지 않습니다. 직접 쓴 플로우는 계속 `assertVisible`로 결과를 확인할 수 있습니다.
- `expect`가 있는 플로우는 이 기능 이전의 `tapflow`가, `ignoreNumbers`가 있는 플로우는 이 키 이전의 `tapflow`가 읽지 못합니다. CI에서 쓰는 `tapflow`도 업데이트하세요.

### 필드 값 확인 {#checking-a-field}

`assertField`는 포커스된 입력 필드에 든 값을 확인합니다. UI 트리에는 필드의 텍스트가 가려지거나 잘려 나오므로 값을 필드에서 직접 읽습니다(iOS, Android 모두). `inputText` 뒤에 쓰거나, 입력하는 동안 형식을 바꾸는 전화번호처럼 앱이 값을 채우거나 바꾸는 곳에 씁니다.

```yaml
- tapOn: { id: "phone" }
- inputText: "5551234567"
- assertField: "(555) 123-4567"
- assertField: { value: "123", exact: false, id: "phone", timeout: 5 }
```

- 기본은 대소문자까지 값 전체가 같아야 합니다. `exact: false`를 쓰면 값을 포함할 때 통과하며 이때 값은 비워 둘 수 없습니다.
- `id`를 쓰면 포커스된 필드의 식별자가 그 값이어야 합니다.
- 입력한 키는 보낸 뒤 조금 지나서 필드에 들어가므로 값이 맞거나 실행의 기본 셀렉터 대기 시간(`--timeout`)이 끝날 때까지 필드를 다시 읽습니다. 한 단계의 대기 시간은 `timeout`(초)으로 정합니다.
- 보안 입력 필드는 값이 기기 밖으로 나오지 않으므로 단계가 바로 실패합니다. 이때는 필드에 입력한 결과를 확인하세요.
- 웹 뷰나 커스텀 입력처럼 기기가 포커스된 텍스트 입력으로 알리지 않는 필드는 포커스된 필드가 없는 것으로 읽히고 대기 시간이 끝나면 단계가 실패합니다.
- 실패해도 필드의 값은 출력하지 않습니다. 필드에는 플로우가 입력하지 않은 텍스트가 있을 수 있고, 실패 내용은 실행 기록과 CI 로그에 남기 때문입니다. 대신 값과 어떻게 다른지를 알립니다. 필드가 비었는지, 값의 앞부분만 들었는지, 대소문자만 다른지, 글자가 더 있는지를 알리고, 어느 경우도 아니면 필드 값의 길이만 알립니다. 포커스된 필드의 식별자가 다르거나, 포커스된 필드가 없거나, 앱이 포그라운드에 없으면 그렇다고 알립니다.
- `tapflow` CLI, 릴레이, 기기의 에이전트가 필드를 읽지 못할 만큼 오래되었으면 앱이 아니라 환경의 실패로 처리합니다([종료 코드](#exit-codes)).

### 시크릿 {#secrets}

비밀번호처럼 플로우 파일에 적으면 안 되는 값은 이름으로 입력합니다.

```yaml
- tapOn: { id: "password" }
- inputText: { secret: PASSWORD }
```

`tapflow flow run`을 실행할 때 `--secret`에 시크릿 이름을 넘기면 러너가 같은 이름의 환경 변수에서 값을 읽습니다.

```sh
PASSWORD=hunter2 tapflow flow run .tapflow/flows/login.yaml --secret PASSWORD
```

- `--secret`으로 넘긴 이름만 읽습니다. 환경 변수에는 릴레이 토큰 같은 다른 비밀도 있으므로 플로우 파일만 바꿔서 그 값을 화면에 입력할 수는 없습니다.
- 값은 실행 기록, JUnit 리포트, 단계 이름 어디에도 남지 않습니다. 단계 이름은 `inputText(secret PASSWORD)`처럼 이름만 보입니다.
- 넘기지 않은 시크릿을 쓰는 플로우가 있으면 기기를 고르기 전에 환경 오류로 멈춥니다. `--secret`에 적은 환경 변수가 없거나 비어 있어도 실행이 시작되지 않습니다. CI에서 등록하지 않은 시크릿은 빈 값으로 들어오기 때문입니다.
- MCP의 `run_flow`로 실행하면 시크릿을 받지 않으므로 이 단계가 있는 플로우는 실행되지 않습니다.

### 핀치 {#pinch}

`pinch`는 중심 양쪽에 두 손가락을 놓고 손가락 사이 간격을 `scale`배로 바꿉니다. `scale`이 1보다 크면 손가락을 벌려 확대하고 1보다 작으면 모아서 축소합니다. `scale`은 0.1 이상 10 이하이며 1은 받지 않습니다.

```yaml
- pinch: { on: "지도", scale: 2 }              # 요소 중심에서 확대
- pinch: { on: [0.5, 0.4], scale: 0.5 }        # 지점(0~1)을 중심으로 축소
- pinch: { on: "사진", scale: 3, durationMs: 800 }
```

`on`에는 셀렉터나 지점을 씁니다. 지도나 캔버스처럼 UI 트리에 가리킬 요소가 없는 화면에서는 지점을 씁니다. 동작 시간은 기본 500ms, 최대 60000ms입니다.

`scale`은 정확히 지키고 손가락 간격을 화면에 맞춥니다. 손가락은 여유가 더 많은 축으로 벌어지고 화면 밖으로 나가지 않습니다. 중심이 모서리에 너무 가까워 가장 좁은 간격도 들어가지 않으면 단계가 실패하고 그 이유를 알려 줍니다.

gRPC나 scrcpy 포인터 채널 없이 adb fallback으로 스트리밍하는 Android 기기는 핀치를 할 수 없습니다. 이때 단계는 앱의 실패가 아니라 환경 실패로 끝납니다. 실행은 종료 코드 2로 끝나고 다른 플로우가 앱에서 실패했다면 1로 끝납니다.

### 하드웨어 버튼 {#hardware-buttons}

`pressButton`은 버튼 이름을 받습니다.

| 이름 | iOS | Android |
|------|-----|---------|
| `home` | 지원 | 지원 |
| `lock`, `power` | 기기에 전원 버튼이 있을 때 | 지원(전원 키) |
| `volume_up`, `volume_down` | 기기에 볼륨 버튼이 있을 때 | 지원 |
| `back`, `recent_apps` | 미지원 | 지원 |

iOS에서는 기기 프레임이 선언한 다른 버튼도 이름으로 누를 수 있습니다(예: `action`).

기기에 없는 버튼을 누르는 플로우는 첫 단계 전에 실패합니다. 그대로 진행하면 한 단계 뒤 어서션에서 실패하는데 그 실패 메시지로는 원인을 알 수 없기 때문입니다. `flow run`이 기기를 고르기 전에 플랫폼을 알 수 있으면(`--build`의 빌드, 또는 `--parallel`과 함께 쓴 `--platform`), 그 플로우를 위해 기기를 부팅하지 않고 바로 실패시키며 나머지 플로우는 계속 실행합니다. iOS의 `lock`처럼 기기에 따라 다른 버튼은 첫 단계 전에 그 기기를 기준으로 확인합니다. 어느 쪽이든 앱을 테스트하지 못한 것이므로 환경 실패입니다. 실행은 종료 코드 2로 끝나고 다른 플로우가 앱에서 실패했다면 1로 끝납니다. iOS에서는 `back` 대신 앱의 뒤로 가기 버튼을 `tapOn`으로 누르거나 플로우에 태그를 달아 그 버튼이 있는 플랫폼에서만 실행하세요.

### 화면 방향과 접힘 상태 {#orientation-and-posture}

`setOrientation`은 기기를 세로(`portrait`)나 가로(`landscape`)로 돌립니다. `setPosture`는 폴더블 기기를 접거나(`folded`) 펼칩니다(`unfolded`).

```yaml
- setOrientation: landscape
- assertVisible: "가로 레이아웃"
- setOrientation: portrait
- setPosture: folded
- setPosture: unfolded
```

두 단계 모두 기기가 요청한 상태가 됐다고 알릴 때까지 기다립니다. 이미 그 상태면 아무것도 보내지 않습니다. 셀렉터 기본 대기 시간(`--timeout`, 기본 10초) 안에 알림이 오지 않으면 환경 실패로 끝납니다.

`landscape`를 주면 두 가로 방향 중 기기가 고른 쪽으로 돌아갑니다. 세로로 고정된 앱은 기기를 돌려도 세로로 그려지므로 회전한 뒤의 화면은 `assertVisible`로 확인하세요. 회전한 뒤에도 셀렉터와 좌표는 앱이 그려진 화면을 기준으로 합니다. 좌표만 받는 단계(`swipe`, `scroll`, 지점을 준 `pinch`)는 마지막으로 읽은 UI 트리에서 앱의 방향을 가져옵니다. 그래서 플로우가 도는 중에 대시보드에서 기기를 돌리면 다음 트리를 읽을 때까지 이 단계들이 이전 방향을 기준으로 놓입니다.

Android 15 이상의 폴더블은 접을 때 "Swipe up to continue" 잠금 화면을 띄웁니다. 에이전트가 이 화면을 걷어 내므로 접은 뒤의 단계는 앱을 봅니다. 접기 전부터 잠겨 있던 기기와 PIN, 패턴, 비밀번호 잠금이 걸린 기기는 그대로 두므로 플로우를 돌릴 기기에는 보안 잠금을 설정하지 마세요.

기기가 할 수 없는 단계는 환경 실패로 끝납니다. `setPosture`는 접히지 않는 기기에서 이렇게 끝납니다. `setOrientation`은 어느 방향으로 들려 있는지 알리지 않는 기기에서 이렇게 끝나는데 패널이 여러 개인 iOS 기기와 gRPC 없이 scrcpy로 스트리밍하는 Android 기기가 여기에 해당합니다. `--parallel`에서는 이 실패로 워커가 기기를 떠나지 않습니다. 다른 플로우는 그 기기에서 문제없이 돌기 때문입니다.

### 오프라인 동작 확인 {#going-offline}

`setNetwork`로 기기를 오프라인(`offline`)으로 전환하고 다시 온라인(`online`)으로 복구할 수 있습니다. 오프라인 배너, 요청 실패, 재시도를 플로우에서 확인할 때 사용하세요.

```yaml
- tapOn: "업로드"
- setNetwork: offline
- assertVisible: "업로드 실패"
- setNetwork: online
- tapOn: "다시 시도"
- assertVisible: { text: "업로드 완료", timeout: 20 }
```

이 단계는 기기가 바뀌었다고 알릴 때까지 기다립니다. 앱이 보내던 요청은 1초 안팎에 실패하므로 작은 파일은 끊기기 전에 업로드가 끝날 수 있습니다. 끊는 시점에도 업로드가 진행 중일 만큼 큰 파일을 사용하세요.

연결이 없을 때 앱이 어떻게 시작되는지 확인하려면 먼저 오프라인으로 전환한 뒤 앱을 초기화하고 실행하세요. `clearState`는 앱을 종료하는 역할도 합니다. 이 단계가 없으면 `launchApp`은 실행 중인 앱을 앞으로 가져오기만 합니다([상태 초기화](#상태-초기화)).

```yaml
- setNetwork: offline
- clearState
- launchApp
- assertVisible: "연결 없음"
```

iOS의 WebView 화면도 이 방법으로 확인하세요. 이미 열려 있는 WebView는 기존 연결을 유지하므로 오프라인에서도 요청이 성공할 수 있습니다([네트워크 제어의 제한 사항](/ko/testing/network-control#limits)).

**`tapflow flow run`은 플로우가 끝나면 기기를 다시 온라인으로 전환합니다.** 플로우가 통과하든 실패하든 마찬가지여서 다음 플로우가 오프라인에서 시작하지 않습니다. 온라인으로 전환하지 못해도 그 플로우의 결과는 바뀌지 않지만 그 기기에서는 플로우를 더 실행하지 않습니다. 실행할 기기가 없어 남은 플로우는 실행되지 않은 것으로 집계됩니다. 이때 실행은 종료 코드 2로 끝나고 앱에서 실패한 플로우가 있으면 1로 끝납니다. 실행을 취소하면 tapflow는 기기에 온라인 전환을 요청하고 응답을 기다리지 않은 채 종료합니다. MCP 서버의 `run_flow`는 네트워크를 플로우 실행 전 상태로 되돌립니다.

iOS에서 `setNetwork: offline`을 사용하려면 두 가지가 필요합니다.

- CI용 Mac을 포함해 플로우를 실행하는 모든 Mac에 [네트워크 확장](/ko/operate/network-extension)을 설치해야 합니다.
- 플로우가 이 단계보다 앞에서, 또는 바로 뒤에서 `launchApp`으로 앱을 실행해야 합니다. 사이에는 `clearState`, `setOrientation`, `setPosture`만 올 수 있습니다. tapflow는 자신이 실행한 앱만 오프라인으로 전환할 수 있습니다.

둘 중 하나가 없거나, 플랫폼과 관계없이 기기가 전환을 확인해 주지 않으면 이 단계는 환경 실패로 끝납니다. iOS에서는 오프라인이던 기기가 스스로 온라인으로 돌아온 경우에도 플로우가 환경 실패로 끝납니다. 그동안 확인한 결과를 믿을 수 없기 때문입니다.

### 상태 초기화

`clearState`는 앱 데이터를 초기화해 매 실행이 같은 시작 상태에서 출발하도록 합니다. Android에서는 `pm clear`, iOS에서는 앱 데이터 컨테이너를 비우는 방식으로 동작하며 설치된 앱 바이너리는 그대로 유지되므로 `clearState` 다음에 `launchApp`을 이어 쓸 수 있습니다.

`tapflow flow run`은 `--no-reset`을 넘기지 않으면 첫 플로우를 시작하기 전에 기기를 한 번 초기화해 이전 실행이 앱에 남긴 상태를 지웁니다. 두 번째 플로우부터는 플로우 사이에 초기화하지 않습니다. iOS에서는 시뮬레이터에 있는 모든 앱의 키체인과 개인정보 보호 권한도 초기화합니다. 초기화에 실패하거나 에이전트 또는 릴레이가 초기화하기에 너무 오래된 버전이면 이를 알리고 실행을 계속합니다. 플랫폼별로 초기화하는 항목과 빌드를 포함하는 시점은 [`tapflow flow run`](/ko/reference/cli#tapflow-flow-run)에 있습니다. 플로우 안에서 단계 사이에 앱을 초기화할 때는 여전히 `clearState`를 씁니다.

`launchApp`은 앱이 이미 실행 중이면 앱을 새로 시작하지 않고 마지막 화면을 그대로 앞으로 가져옵니다. 이때 앞선 실행이나 수동 테스트가 남긴 화면에서 플로우가 시작될 수 있으므로 앱의 첫 화면에서 시작해야 하는 플로우는 `launchApp` 앞에 `clearState`를 둡니다. `clearState`는 데이터를 지우기 전에 앱을 종료합니다.

재시작해도 로그인이 유지되는지 확인할 때처럼 플로우 중간에 데이터를 남긴 채 앱을 다시 시작하려면 `launchApp: { restart: true }`를 사용하세요. [실행 인자](#launch-arguments)를 넘길 때도 앱을 종료한 뒤 새로 시작합니다. `restart`를 쓰려면 이 옵션을 지원하는 릴레이와 에이전트가 필요합니다. 이전 버전에서는 이 단계가 환경 실패로 끝납니다.

```yaml
# 최상위 appId를 사용
- clearState

# 다른 번들을 명시
- clearState: com.other.app

# 데이터를 남긴 채 앱을 다시 시작
- launchApp: { restart: true }
```

### 실행 인자 {#launch-arguments}

`launchApp`에 `arguments`를 넘기면 앱을 실행할 때 인자를 함께 전달할 수 있습니다. Firebase DebugView처럼 실행 인자로만 켜지는 디버그 옵션이나 스테이징 서버 주소 같은 앱 자체 플래그를 빌드를 새로 만들지 않고 바꿀 수 있습니다.

```yaml
- launchApp:
    arguments:
      FIRDebugEnabled: true
      apiHost: staging.example.com
      AppleLanguages: [en]
    env:
      API_TOKEN: secret-value
```

| 키 | 값 | iOS | Android |
|----|----|-----|---------|
| `arguments` | 문자열, 정수, `true`/`false`, 문자열 목록 | bundle ID 뒤에 `-키 값`으로 붙습니다. 앱은 `UserDefaults`와 `ProcessInfo.arguments`로 읽습니다 | intent extra로 넘어갑니다. 앱은 `getIntent().getExtras()`로 읽어야 합니다 |
| `env` | 문자열 | 앱 프로세스의 환경 변수가 됩니다 | 지원하지 않습니다. 넘기면 단계가 실패합니다 |

- 인자나 환경 변수를 넘기면 앱이 이미 실행 중이어도 종료한 뒤 새로 실행합니다. 이미 떠 있는 앱은 실행 인자를 다시 읽지 않기 때문입니다.
- Android에서는 값의 타입이 extra 타입을 정합니다. 정수는 int(범위를 넘으면 long), `true`/`false`는 boolean, 목록은 문자열 배열입니다. 앱이 문자열로 읽어야 하는 숫자는 `port: "8080"`처럼 따옴표로 감싸세요. iOS에서는 모든 값이 문자열로 들어갑니다.
- 소수는 받지 않습니다. 오래된 Android 이미지에는 double extra가 없기 때문입니다. 소수가 필요하면 따옴표로 감싸 문자열로 넘기세요.
- 키는 iOS에서 붙는 `-` 없이 씁니다. `-FIRDebugEnabled`처럼 쓰면 플로우를 불러올 때 거부됩니다.
- 실행 기록과 실패 메시지에는 `arguments` 값이 그대로 보이지만 `env` 값은 `***`로 가려집니다. iOS에서 토큰처럼 기록에 남기고 싶지 않은 값은 `env`로 넘기세요. 플로우 파일에는 적은 그대로 남습니다.
- tapflow가 쓰는 환경 변수 이름(`DYLD_`, `TAPFLOW_`, `SIMULATOR_`로 시작하는 이름, `HOME`, `TMPDIR` 등)은 쓸 수 없습니다.
- 서드파티 SDK의 디버그 옵션은 플랫폼마다 켜는 방법이 다릅니다. 예를 들어 Firebase DebugView는 iOS에서는 `FIRDebugEnabled: true`로 켜지지만 Android에서는 intent extra로 켜지지 않고 기기에서 `adb shell setprop debug.firebase.analytics.app <패키지>`를 실행해야 합니다.
- 릴레이와 실행 기기의 에이전트가 모두 실행 인자를 지원하는 버전이어야 합니다. 둘 중 하나라도 이전 버전이면 인자 없이 실행하지 않고 단계가 실패합니다.
- 릴레이가 `tapflow.config.json`의 [실행 기본값](/ko/reference/configuration#launch-defaults)을 함께 넘길 수 있습니다. 단계와 기본값에 같은 키가 있으면 단계의 값을 씁니다. 실행 기록에는 적용된 기본값의 키가 단계의 인자 뒤에 붙습니다. 값은 남지 않습니다. 예: `launchApp(apiHost="staging.example.com"; config: FIRDebugEnabled, env API_TOKEN)`.

## 실행

```sh
tapflow flow run .tapflow/flows/login-smoke.yaml --build 42
```

`--build`에는 릴레이에 업로드한 빌드의 ID를 넘깁니다. [`tapflow build upload`](/ko/reference/cli#tapflow-build-upload)는 빌드를 업로드하고 ID를 출력합니다. 이미 올라온 빌드를 쓰려면 [`tapflow build latest`](/ko/reference/cli#tapflow-build-latest)로 가장 최근 빌드의 ID를 확인하세요. 빌드 업로드부터 플로우 실행까지 하는 CI 잡은 [CI에서 플로우 실행](/ko/automation/ci)을 참고하세요. `launchApp` 단계가 있는 플로우에는 빌드 ID가 필요합니다. 여러 파일을 한 번에 넘길 수 있습니다.

```sh
tapflow flow run .tapflow/flows/login.yaml .tapflow/flows/checkout.yaml --build 42
```

실행할 기기는 `--device`로 정하고 `--junit`으로 JUnit 리포트를 남깁니다. 모든 옵션과 기본값은 [CLI 레퍼런스](/ko/reference/cli#tapflow-flow-run)에 있습니다.

`launchApp` 단계에는 빌드를 적지 않고 `--build`로 지정한 빌드를 실행합니다. 덕분에 플로우 파일에 빌드 ID를 하드코딩하지 않아도 되고 CI 실행마다 새 빌드에 그대로 재사용할 수 있습니다.

실행을 시작하면 러너가 `watch this run:` 줄에 대시보드 링크를 출력합니다. 링크를 열면 플로우가 기기를 조작하는 모습을 실시간으로 지켜볼 수 있고 실행이 끝나면 지켜보기도 끝납니다. CI 환경에서는 링크에 릴레이 주소가 드러나 공개 저장소의 로그에 남으므로 출력하지 않습니다(`CI` 환경 변수, Jenkins의 `JENKINS_URL`, Azure Pipelines의 `TF_BUILD`로 판단합니다). `--parallel`로 실행하면 대신 기기마다 `watch <device name>:` 줄을 하나씩 출력합니다. 링크 주소가 정해지는 방식과 지켜볼 수 있는 사람은 [MCP 서버](/ko/ai-agents/mcp-server#watch-the-device)와 같고 여기서는 `TAPFLOW_RELAY_URL` 대신 `--relay` 주소를 씁니다.

### 실행할 플로우 고르기 {#choosing-flows}

넘긴 플로우 파일 가운데 이번 실행에 맞지 않는 플로우는 실행하지 않고 건너뜁니다. 건너뛰는 경우는 두 가지입니다.

- **다른 앱의 플로우**: `--build`와 API 유형 토큰(`view, builds:write`)을 쓰면 각 플로우의 `appId`를 그 빌드의 bundle ID와 비교합니다. 다르면 `– login (skipped: flow is for com.example.app, build 42 is com.example.app.debug)`처럼 두 ID를 출력하고 건너뜁니다. 여러 앱의 플로우가 섞인 디렉터리를 넘겨도 빌드에 맞는 플로우만 실행합니다. `appId`가 없는 플로우는 어느 빌드에서나 실행합니다.
- **태그에 걸러진 플로우**: `--include-tags smoke,login`은 두 태그 중 하나라도 있는 플로우만 실행합니다. `--exclude-tags flaky`는 그 태그가 있는 플로우를 건너뛰고 두 옵션이 겹치면 `--exclude-tags`가 이깁니다.

건너뛴 플로우는 실패로 세지 않고 마지막 줄에 `1/1 flows passed, 1 skipped`처럼 따로 셉니다. 실행된 플로우가 하나도 없으면 아무것도 테스트하지 않은 실행이 통과로 보이지 않도록 기기를 고르기 전에 종료 코드 `2`로 멈춥니다. API 유형 토큰(`view, builds:write`)을 쓸 때 빌드 ID가 릴레이에 없으면 같은 방식으로 멈춥니다. 다른 토큰을 쓰거나 토큰이 없으면 릴레이가 빌드의 존재 여부를 알릴 수 없으므로 설치에 실패할 때까지 실행을 계속합니다. `--no-install`을 넘기면 설치하지 않으므로 대신 첫 `launchApp` 단계가 실패합니다. 이때 `launchApp` 단계가 없는 플로우는 기기에 있는 앱으로 실행되며, 빌드가 있는지는 아무것도 확인하지 않습니다.

토큰이 없거나 `view` 토큰을 쓰면 릴레이가 빌드의 앱을 알릴 수 없습니다. 이때 러너는 `appId`를 이유로 플로우를 건너뛰지 않고 `appId`가 있는 플로우에 대해서는 `app check skipped` 줄을 출력합니다. 태그는 그대로 적용합니다. 디버그 빌드처럼 bundle ID에 접미사가 붙는 빌드(`com.example.app.debug`)에서 플로우를 실행한다면 `appId`를 그 빌드의 bundle ID(`com.example.app.debug`)로 맞추세요. `appId`를 지우면 그 플로우는 이 확인을 거치지 않고, 인자 없는 `clearState`가 있는 플로우에는 `appId`가 필요합니다.

### 실행 기록 {#run-records}

기록을 쓸 수 있는 토큰으로 실행하면 러너가 실행 결과를 릴레이에 기록합니다. 플로우별 성공·실패·건너뜀과 건너뛴 이유, 단계, 각 플로우가 실패하거나 끝난 화면의 스크린샷, 실행한 기기와 그 기기에서 초기화한 항목, `--build`로 준 빌드가 남고 CI에서는 제공자와 브랜치, 커밋, CI 실행 링크도 함께 남습니다. 릴레이가 기록을 만들었으면 실행이 끝날 때 `recorded as run` 줄에 실행 ID를 출력하고 CI가 아니거나 [`--dashboard-url`](/ko/automation/ci#run-link)을 지정했으면 그 실행의 대시보드 링크도 함께 출력합니다. 기록은 대시보드의 [플로우 실행 기록 (Flow Runs)](/ko/automation/runs) 페이지에서 봅니다.

- 기록은 실행 결과와 종료 코드를 바꾸지 않습니다. 릴레이가 응답하지 않거나 기록을 거부하면 경고를 한 줄 출력하고 그 실행의 나머지는 기록하지 않습니다. 스크린샷을 릴레이가 받지 못하면(예: 5MB 초과) 따로 경고하고 나머지는 계속 기록합니다. 실행이 끝난 뒤 기록을 마저 보내는 데 최대 10초를 기다립니다. 통과한 플로우의 끝난 화면을 캡처하느라 다음 플로우를 시작하기 전에 스크린샷 한 장만큼, 최대 5초가 걸립니다.
- 기록하는 동안 러너는 플로우마다 영상도 함께 보냅니다. 러너가 이미 받고 있는 기기 화면 스트림을 잘라서 보내므로 플로우 실행이 영상 전송을 기다리지 않습니다. iOS에서는 에이전트에 H.264 스트림을 요청하고 에이전트가 JPEG로 보내도록 설정되어 있으면(`TAPFLOW_IOS_CODEC=jpeg`) 영상을 남기지 않습니다. 영상을 보내지 못하면 경고를 한 줄 출력하고 기록은 그대로 이어집니다. 실행이 끝나면 기록을 먼저 보내고 10초 가운데 남은 시간 안에서 영상을 마저 보냅니다.
- 기록하려면 토큰에 `builds:write` 스코프가 있어야 하고 토큰 주인이 Viewer가 아니어야 합니다. API 유형 토큰이면 됩니다.
- 토큰 없이 실행하면 기록하지 않고 한 줄로 알립니다. 토큰 없는 실행은 같은 머신의 릴레이에서만 받습니다.
- 기록과 영상의 보관 기간은 플로우 실행 기록 페이지의 [기록 남기기](/ko/automation/runs#recording)을 참고하세요.

### 종료 코드 {#exit-codes}

<a id="종료-코드"></a>

CI가 실행 결과를 구분할 수 있도록 종료 코드를 정해 두었습니다.

| 코드 | 의미 |
|------|------|
| `0` | 최소 한 플로우가 실행되었고 실행된 플로우가 모두 통과. [재시도](#retries)에서 통과한 플로우도 포함 |
| `1` | 하나 이상의 제품 실패. 제품과 환경 실패가 섞인 실행도 포함. `--fail-on-flaky`를 지정했다면 다른 실패와 관계없이 재시도에서만 통과한 플로우가 있는 실행도 포함 |
| `2` | 실행 전 환경·설정 오류, 모든 실패 플로우가 환경 문제인 경우, 또는 제품 실패 없이 아무 기기도 실행하지 못한 플로우가 남은 경우 |
| `130` | `SIGINT`로 취소됨(Ctrl+C, GitHub Actions 잡 취소) |
| `143` | `SIGTERM`으로 취소됨(`kill`의 기본 신호) |

제품 실패(`1`)와 인프라 문제(`2`)는 CI 대시보드에서 다르게 다뤄야 합니다. 두 종류가 함께 발생하면 회귀를 인프라 문제에 가리지 않도록 `1`을 반환합니다.

플로우를 실행하는 중에 취소된 실행은 세션 연결을 해제하고 기록이 있으면 취소됐다고 남긴 뒤 종료합니다. 신호를 한 번 더 보내면 기다리지 않고 바로 종료합니다.

### 단계가 실패했을 때 {#failed-steps}

실패한 플로우는 실패 시점의 스크린샷을 `.tapflow/artifacts/`에 남깁니다. 경로는 `--artifacts`로 바꿀 수 있습니다. `--junit`을 주면 각 플로우가 하나의 `testcase`로 기록되고 건너뛴 플로우는 `<skipped>`가 붙은 `testcase`가 됩니다.

실패한 단계의 메시지 아래에는 그때 기기를 실행하는 컴퓨터가 얼마나 바빴는지 나옵니다. 예를 들면 `host CPU 96% · screen read 4 times, slowest 3.4 s`입니다. 앞부분은 그 컴퓨터의 CPU 사용률로, 에이전트가 5초마다 보고하는 값 중 마지막 값입니다. 뒷부분은 그 단계가 화면을 읽은 횟수와 가장 느렸던 읽기에 걸린 시간입니다. CPU 사용률이 높다면 컴퓨터가 바빠서 단계가 제시간에 끝나지 못했을 수 있으니, 앱의 버그를 찾기 전에 플로우를 다시 실행해 보세요. CPU 사용률은 낮은데 읽기가 느렸다면 앱이 응답하지 않았을 수 있습니다. 화면을 읽으려면 앱의 응답을 기다려야 하기 때문입니다. 이 줄은 플로우의 결과나 종료 코드를 바꾸지 않습니다. 알 수 없는 값은 빼고 보여 줍니다. [실행 기록](#run-records)에도 같은 줄이 남습니다.

### 실패한 플로우 재시도 {#retries}

flaky 플로우는 앱이 그대로인데도 어떤 때는 실패하고 어떤 때는 통과합니다. `--retries`를 지정하면 실패한 플로우를 다시 실행합니다. 재시도에서 통과하면 그 플로우 때문에 CI 잡이 실패하지 않고 결과에는 flaky로 표시됩니다.

```sh
tapflow flow run .tapflow/flows/*.yaml --build 42 --retries 2
```

```text
▶ Checkout ✗
  tapOn("Pay"): no element matched "Pay" within 10s
  host CPU 96% · screen read 4 times, slowest 3.4 s
  screenshot: .tapflow/artifacts/03-Checkout-failure.jpg
  retry 1 of 2 ✓ flaky (8.2s)

12/12 flows passed, 1 flaky
```

- 플로우가 실패하면 바로 같은 기기에서 지정한 횟수(최대 3번)까지 다시 실행하고 한 번 통과하면 멈춥니다. 제품 실패만 재시도합니다. 환경 실패는 기기나 릴레이 문제라서 다시 실행해도 실패할 가능성이 높으므로 재시도하지 않습니다.
- 재시도에서 통과한 플로우는 통과로 세고 종료 코드도 `0`입니다. flaky 플로우를 찾으려는 야간 실행처럼 이런 경우에 실패로 끝내고 싶다면 `--fail-on-flaky`를 추가하세요. 종료 코드가 `1`이 됩니다.
- 재시도하기 전에 기기를 초기화하거나 빌드를 다시 설치하지 않으므로 재시도는 실패한 시도가 남긴 상태에서 시작합니다. 시도마다 앱 데이터가 빈 상태에서 시작하도록 플로우의 첫 단계를 `clearState`로 두고 기기를 회전하는 플로우라면 `setOrientation`으로 방향도 지정하세요. iOS에서 `clearState`는 키체인 항목을 지우지 않으므로 로그인 정보를 키체인에 저장하는 앱은 재시도할 때도 로그인된 상태일 수 있습니다.
- `clearState`로 시작하지 않는 플로우가 재시도에서 통과하면 러너가 경고를 출력합니다. 이런 플로우는 flaky로 판단하기 전에 확인하세요. 설치 후 처음 실행할 때만 실패하는 앱 문제일 수 있고 재시도는 이미 첫 실행이 아니기 때문입니다.
- [실행 기록](#run-records)에는 원인을 살펴볼 수 있도록 첫 번째 시도의 단계, 스크린샷, 영상이 남습니다. 재시도는 결과, 걸린 시간, 실패 메시지만 남습니다. **Flow Runs**의 실행 페이지에 모든 시도가 차례로 나오고 [`GET /api/v1/runs/:id`](/ko/reference/api#get-api-v1-runs-id)와 MCP 도구 `get_run`에서도 볼 수 있습니다.
- JUnit 리포트에서 flaky 플로우는 통과한 `testcase`이며 실패한 시도마다 `<flakyFailure>`가 붙습니다. 모든 시도가 실패하면 `<failure>` 뒤에 재시도가 `<rerunFailure>`로 이어지고 환경 문제로 실패한 재시도는 `<rerunError>`가 됩니다. Maven Surefire가 쓰는 요소와 같습니다.

## 파일 위치 규약

플로우 파일은 앱 리포지토리의 `.tapflow/flows/`에 두기를 권장합니다. 러너는 임의 경로를 받으므로 강제는 아니지만, CI 예시와 문서는 이 경로를 기본으로 삼습니다.

```text
your-app/
├── .tapflow/
│   ├── flows/
│   │   ├── login-smoke.yaml
│   │   └── checkout.yaml
│   └── import/           ← tapflow flow import의 보고서
└── ...
```

에디터 자동완성을 위한 JSON Schema는 `@tapflowio/flow-runner` 패키지의 `schema/tapflow-flow.schema.json`에 함께 배포됩니다.

## Maestro 플로우 가져오기 {#importing-maestro-flows}

Maestro로 작성한 테스트는 [`tapflow flow import`](/ko/reference/cli#tapflow-flow-import)로 변환한 뒤 tapflow 플로우로 관리할 수 있습니다. Maestro 플로우마다 보고서가 만들어지고, 모든 명령이 변환된 플로우만 플로우 파일로 저장됩니다.

```sh
tapflow flow import --from maestro .maestro/
```

### 변환되는 명령 {#what-converts}

| Maestro | 변환 결과 |
|---------|-----------|
| `launchApp` (`clearState: true`, `stopApp`, `arguments` 포함) | Maestro는 실행 중인 앱을 종료한 뒤 다시 열므로 `launchApp: { restart: true }`가 됩니다. 앱을 이미 종료한 원본의 `clearState` 바로 뒤이거나 `stopApp: false`가 있으면 `restart` 없이 `launchApp`만 씁니다. `clearState: true`는 그 앞의 `clearState`가 되고 원본에 없어도 [맨 앞에 추가될 수 있습니다](#import-clear-state). `arguments`는 그대로 옮깁니다. Maestro는 앱을 열 때 모든 권한을 허용하지만 tapflow는 허용하지 않습니다. `flow run`이 기기를 초기화하면 앱은 실행마다 권한을 다시 요청하므로 요청 창이 뜨는 자리에 그 버튼을 누르는 `tapOn`을 넣으세요. `tapOn: { label: "Allow While Using App", exact: true }`처럼 버튼의 라벨 전체를 씁니다([셀렉터](#셀렉터)). iOS에서 `--no-reset`으로 실행하면 이전 실행에서 허용한 권한은 다시 요청하지 않습니다. Android에서는 `clearState`가 허용한 권한도 취소합니다. iOS에서 가로로 그려진 앱 위의 요청 창은 셀렉터로 찾을 수 없으므로 버튼을 좌표로 누르세요([좌표 탭](#tapping-a-point)). |
| `clearState`, `tapOn`, `longPressOn`, `assertVisible`, `scroll`, `setOrientation: PORTRAIT` | 같은 이름의 단계. `longPressOn`은 Maestro처럼 3000ms 동안 누릅니다. |
| `inputText` | `inputText`. 텍스트 전체가 `${NAME}` 하나라면 `inputText: { secret: NAME }`이 되어 값이 플로우에도 보고서에도 남지 않습니다. [시크릿](#secrets)을 참고하세요. 시크릿의 이름은 값이 온 곳을 따릅니다. `--env`로 받았거나 한 번도 정하지 않은 변수는 그 이름을 쓰고, `env`에 적은 값은 그 값을 정한 이름을 씁니다. |
| `openLink` | `openUrl` |
| `setAirplaneMode` | `setNetwork`. `enabled`는 `offline`, `disabled`는 `online`이 됩니다. Maestro의 명령은 iOS에서 아무 일도 하지 않지만 `setNetwork`는 시뮬레이터를 오프라인으로 전환하며 [설정](#going-offline)이 필요합니다. tapflow는 플로우가 끝날 때마다 온라인으로 복구하므로 앞 플로우가 만든 오프라인 상태에 기대던 플로우에는 `setNetwork: offline`을 따로 넣어야 합니다. |
| `back` | `pressButton: back` |
| `visible`을 쓰는 `extendedWaitUntil` | 같은 `timeout`을 쓰는 `assertVisible` |
| `scrollUntilVisible` | `until`을 쓰는 `scroll`. Maestro의 `timeout`(없으면 20초)이 지나면 찾기를 멈추고, 그 전이라도 목록 끝에서 세 번 밀어도 움직이지 않으면 멈춥니다. tapflow는 중심에 닿을 수 있으면 일부가 잘린 요소에서도 멈추지만, Maestro는 요소 전체가 보일 때까지 스크롤합니다. |
| `eraseText` | 글자 수만큼 `pressKey: Backspace` (수를 적지 않으면 Maestro처럼 50번) |
| `pressKey` | `Enter`, `Backspace`, `Tab`만 |
| `direction`을 쓰거나 `start`·`end`를 퍼센트로 쓴 `swipe` | 같은 지점 사이의 `swipe` |
| `file`, `env`, `commands`를 쓰는 `runFlow` | 서브플로우의 단계를 펼쳐 넣음 |
| `times`를 쓰는 `repeat` | 그 횟수만큼 명령을 반복해 적음(최대 100번) |

그 밖의 `${NAME}` 값은 플로우의 `env`나 `--env`에서 채웁니다. 표현식은 `env` 값에 쓰는 Maestro의 기본값 형태 `${NAME || 'value'}`만 읽습니다.

변환은 Maestro에서는 실패했을 곳에서 단계가 통과하는 일이 없도록 하는 것을 목표로 합니다. 그래서 일부 셀렉터는 더 엄격하게 바꾸고 일부는 변환하지 않습니다. 알려진 예외는 세 가지입니다. 아래의 대기 시간, 일부가 잘린 요소에서 멈추는 `scrollUntilVisible`, 그리고 행의 제목이나 id에 쓴 `checked: true`입니다. 이 `checked`를 tapflow는 그 행 안의 스위치에서 확인하고, Maestro는 제목이나 행 자체에서 확인합니다.

- 모든 셀렉터는 Maestro가 요소를 찾는 시간인 17초 동안 기다립니다. 명령에 `timeout`이 있으면 그 값을 쓰고, `flow run --timeout`은 영향을 주지 않습니다. Maestro는 이 시간을 화면을 바꾼 마지막 명령부터 세므로 연이은 검증이 시간을 나눠 쓰지만, 변환한 검증은 각자 이 시간을 씁니다.
- `text`는 `exact: true`를 쓴 `label`이 됩니다. Maestro의 text는 hint 텍스트도 찾고 대소문자도 무시하므로, hint로 찾던 요소나 대소문자가 다른 요소는 재생할 때 실패합니다. 이 내용은 그 단계의 보고서 항목에 적힙니다.
- `id`는 적힌 그대로 옮깁니다. Android에서 tapflow는 `com.example.app:id/login`처럼 요소의 리소스 ID 전체를 비교하지만 Maestro는 `login`만으로도 찾습니다. 이런 ID로 변환한 탭은 패키지 이름을 붙이기 전까지 재생할 때 실패합니다.
- Maestro는 `text`와 `id`를 정규식으로 읽으므로, 패턴은 문자 그대로의 텍스트일 때만 변환됩니다. `\(`처럼 이스케이프한 문자는 그 문자로, `.`은 점으로 읽습니다. Maestro는 `text`를 적힌 그대로도 비교하므로, `\`가 없고 `?`, `(`, `)`, `+` 중 하나가 들어 있는 텍스트는 적힌 그대로 비교합니다.

### gap이 되는 명령 {#what-becomes-a-gap}

변환할 수 없는 명령은 보고서에 `gap`으로 남고, 파일과 줄 번호와 원본 텍스트가 함께 적힙니다. `gap`이 있는 플로우는 플로우 파일이 만들어지지 않습니다. 다음이 `gap`이 됩니다.

- 설정 부분이 없거나 설정 부분에 `appId`도 `url`도 없는 플로우 파일(서브플로우 포함). Maestro는 이런 파일을 실행하지 않습니다.
- tapflow에 대응하는 단계가 없는 명령(`takeScreenshot`, `hideKeyboard`, `toggleAirplaneMode`, `copyTextFrom`, `doubleTapOn`, `retry` 등)과 스크립트(`evalScript`, `runScript`, `assertTrue`)
- `while`을 쓰는 `repeat`, `when`을 쓰는 `runFlow`, `onFlowStart`·`onFlowComplete` 훅
- `optional: true`. tapflow의 단계는 실행되거나 플로우를 실패시키거나 둘 중 하나입니다.
- 대응하는 기능이 없는 셀렉터 옵션: 상대 위치(`below`, `above`, `leftOf`, `rightOf`), 계층(`childOf`, `containsChild`, `containsDescendants`), 상태(`enabled`, `selected`, `focused`, 그리고 `assertVisible`과 `extendedWaitUntil`의 `visible`이 아닌 곳에 쓴 `checked`), 크기(`width`, `height`, `tolerance`), `traits`, `css`, `point`
- `index`. Maestro는 화면 위치 순으로, tapflow는 트리 순서로 매치를 세기 때문에 같은 인덱스가 다른 요소를 누를 수 있습니다.
- `assertNotVisible`, 그리고 `notVisible`을 쓰는 `extendedWaitUntil`. Maestro는 `text`와 `id`를 대소문자를 무시하고 비교하고 text는 hint 텍스트와도 비교하므로, 더 좁게 매칭하면 요소가 화면에 있는데도 이 검증이 통과할 수 있습니다.
- `clearKeychain`이나 `permissions`를 쓰거나, `stopApp: false`와 `arguments`를 함께 쓰거나, 다른 앱을 여는 `launchApp`. `PORTRAIT`가 아닌 `setOrientation`. 100이 아닌 `visibilityPercentage`나 `centerElement: true`를 쓰는 `scrollUntilVisible`
- JavaScript 표현식인 `${...}`, 값이 없는 변수, 값을 적지 않은 `env` 키. `${...}`가 든 `runFlow` 파일 경로도 Maestro가 채우지 않으므로 `gap`이 됩니다. 변수와 다른 텍스트가 섞인 입력 텍스트는 시크릿으로 바꿀 수 없어 `gap`이 되고, 한 플로우에서 시크릿 이름 하나가 서로 다른 두 값을 가리켜도 `gap`이 됩니다.
- `repeat`를 펼쳤을 때 10,000단계를 넘는 플로우

`waitForAnimationToEnd`, `retryTapIfNoChange`, `scrollUntilVisible`의 `speed`처럼 Maestro가 기다리거나 다시 시도하는 방식만 바꾸는 옵션은 빼고 `removed`로 적습니다. tapflow는 셀렉터가 맞을 때까지 화면을 다시 읽고, 탭은 요소가 멈출 때까지 기다립니다. `optional: false`처럼 기본값으로 적은 옵션, 서브플로우의 `name`·`tags`, `jsEngine`, Maestro가 받아 두기만 하는 설정 키도 `removed`로 적습니다. 웹 플로우의 `url`은 `gap`이 됩니다.

### 변환한 플로우의 시작 상태 {#import-clear-state}

Maestro는 플로우가 직접 지우지 않으면 앱 데이터를 다음 플로우까지 그대로 둡니다. 원본이 앱을 열기 전에 데이터를 지우지 않으면 tapflow가 변환한 플로우의 맨 앞에 `clearState`를 추가합니다. 그래서 앞선 플로우가 남긴 앱 데이터에 결과가 좌우되지 않습니다. 보고서에는 이 단계를 추가했다고 표시하고 출력에는 추가한 플로우의 수를 보여 줍니다. iOS에서 `clearState`는 키체인 항목을 지우지 않으므로 로그인 정보를 키체인에 저장하는 앱은 로그인된 상태로 시작할 수 있습니다.

- 다른 플로우에서 한 로그인처럼 앞선 플로우의 상태를 이어 쓰는 플로우는 변환되더라도 실행하면 실패할 수 있습니다. 로그인 단계를 그 플로우 안에 넣으세요. 아니면 추가된 `clearState`를 지우고 로그인하는 플로우 다음에 오도록 한 번의 `flow run`에 함께 넘기세요. 이때 `launchApp`의 `restart: true`는 그대로 두세요. 그래야 Maestro에서처럼 앱이 다시 시작됩니다.
- 원본의 첫 `launchApp`에 `clearState: false`나 `stopApp: false`가 있는 플로우, 앱을 실행하기 전에 앱을 조작하는 플로우, 앱을 열지 않는 플로우에는 추가하지 않습니다. 이런 플로우는 앞선 플로우가 남긴 상태에 따라 결과가 달라질 수 있어 출력에 목록으로 표시합니다.

### 가져오기 보고서 {#import-report}

보고서는 `.tapflow/import/` 아래, 플로우 파일의 경로에 `.yaml` 대신 `.report.json`을 붙인 위치에 씁니다([`tapflow flow import`](/ko/reference/cli#tapflow-flow-import) 참고). 원본의 명령 순서대로 변환된 단계, 뺀 명령, `gap`을 나열합니다.

```json
{
  "version": 1,
  "source": { "format": "maestro", "files": ["flows/login.yaml", "flows/common/auth.yaml"] },
  "complete": false,
  "assertions": { "source": 5, "converted": 3 },
  "items": [
    { "kind": "step", "step": { "tapOn": { "id": "login" } },
      "origin": { "file": "flows/login.yaml", "line": 3 } },
    { "kind": "removed", "command": "waitForAnimationToEnd", "reason": "implicit",
      "detail": "tapflow reads the screen again until a selector matches, and a tap waits for its element to stop moving", "origin": { "file": "flows/login.yaml", "line": 5 } },
    { "kind": "gap", "command": "repeat", "reason": "conditional",
      "text": "- repeat:\n    while: …", "detail": "tapflow flows have no loops, so a \"repeat\" with \"while\" cannot be converted",
      "origin": { "file": "flows/common/auth.yaml", "line": 12,
                  "via": [{ "file": "flows/login.yaml", "line": 8 }] } }
  ]
}
```

| 필드 | 의미 |
|------|------|
| `complete` | `gap`이 하나도 없으면 `true`. 이때만 플로우 파일을 씁니다. |
| `clearState` | 완전히 변환된 플로우의 맨 앞에 있는 `clearState`의 출처. 원본이 앱을 열기 전에 데이터를 지웠으면 `source`, 변환하면서 추가했으면 `added`, 없으면 `none`. `gap`이 있는 보고서에는 없습니다. |
| `assertions` | `source`는 원본이 실행하는 검증 명령 수입니다(`gap` 안에 든 것 포함). 플로우가 실행되는 대로 셉니다. 서브플로우는 부를 때마다, `repeat`는 반복할 때마다, 조건부 본문은 한 번 셉니다. `converted`는 변환이 쓴 검증 단계 수입니다. 조건부 본문은 `gap`이라 그 안의 검증은 `source`에만 들어가고 `converted`에는 들어가지 않습니다. 두 수의 차이가 빠진 검증입니다. |
| `items[].kind` | `step`(플로우 파일 형태로 적은 변환 단계), `removed`, `gap` |
| `items[].reason` | `gap`이면 `no-step`, `unsupported-option`, `selector`, `script`, `conditional`, `unresolved-variable`, `unreadable` 중 하나. 뺀 명령이면 `implicit` |
| `items[].text` | `gap`의 원본 텍스트 |
| `items[].origin` | 파일과 줄 번호. `via`에는 그 항목을 펼쳐 넣은 `runFlow` 호출이 바깥쪽부터 차례로 담깁니다. |

보고서에 다른 `gap`이 있으면 시크릿도 `gap`(`unresolved-variable`)으로 나열합니다. AI 에이전트는 이런 플로우를 완성하고 `run_flow`로 재생하는데 `run_flow`는 시크릿을 받지 않으므로 AI 에이전트가 `type_text`로 값을 입력합니다.

`gap`이 생긴 플로우라도 이전 가져오기가 쓴 플로우 파일이 있으면 그대로 둡니다. 이때 출력에 `flow run`이 그 파일을 계속 재생한다고 알려 줍니다.

### AI 에이전트로 플로우 마무리 {#import-with-agent}

`gap`이 있는 플로우는 사용하는 AI 에이전트로 마무리할 수 있습니다. `--agent`를 주면 `flow import`가 변환하지 못한 플로우마다 `claude -p` 같은 AI 에이전트 CLI를 한 번씩 실행합니다. `--from`이 `appium`, `espresso`, `xcuitest`이면 변환 없이 테스트 파일마다 AI 에이전트를 한 번씩 실행합니다. AI 에이전트는 tapflow MCP 서버로 기기에서 테스트를 진행하고 플로우로 캡처합니다. 그다음 tapflow가 각 플로우를 초기화된 기기에서 AI 모델 없이 재생해 통과한 플로우만 남깁니다.

macOS와 Linux에서만 동작하고, `--device`와 `--build`, 그리고 AI 에이전트 CLI의 tapflow MCP 서버 설정이 필요합니다. 실행을 시작하기 전에 확인을 묻고 `--yes`를 주면 묻지 않습니다. 전체 옵션은 [`tapflow flow import`](/ko/reference/cli#tapflow-flow-import)에 있습니다.


## run_flow와의 관계

AI 에이전트는 MCP의 `run_flow` 도구로 플로우를 재생할 수 있습니다. `run_flow`는 `tapflow flow run`과 같은 엔진을 쓰므로 단계와 셀렉터, 대기 방식은 같습니다. 실행을 둘러싼 조건은 다음과 같습니다.

| | `tapflow flow run` | `run_flow` |
|---|---|---|
| 플로우 실행 전 기기 초기화 | `--no-reset`을 쓰지 않으면 초기화 | 초기화하지 않음. 플로우의 `clearState`만 적용 |
| 시크릿(`inputText: { secret: NAME }`) | `--secret`으로 전달 | 받지 않음. 시크릿을 입력하는 플로우는 첫 단계 전에 거부 |
| [플로우 실행 기록 (Flow Runs)](/ko/automation/runs)의 실행 기록 | 기록을 쓸 수 있는 토큰이 있으면 기록([기록 남기기](/ko/automation/runs#recording)) | 기록하지 않음 |
| 플로우 파일 | 모든 경로 | MCP 서버의 작업 디렉터리 안에 있는 `path` 또는 인라인 YAML |

따라서 `run_flow`로 통과한 플로우도 초기화한 기기에서 시작하는 CI에서는 실패할 수 있습니다. CI에서 플로우를 실행하는 방법은 [CI에서 플로우 실행](/ko/automation/ci)을 참고하세요.

<!-- 다른 페이지로 옮겨 간 섹션의 예전 id. 화면에 보이지 않고, 이 id로 들어오면 data-moved-to로
     보낸다(theme/MovedAnchors.vue). docsMoves가 모든 대상이 있는지 검사한다. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="ci에서-실행" data-moved-to="/ko/automation/ci#ci에서-실행"></a>
</div>
