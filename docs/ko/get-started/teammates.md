---
title: 팀원 시작 가이드
description: tapflow 초대 링크를 받은 팀원을 위한 안내입니다. 아무것도 설치하지 않고 브라우저에서 초대를 수락한 뒤 App Center에서 빌드를 골라 QA 세션에서 기기를 조작합니다. 역할별 권한과 내 설정(프로필, 비밀번호 등)도 다룹니다.
---

# 팀원 시작 가이드

팀원에게 tapflow 초대 링크를 받았다면 이 안내를 따라 시작하세요. iOS 시뮬레이터와 Android 에뮬레이터는 운영자가 설정한 Mac에서 실행되므로 따로 설치할 필요가 없습니다. 브라우저에서 기기 화면을 보고 조작할 수 있습니다. App Center에서 빌드를 골라 화면을 직접 눌러 보세요.

::: info 시작하기 전에
- **최신 브라우저**가 필요합니다. Chrome, Firefox, Safari, Edge를 사용할 수 있습니다.
- **초대 링크**가 필요합니다. 팀의 Admin이 대시보드에서 링크를 만들어 보내줍니다. 링크는 생성 후 7일 동안 유효합니다.
- 운영자가 Tailscale을 사용한다면 **Tailscale 앱**이 필요합니다. 컴퓨터에 Tailscale을 설치하고 운영자와 같은 tailnet에 참여해야 대시보드가 열립니다. [외부 접속](/ko/operate/external-access#tailscale-권장)을 참고하세요.
:::

<a id="_6-팀원에게-공유하기"></a>

## 1. 초대 수락 {#accept-the-invite}

1. 브라우저에서 초대 링크를 엽니다. **Set up your account** 페이지의 **You're joining as** 뒤에 초대한 Admin이 선택한 역할이 표시됩니다.
2. **Nickname**과 **Avatar**는 선택 사항입니다. 닉네임은 댓글에 표시되는 이름입니다. 아바타에는 2MB 이하의 PNG 또는 JPEG 이미지를 사용할 수 있습니다.
3. **Password**(8자 이상)와 **Confirm password**를 입력한 뒤 **Create account**를 클릭합니다. 로그인이 완료되고 App Center가 열립니다.

초대 페이지가 열리지 않으면 아래 [주소 표](#bookmark-the-address)에서 해당하는 경우를 확인하거나 tapflow 운영자에게 문의하세요.

링크를 열었을 때 **Invitation expired**가 표시되면 링크가 만료되었거나 이미 사용된 것입니다. Admin에게 새 링크를 요청하세요. [로그인과 계정](/ko/troubleshooting/accounts)을 참고하세요.

## 2. 대시보드 주소 저장 {#bookmark-the-address}

대시보드 주소는 초대 링크에서 `/invite` 앞부분입니다. 링크가 `http://192.168.0.10:4000/invite?token=…`이라면 주소는 `http://192.168.0.10:4000`입니다. 주소를 북마크해 두세요. 다음에 접속할 때는 주소를 열고 **Email**과 **Password**를 입력한 뒤 **Sign in**을 클릭합니다. 로그인은 7일 동안 유지됩니다.

주소 형태는 운영자의 tapflow 설정에 따라 다릅니다.

| 운영자의 설정 | 접속할 주소 |
|---|---|
| 같은 사무실 네트워크 | LAN에 있는 운영자 Mac의 주소입니다. 예: `http://192.168.0.10:4000` |
| Tailscale | tailnet 주소입니다. 사용하는 컴퓨터에서도 Tailscale이 실행 중이어야 합니다. |
| VPS 터널 | 공개 주소입니다. 예: `https://your-vps.com` |

`localhost`가 들어간 주소는 운영자 본인의 Mac에서만 열립니다. 그런 주소를 받았다면 운영자에게 다시 요청하세요.

## 3. 빌드 테스트 {#test-a-build}

1. App Center 왼쪽의 **Apps** 목록에서 앱을 선택합니다. 페이지를 열면 목록의 첫 번째 앱이 선택되므로 앱이 여러 개라면 선택된 앱을 확인하세요.
2. 테스트할 빌드를 찾습니다. <strong>Search version or label…</strong> 입력란과 상태 필터로 목록을 좁힐 수 있습니다.
3. 빌드 행에서 **Start QA**를 클릭합니다. 리뷰 상태가 **Done**인 빌드는 버튼이 비활성화됩니다.
4. **Select Mac** 페이지에서 Mac을 고른 뒤 **Select device** 페이지에서 기기를 클릭합니다. 팀원이 사용 중인 기기에는 **In use**가 표시되며 선택할 수 없습니다.
5. 기기가 켜지고 빌드가 설치되면 툴바에서 **Launch app**을 클릭해 앱을 엽니다.

기기 화면을 클릭하면 탭이 되고 드래그하면 스와이프가 됩니다. 글자를 입력하려면 기기 화면을 한 번 클릭한 뒤 입력하세요. 나머지 조작 방법은 [기기 조작](/ko/testing/device-controls)을 참고하세요.

## 4. 발견한 내용 남기기 {#leave-feedback}

빌드에 [댓글](/ko/testing/comments)로 발견한 내용을 남기세요. 같은 빌드를 여는 모든 사람이 댓글을 볼 수 있습니다. 댓글에 이미지를 첨부할 수 있으며 화면을 [스크린샷이나 녹화](/ko/testing/screenshots-and-recordings)로 남길 수도 있습니다.

## 역할별 권한 {#roles}

모든 계정에는 초대한 Admin이 선택한 역할이 부여됩니다. 역할은 Admin만 변경할 수 있습니다.

| 역할 | 권한 |
|---|---|
| Viewer | 빌드를 보고 QA 세션에서 테스트하며 댓글과 녹화를 남길 수 있습니다. 댓글과 녹화를 제외하면 읽기 전용이므로 빌드 업로드, 리뷰 상태 변경, 앱 관리는 할 수 없습니다. |
| QA, Developer | Viewer의 모든 권한에 더해 빌드 업로드, 리뷰 상태 변경, 빌드 삭제 예약, 앱 추가·수정·삭제, 웹훅 관리, 자기 API 유형 토큰 생성을 할 수 있습니다. 두 역할의 권한은 같습니다. |
| Admin | 모든 작업을 할 수 있습니다. 팀원 초대, 역할 변경, 팀원 삭제, 비밀번호 재설정, 워크스페이스 설정과 **Agent** 유형 토큰 발급은 Admin만 할 수 있습니다. |

Viewer가 **Upload build** 또는 **Add App**을 클릭하면 QA 또는 Developer 권한이 필요하다는 알림이 나타납니다. 역할과 팀원 관리에 관한 자세한 내용은 [팀·역할·토큰](/ko/operate/team-and-roles)을 참고하세요.

<a id="default"></a>

## 내 설정 {#profile}

사이드바 아래쪽에서 이름을 클릭하고 **Settings**를 선택하세요. **Default** 탭에서 프로필, Flow Capture, 비밀번호를 바꿀 수 있습니다.

- **Profile**에서 **Nickname**과 **Avatar**를 변경한 뒤 **Save changes**를 클릭합니다.
- **Flow Capture**에서 **Capture my steps**를 켜거나 끕니다. 기능을 켜면 [QA 세션에서 한 동작을 플로우로 저장](/ko/testing/flow-capture)할 수 있습니다. 변경 사항은 즉시 적용됩니다.
- **Password**에서 **Current password**, **New password**, **Confirm new password**를 입력한 뒤 **Change password**를 클릭합니다.

비밀번호를 잊었다면 Admin에게 요청하세요. Admin은 **Settings → Team**에서 **Reset pwd**를 클릭하고 표시된 재설정 링크를 보내줍니다. tapflow에서 이메일을 보낼 수 있도록 SMTP가 설정되어 있다면 이메일로도 링크가 도착합니다. 링크는 2시간 동안 유효하며 한 번만 사용할 수 있습니다. 비밀번호를 재설정하면 모든 곳에서 로그아웃되므로 새 비밀번호로 다시 로그인하세요. 같은 메뉴에 **Log out**도 있습니다.

## 다음 단계 {#next-steps}

- [수동 QA](/ko/testing): App Center와 QA 세션의 모든 기능을 확인하세요.
- [QA 세션](/ko/testing/qa-session): Mac과 기기 선택, 정보 카드, 세션이 종료되는 이유를 확인하세요.
- [App Center](/ko/testing/app-center): 빌드 목록, 리뷰 상태, 검색과 필터를 확인하세요.
- [AI 에이전트 QA](/ko/ai-agents): AI 에이전트가 기기에서 테스트하는 모습을 볼 수 있는 링크를 받았다면 어떤 기능인지 확인하세요.
- [Flow Capture](/ko/testing/flow-capture): QA 세션에서 한 동작을 플로우로 저장합니다. 저장한 플로우는 CI에서 재생할 수 있습니다.
- [로그인과 계정](/ko/troubleshooting/accounts): 초대 또는 비밀번호 재설정 링크가 만료되었을 때 대처하는 방법을 확인하세요.
