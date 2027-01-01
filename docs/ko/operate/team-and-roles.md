---
title: 팀·역할·토큰
description: "대시보드의 Settings에서 팀원을 초대하고 역할을 부여하며 역할 변경, 삭제, 비밀번호 재설정으로 팀원을 관리합니다. CI와 스크립트, 다른 호스트의 에이전트에 쓸 개인 액세스 토큰도 만듭니다."
---

# 팀·역할·토큰 {#team-roles-tokens}

<a id="팀·역할·토큰"></a>

Admin은 **Settings → Team**에서 팀원을 초대하고 각자에게 역할을 부여합니다. **Settings → Tokens**에서는 Admin, Developer, QA가 CI와 스크립트에 쓸 개인 액세스 토큰(PAT)을 만들 수 있고 다른 호스트의 tapflow 에이전트가 연결할 때 쓰는 토큰은 Admin만 만들 수 있습니다. 두 페이지는 사이드바의 **Settings** 아래에 있으며 각 팀원에게는 자기 역할로 열 수 있는 페이지만 표시됩니다.

## 역할 {#roles}

모든 계정에는 네 가지 역할 중 하나가 부여되며 Admin만 역할을 변경할 수 있습니다.

| 역할 | 할 수 있는 일 |
|---|---|
| **Viewer** | [QA 세션](/ko/testing/qa-session)에서 빌드를 찾아 테스트하고 댓글을 달 수 있습니다. 빌드 업로드, 리뷰 상태 변경, 앱 관리, 플로우 실행 기록 남기기, 웹훅 목록 조회와 등록은 할 수 없습니다. |
| **QA**, **Developer** | Viewer가 할 수 있는 모든 일에 더해 빌드 업로드, 빌드의 리뷰 상태 변경, 빌드 삭제 예약, 앱 추가·편집·삭제, 플로우 실행 기록 남기기, [웹훅](/ko/operate/webhooks) 관리, API 유형 토큰(스코프 `view, builds:write`) 만들기를 할 수 있습니다. 두 역할의 권한은 같습니다. |
| **Admin** | QA와 Developer가 할 수 있는 모든 일에 더해 Admin만 할 수 있는 일을 합니다. 팀원 초대, 역할 변경, 다른 팀원 삭제, 비밀번호 재설정, 워크스페이스 설정, **Agent** 유형 토큰(스코프 `agent`) 만들기, [기기 이름 변경과 숨기기](/ko/testing/qa-session#organize-devices)입니다. |

## 팀원 초대 {#invite-teammates}

<a id="_3-팀원-초대"></a>

1. **Settings → Team**에서 **Invite member**를 클릭합니다.
2. 팀원의 이메일을 입력하고 역할을 고릅니다. 기본으로 **QA**가 선택되어 있습니다.
3. **Generate invite link**를 클릭합니다. 대화상자에 링크가 표시되며 브라우저가 허용하면 클립보드에도 복사됩니다. 팀원에게 링크를 보냅니다.

이미 팀원이 사용 중인 이메일을 입력하면 거부되며 이메일 입력란 아래에 메시지가 표시됩니다. 초대 링크는 한 번만 사용할 수 있고 7일 후 만료됩니다. 대화상자에 표시되는 링크의 시작 주소는 릴레이에 접속하는 방식에 따라 달라집니다([배포 방식 선택](/ko/operate/deployment#internal-access-same-network)). Docker에서 실행하는 릴레이는 자신의 LAN 주소를 알 수 없으므로 터널이나 `relay.url`이 없으면 브라우저 주소 표시줄의 주소로 링크가 시작됩니다.

tapflow에서 이메일을 보낼 수 있으면([설정 파일](/ko/reference/configuration)에서 SMTP 설정) 팀원에게도 이메일로 링크가 전송됩니다. 이메일로 보낸 링크는 터널의 공개 주소나 `relay.url`로 시작합니다. 둘 다 없으면 릴레이 호스트에서만 사용할 수 있는 `localhost`로 시작합니다. 이메일로 초대하려면 터널이나 `relay.url`을 설정합니다.

## 대기 중인 초대 {#pending-invitations}

**Settings → Team**의 **Members** 아래에 있는 **Pending invitations** 목록에는 아직 사용되지 않았고 폐기되거나 만료되지 않은 초대가 만료가 가까운 순서로 표시됩니다. 행마다 초대받은 이메일, 초대로 부여되는 역할, 초대를 보낸 사람, 만료일이 표시됩니다. 이메일 없이 만든 초대는 **No email address**로 표시되고, tapflow가 초대자를 기록하기 전에 만든 초대는 **Invited by**에 **Not recorded**로 표시됩니다. 대기 중인 초대가 없으면 목록에 <strong>No pending invitations.</strong>라고 표시됩니다.

초대를 폐기하려면 해당 행에서 **Revoke**를 클릭한 뒤 확인 대화상자에서 다시 **Revoke**를 클릭합니다. 링크는 즉시 동작을 멈춥니다. 다른 Admin이 보낸 초대도 포함해 대기 중인 초대는 어느 Admin이든 폐기할 수 있습니다.

Admin의 역할이 Developer, QA, Viewer 중 하나로 바뀌면 그 Admin이 보낸 것으로 기록된 대기 중인 초대는 모두 역할 변경과 함께 폐기됩니다. 팀원을 삭제할 때도 그 팀원이 보낸 것으로 기록된 대기 중인 초대가 같은 방식으로 폐기됩니다. 다른 Admin이 보낸 초대는 대기 상태로 남습니다. Admin 역할을 유지하면 대기 중인 초대도 그대로 남고, 역할을 다시 Admin으로 바꿔도 이미 폐기된 초대는 복원되지 않습니다. 팀원이 여전히 합류해야 하면 새 초대를 보냅니다.

**Not recorded**로 표시되는 초대는 예외입니다. 누가 보냈는지 알 수 없어 역할 변경이나 팀원 삭제로는 폐기되지 않습니다. 만료될 때까지 대기 상태로 남으므로 필요하면 Admin이 목록에서 직접 폐기합니다.

## 팀원 관리 {#team}

**Settings → Team**의 **Members** 목록에는 팀원마다 닉네임, 이메일, 역할, 가입일이 표시됩니다. 이 페이지는 Admin만 볼 수 있습니다.

- **역할 변경**: 팀원 행에서 다른 역할을 고릅니다. 팀원이 다시 로그인하지 않아도 새 역할이 바로 적용됩니다. Admin이 다른 역할로 바뀌면 그 Admin이 보낸 것으로 기록된 대기 중인 초대도 폐기됩니다([대기 중인 초대](#pending-invitations)).
- **Remove**: 계정을 삭제하고, 그 팀원이 보낸 것으로 기록된 대기 중인 초대도 폐기합니다([대기 중인 초대](#pending-invitations)). 팀원은 모든 곳에서 로그아웃되고 팀원이 소유한 토큰은 모두 폐기되며 열어 둔 기기 세션과 토큰으로 연결한 에이전트의 연결이 해제됩니다. 팀원이 만든 것은 지워지지 않습니다. 올린 빌드와 녹화는 업로더 이름만 빠진 채 남고 작성한 댓글은 작성자가 **Removed member**로 표시됩니다. 자신의 계정은 삭제할 수 없습니다.
- **Reset pwd**: 비밀번호 재설정 링크를 만들고 대화상자에 표시합니다. 링크를 복사해 팀원에게 보냅니다. SMTP가 설정되어 있으면 팀원에게 이메일로도 전송됩니다. 링크는 2시간 동안 한 번만 사용할 수 있으며 새 링크를 만들면 이전 링크는 사용할 수 없게 됩니다. 팀원이 이 링크를 사용하면 CI와 에이전트에서 쓰는 토큰을 포함해 토큰이 폐기됩니다(아래 참고).

팀원이 재설정 링크를 사용하기 전까지는 아무것도 바뀌지 않습니다. 링크로 새 비밀번호를 설정하면 모든 곳에서 로그아웃되고 CI와 에이전트에서 쓰는 PAT를 포함해 팀원이 소유한 모든 PAT가 폐기됩니다. Admin이 링크로 자신의 비밀번호를 재설정할 때도 마찬가지입니다. **Settings → Default**에서 비밀번호를 변경하면 토큰은 유지됩니다.

재설정 후 CI와 에이전트를 다시 연결하려면 새 토큰을 만들어 CI 시크릿에 넣고 각 에이전트를 새 토큰으로 다시 시작합니다. **Agent** 유형 토큰은 Admin이 만들어야 합니다.

## 토큰 {#tokens}

**Settings → Tokens**에는 자신의 토큰이 표시됩니다. Admin, Developer, QA가 이 페이지를 볼 수 있습니다. Admin은 다른 팀원의 토큰을 보거나 폐기할 수 없습니다. 다른 팀원의 토큰을 모두 폐기하는 방법은 [팀원 관리](#team)를 참고하세요.

| 유형 | 스코프 | 용도 | 만들 수 있는 역할 |
|---|---|---|---|
| **API** | `view, builds:write` | CI에서 빌드를 업로드하고 댓글을 달 때([CI에서 빌드 올리기](/ko/operate/ci-distribution)), `tapflow flow run`, [MCP 서버](/ko/ai-agents/mcp-server)에 사용합니다. 로그인한 팀원처럼 기기를 조작할 수도 있습니다. | Admin, Developer, QA |
| **Agent** | `agent` | 릴레이 호스트가 아닌 다른 호스트에서 tapflow 에이전트를 실행할 때 사용합니다([에이전트 설정](/ko/operate/agents#remote-relay-authentication)). | Admin |

Viewer에게는 이 페이지가 보이지 않지만 [REST API](/ko/reference/api#post-api-v1-tokens)로는 API 유형 토큰을 만들 수 있습니다.

토큰은 자기 스코프 안에서 소유자의 현재 역할로 동작합니다. **Agent** 유형 토큰은 소유자가 더 이상 Admin이 아니면 작동을 멈추고 토큰을 사용하는 에이전트의 연결이 해제됩니다. API 유형 토큰의 소유자가 Viewer가 되면 그 토큰으로 빌드를 업로드하거나 플로우 실행을 기록하거나 웹훅을 관리할 수 없습니다.

토큰을 만들려면 **New token**을 클릭하고 **Name**을 입력한 뒤 **Expiration**과 **Type**을 고릅니다. 유효 기간은 7일, 30일, 60일, 90일, **Custom…**(1~365일), **No expiration** 중에서 고릅니다. 기본값은 30일입니다. **No expiration**을 고르면 CI에는 90일 이하를 권장한다는 안내가 대화상자에 표시되고 목록에는 토큰이 **No expiration**으로 표시됩니다.

토큰은 한 번만 표시되므로 대화상자를 닫기 전에 복사합니다. **Agent** 유형 토큰을 만들면 대화상자에 이 릴레이에 쓸 `tapflow agent start` 명령도 표시됩니다.

**Revoke**를 누르면 토큰이 즉시 무효화되고 토큰으로 연 연결이 닫힙니다. 만료된 토큰은 **Expired**로 표시된 채 목록에 남습니다.

## 기타 설정 {#default}

**Settings → Default**에는 팀 전체에 적용되는 설정도 있습니다.

- **Workspace**: 팀 이름과 로고를 설정합니다. Admin만 설정할 수 있습니다.
- **Flow run videos**: 통과한 플로우의 영상을 보관할 기간과 영상이 사용할 수 있는 저장 공간을 설정합니다. Admin만 설정할 수 있습니다([플로우 실행 기록 (Flow Runs)](/ko/automation/runs#recording)).
- **Apps**: 앱 이름을 바꾸거나 앱을 삭제하고 [병합하거나 분리](/ko/testing/app-center#merge-apps)합니다. 앱이 있으면 Admin, Developer, QA가 설정할 수 있습니다.

각 팀원의 프로필, Flow Capture, 비밀번호 설정도 같은 페이지에 있습니다([팀원 시작 가이드](/ko/get-started/teammates#profile)).

## 관련 문서 {#related}

- [팀원 시작 가이드](/ko/get-started/teammates): 초대를 수락하고 빌드를 테스트하는 방법을 안내합니다.
- [CI에서 빌드 올리기](/ko/operate/ci-distribution): CI에서 API 유형 토큰을 사용하는 방법을 안내합니다.
- [에이전트 설정](/ko/operate/agents#remote-relay-authentication): **Agent** 유형 토큰으로 에이전트를 연결하는 방법을 안내합니다.
