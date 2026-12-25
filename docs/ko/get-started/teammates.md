---
title: 팀원 시작 가이드
description: tapflow 초대 링크를 받은 팀원을 위한 안내입니다. 브라우저에서 초대를 수락하고 App Center에서 빌드를 골라 QA 세션에서 기기를 조작합니다. 각 역할이 할 수 있는 일과 프로필, 비밀번호 등 개인 설정도 설명합니다.
---

# 팀원 시작 가이드

팀원에게 tapflow 초대 링크를 받았다면 이 페이지를 따라 하세요. 앱은 iOS 시뮬레이터와 Android 에뮬레이터에서 실행됩니다. 시뮬레이터와 에뮬레이터는 운영자가 설정한 Mac에서 실행되는 가상 iPhone과 Android 휴대전화입니다. 브라우저에서 화면을 보고 조작하므로 따로 설치할 필요가 없습니다. 이 가이드에서는 App Center에서 빌드를 고르고 화면을 직접 탭하는 데까지 진행합니다.

::: info 시작하기 전에
- **최신 브라우저**: 널리 쓰이는 브라우저의 최신 버전이 필요합니다. Android 에뮬레이터를 표시하려면 브라우저가 WebGL2를 지원해야 합니다. 널리 쓰이는 브라우저의 최신 버전은 WebGL2를 지원합니다.
- **초대 링크**: 팀의 Admin이 대시보드에서 만들어 보냅니다. 링크는 생성 시점부터 7일 동안 유효합니다.
- **Tailscale 앱**(운영자가 Tailscale을 사용하는 경우에만 필요): 컴퓨터에 Tailscale을 설치하고 운영자의 Tailscale 네트워크(tailnet)에 참여하세요. 참여하지 않으면 대시보드가 열리지 않습니다. [Tailscale](/ko/operate/external-access#tailscale-recommended)을 참고하세요.
:::

<a id="_6-팀원에게-공유하기"></a>

## 1. 초대 수락 {#accept-the-invite}

1. 브라우저에서 초대 링크를 엽니다. **Set up your account** 페이지의 **You're joining as** 뒤에 초대한 Admin이 선택한 역할이 표시됩니다.
2. **Nickname**과 **Avatar**는 선택 사항입니다. 닉네임은 댓글에 표시되는 이름이며 아바타는 2 MB 이하의 PNG 또는 JPEG 이미지입니다.
3. **Password**(최소 8자)와 **Confirm password**를 입력하고 **Create account**를 클릭합니다. 로그인되면서 App Center가 열립니다.

초대 페이지가 열리지 않으면 아래 [주소 표](#bookmark-the-address)에서 상황을 확인하거나 운영자에게 문의하세요.

링크에 **Invitation expired**가 표시되면 링크가 만료되었거나 이미 사용되었거나 전체가 복사되지 않은 것입니다. Admin에게 새 링크를 요청하세요. 이메일로 만든 계정이 이미 있다면 **Create account**를 클릭했을 때 계정이 있다는 안내와 함께 **Go to sign in**이 표시됩니다. [로그인과 계정](/ko/troubleshooting/accounts)을 참고하세요.

## 2. 대시보드 주소 저장 {#bookmark-the-address}

대시보드 주소는 초대 링크에서 `/invite` 앞부분입니다. 링크가 `http://192.168.0.10:4000/invite?token=…`이라면 주소는 `http://192.168.0.10:4000`입니다. 주소를 북마크해 두세요. 다음에는 주소를 열고 **Email**과 **Password**를 입력한 뒤 **Sign in**을 클릭합니다. 로그인은 7일 동안 유지됩니다.

주소 형태는 운영자가 tapflow를 설정한 방식에 따라 다릅니다.

| 운영자의 설정 | 접속할 주소 |
|---|---|
| 같은 사무실 네트워크 | tapflow를 실행하는 컴퓨터의 사무실 네트워크 주소. 예: `http://192.168.0.10:4000` |
| Tailscale | 운영자의 Tailscale 네트워크 주소. 컴퓨터에서도 Tailscale을 실행해야 합니다 |
| VPS + rathole | 공개 주소. 예: `https://your-vps.com` |

`localhost`가 포함된 주소는 tapflow를 실행하는 컴퓨터에서만 열립니다. 이런 주소를 받았다면 운영자에게 접속할 수 있는 주소가 포함된 링크를 요청하세요.

## 3. 빌드 테스트 {#test-a-build}

1. App Center 왼쪽의 **Apps** 목록에서 앱을 선택합니다. 페이지를 열면 목록의 첫 번째 앱이 선택되므로 앱이 여러 개라면 선택한 앱을 확인하세요.
2. 테스트할 빌드를 찾습니다. **Search version or label…** 검색창과 상태 필터로 목록을 좁힐 수 있습니다.
3. 빌드 행에서 **Start QA**를 클릭합니다. 리뷰 상태가 **Done**인 빌드는 버튼이 비활성화됩니다.
4. **Select Mac** 페이지에서 Mac을 선택하고 **Select device** 페이지에서 기기를 클릭합니다.
5. 기기가 켜지고 빌드가 설치되면 툴바의 **Launch app** 버튼(재생 아이콘)을 클릭해 앱을 엽니다.

기기에 **In use**가 표시되거나 AI 에이전트 또는 플로우 실행이 기기를 조작하고 있다고 표시되면 다른 기기를 선택하세요. **Waiting for**와 팀원 이름이 표시되면 세션에서 팀원이 돌아오기를 기다리는 중입니다. 대화상자에서 확인하면 기기를 넘겨받을 수 있지만 팀원의 세션은 종료됩니다. [기기 선택](/ko/testing/qa-session#select-device)을 참고하세요.

기기 화면에서 클릭은 탭으로, 드래그는 스와이프로 전달됩니다. 글자를 입력하려면 기기 화면을 한 번 클릭한 뒤 입력하세요. 나머지 동작은 [기기 조작](/ko/testing/device-controls)을 참고하세요.

## 4. 발견한 내용 남기기 {#leave-feedback}

발견한 내용은 해당 빌드에 [댓글](/ko/testing/comments)로 남기세요. 같은 빌드를 여는 모든 사람이 볼 수 있습니다. 댓글에 이미지를 첨부할 수 있으며 화면을 [스크린샷이나 녹화](/ko/testing/screenshots-and-recordings)로 남길 수도 있습니다.

## 각 역할이 할 수 있는 일 {#roles}

초대로 가입하면 초대한 Admin이 선택한 역할을 받습니다. 역할은 Admin만 변경할 수 있습니다.

| 역할 | 할 수 있는 일 |
|---|---|
| Viewer | 빌드를 보고 QA 세션에서 테스트하며 댓글과 녹화를 남길 수 있습니다. 댓글과 녹화를 제외하면 읽기 전용이므로 빌드 업로드, 리뷰 상태 변경, 앱 관리는 할 수 없습니다. |
| QA, Developer | Viewer가 할 수 있는 모든 일과 빌드 업로드, 리뷰 상태 변경, 빌드 삭제 예약, 앱 추가·편집·삭제, 플로우 실행 기록, 웹훅 관리를 할 수 있습니다. **Settings**에서 자신의 API 유형 토큰(`view, builds:write`)도 만들 수 있습니다. 두 역할의 권한은 같습니다. |
| Admin | 모든 일을 할 수 있습니다. 팀원 초대, 역할 변경, 팀원 제거, 비밀번호 재설정, 워크스페이스 설정, 기기 이름 변경과 숨기기, **Agent** 유형 토큰(`agent`) 관리는 Admin만 할 수 있습니다. |

Viewer가 **Upload build** 또는 **Add App**을 클릭하면 QA 또는 Developer 권한이 필요하다는 알림이 표시됩니다. 역할과 팀원 관리에 관한 자세한 내용은 [팀·역할·토큰](/ko/operate/team-and-roles)을 참고하세요.

<a id="default"></a>

## 개인 설정 {#profile}

사이드바 아래쪽에서 이름을 클릭하세요. 메뉴에 **Settings**와 **Log out**이 있습니다. **Settings**를 열면 **Settings → Default**에서 프로필, Flow Capture, 비밀번호를 변경할 수 있습니다.

- **Profile**: **Nickname**과 **Avatar**를 변경하고 **Save changes**를 클릭합니다.
- **Flow Capture**: **Capture my steps**를 켜거나 끕니다. 켜져 있는 동안 [QA 세션에서 수행한 작업을 플로우로 저장](/ko/testing/flow-capture)할 수 있습니다. 변경 사항은 즉시 적용됩니다.
- **Password**: **Current password**, **New password**, **Confirm new password**를 입력하고 **Change password**를 클릭합니다.

비밀번호를 잊었다면 Admin에게 요청하세요. Admin이 **Settings → Team**에서 **Reset pwd**를 클릭하고 표시된 재설정 링크를 보내 줍니다. tapflow에서 이메일을 보낼 수 있다면(SMTP가 설정된 경우) 링크가 이메일로도 도착합니다. 링크는 2시간 동안 한 번 사용할 수 있습니다. 재설정하면 모든 곳에서 로그아웃되므로 새 비밀번호로 다시 로그인하세요. 직접 만든 토큰도 모두 작동하지 않으므로 토큰을 사용하던 스크립트나 도구에는 새 토큰이 필요합니다.

## 다음 단계 {#next-steps}

- [수동 QA](/ko/testing): 빌드를 골라 기기에서 테스트하고 발견한 내용을 공유하는 방법을 안내합니다.
- [QA 세션](/ko/testing/qa-session): 세션을 시작하고 나갔다가 돌아오는 방법과 정보 카드를 안내합니다.
- [App Center](/ko/testing/app-center): 빌드를 찾고 올리는 방법과 리뷰 상태를 안내합니다.
- [AI 에이전트 QA](/ko/ai-agents): AI 에이전트가 기기에서 테스트하는 모습을 지켜보기 링크를 받았다면 그것이 무엇인지 설명합니다.
- [Flow Capture](/ko/testing/flow-capture): QA 세션에서 테스트한 내용을 플로우로 저장하는 방법과 재생할 때 확인하는 내용을 안내합니다.
- [로그인과 계정](/ko/troubleshooting/accounts): 초대 링크나 비밀번호 재설정 링크가 만료되었을 때 대처하는 방법을 안내합니다.
- [AI에게 tapflow 물어보기](/ko/get-started/ask-ai): 문서를 찾아보는 대신 평소 쓰는 AI 도구에 물어보는 방법을 안내합니다.
