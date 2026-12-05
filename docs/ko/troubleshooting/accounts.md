---
title: 로그인과 계정
description: "Already initialized를 출력하는 tapflow admin init, 실패하거나 잠긴 로그인, 만료되거나 거부된 초대 및 비밀번호 재설정 링크, 업그레이드 후 로그아웃, 작동하지 않는 토큰, 대소문자만 다른 계정을 다룹니다."
---

# 로그인과 계정

첫 Admin 계정 만들기, 로그인, 초대 및 비밀번호 재설정 링크, 작동하지 않는 토큰의 문제 해결 방법을 안내합니다. 팀원을 초대하고 관리하는 방법은 [팀·역할·토큰](/ko/operate/team-and-roles)을 참고하세요.

## `tapflow admin init`이 Already initialized를 출력함 {#tapflow-admin-init-fails-already-initialized}

<a id="tapflow-admin-init-실패-already-initialized"></a>

원인은 두 가지이며 명령은 두 경우 모두 같은 메시지를 표시합니다.

- **릴레이에 이미 Admin 계정이 있습니다.** 로그인한 뒤 **Settings → Team**에서 팀원을 초대하세요.
- **릴레이 호스트에서 명령을 실행하지 않았습니다.** 릴레이는 릴레이 호스트의 `localhost`로 들어온 요청에만 첫 계정을 만들므로 같은 호스트라도 LAN 주소로 보낸 요청은 거부됩니다. 릴레이 호스트에서 `tapflow admin init`을 실행하세요. Docker에서 실행하는 릴레이에는 `tapflow` 명령이 없습니다. `TAPFLOW_ADMIN_EMAIL`과 `TAPFLOW_ADMIN_PASSWORD`를 설정하고 컨테이너를 다시 만들면 릴레이가 시작하면서 계정을 만듭니다([릴레이 시작](/ko/operate/docker#start-the-relay)).

## 로그인에 실패함 {#sign-in-fails}

로그인에 실패하면 어떤 경우든 로그인 페이지에 **Invalid email or password**가 표시됩니다. 같은 IP 주소에서 같은 이메일로 5번 로그인에 실패하면 릴레이가 잠시 로그인을 거부하며 페이지에는 같은 메시지가 표시됩니다. 대기 시간은 실패할 때마다 늘어나며 최대 15분입니다. 기다린 뒤 올바른 비밀번호로 로그인하세요. 비밀번호를 잊었다면 Admin이 재설정 링크를 만들 수 있습니다([아래](#password-reset-link-expired)).

## 초대 링크가 만료됨 {#invitation-link-expired}

<a id="초대-링크가-만료됨"></a>

초대 링크를 만든 지 7일이 넘었거나 이미 사용했다면 페이지에 **Invitation expired**가 표시됩니다. Admin은 **Settings → Team**에서 새 초대를 만듭니다. 초대 대화상자에는 복사할 링크가 항상 표시되므로 릴레이가 이메일을 보내지 않을 때도(SMTP가 설정되지 않은 경우) 직접 공유할 수 있습니다.

## 비밀번호 재설정 링크가 만료됨 {#password-reset-link-expired}

<a id="비밀번호-재설정-링크가-만료됨"></a>

링크를 만든 지 2시간이 넘었거나 이미 사용했거나 더 새 링크로 교체되었다면 페이지에 **Link expired**가 표시됩니다. Admin은 **Settings → Team**의 팀원 행에서 **Reset pwd**를 눌러 새 링크를 만듭니다. 대화상자에 복사하고 공유할 링크가 표시되며 SMTP가 설정되어 있다면 이메일로도 전송됩니다.

## 초대 시 이메일이 이미 팀원으로 등록되어 있다고 표시됨 {#invite-already-a-member}

초대 대화상자의 이메일 필드 아래에 <strong>Already a member. Change their role in the list instead.</strong>가 표시되거나 초대 페이지에 <strong>This email already has an account. Sign in instead, or ask your admin for a password reset link.</strong>가 표시됩니다. 초대는 계정 만들기에만 사용하므로 이미 계정이 있는 주소는 대소문자와 관계없이 다시 초대할 수 없습니다.

- 팀원의 역할을 바꾸려면 **Settings → Team**의 팀원 목록에서 변경하세요.
- 팀원이 비밀번호를 잊었다면 Admin이 그 팀원의 행에서 **Reset pwd**를 누릅니다.

## 업그레이드 후 모든 팀원이 로그아웃됨 {#signed-out-after-upgrading}

v0.26.0 이전 버전에서 v0.26.0 이상으로 업그레이드하면 모든 팀원이 한 번 로그인해야 합니다. v0.26.0부터 로그인 세션은 세션을 만들 때 사용한 비밀번호에 연결되지만 이전 버전의 세션은 그렇지 않습니다.

같은 이유로 팀원의 비밀번호가 변경되면 그 팀원의 브라우저가 로그아웃됩니다. 비밀번호를 재설정하면 모든 브라우저가 로그아웃되고 **Settings → Default**에서 변경하면 변경에 사용한 브라우저를 제외한 모든 브라우저가 로그아웃됩니다([팀원 관리](/ko/operate/team-and-roles#team)).

## 비밀번호 재설정 후 토큰이 작동하지 않음 {#tokens-revoked-by-reset}

팀원이 비밀번호 재설정을 마치면 그 팀원의 개인 액세스 토큰(PAT)이 모두 폐기됩니다. CI의 API 유형 토큰과 에이전트의 **Agent** 유형 토큰도 포함됩니다. 이 토큰을 사용하는 에이전트는 `Unauthorized: this token was revoked or has expired, or its owner was removed`와 함께 연결이 끊기고 계속 재시도하지만 연결되지 않습니다([연결된 뒤 계속 재연결함](/ko/troubleshooting/install-and-agents#agent-keeps-reconnecting)). CI 요청에는 `401 Unauthorized`가 반환됩니다.

로그인한 뒤 기존 토큰이 있던 곳의 토큰을 교체하세요. CI에는 **Settings → Tokens**에서 API 유형 토큰(스코프 `view, builds:write`)을 만들어 CI 시크릿에 넣으세요. 에이전트용으로는 Admin이 **Agent** 유형 토큰(스코프 `agent`)을 만들고 각 에이전트를 다시 시작할 때 `--token`으로 넘깁니다. Viewer는 **Settings → Tokens**를 열 수 없으므로 [`POST /api/v1/tokens`](/ko/reference/api#post-api-v1-tokens)에 `"scope": "view,builds:write"`를 넣어 토큰을 만듭니다. 토큰으로 빌드 목록을 조회하거나 댓글을 달려면 `builds:write`가 필요하며 Viewer 역할이므로 업로드나 빌드 변경은 여전히 할 수 없습니다. **Settings → Default**에서 비밀번호를 변경하면 토큰은 유지됩니다.

## 두 계정이 대소문자만 다름 {#accounts-differ-in-case}

릴레이가 시작되면 로그에 `Accounts 2,3 differ only in letter case or spaces`와 같은 경고와 함께 주소가 표시됩니다. tapflow는 대소문자와 앞뒤 공백을 구분하지 않고 이메일 주소를 비교하지만 이전 버전에서 예를 들어 `alice@example.com`과 `Alice@example.com`으로 만든 두 계정은 그대로 유지되었습니다. 두 계정은 각각 만들 때 쓴 주소를 대소문자까지 그대로 입력해야 로그인할 수 있습니다. **Settings → Team**에서 아무도 사용하지 않는 계정을 삭제하면 다음 시작부터 경고가 사라집니다.
