---
title: 빠른 시작
description: 운영자를 위한 안내입니다. Mac 한 대에 tapflow를 설치하고 관리자 계정을 만든 뒤 이미 보유한 빌드를 올려 화면을 처음 눌러 봅니다. 마지막으로 팀원을 초대하고 대시보드 주소를 보냅니다.
---

<a id="최초-설정"></a>

# 빠른 시작

Mac 한 대에 tapflow를 설치하고 직접 올린 빌드의 화면을 브라우저에서 눌러 보세요. 마지막 단계에서는 팀원을 초대해 같은 빌드를 테스트합니다. 팀원에게 초대 링크를 받았다면 아무것도 설치할 필요가 없습니다. [팀원 시작 가이드](/ko/get-started/teammates)로 이동하세요.

::: info 시작하기 전에
- **Apple Silicon(M 시리즈) Mac**이 필요합니다. Intel Mac은 지원하지 않습니다. 지원하는 macOS와 Xcode 버전은 [시스템 요구사항](/ko/operate/requirements)을 참고하세요.
- **Node.js 22 이상**이 필요합니다.
- **Mac의 관리자 비밀번호**가 필요합니다. `tapflow setup`이 Homebrew와 JDK를 설치하고 Xcode 설정을 마무리할 때 sudo 비밀번호를 요청합니다.
- **Apple 계정**이 필요합니다. App Store나 Apple 개발자 사이트에서 Xcode를 다운로드하려면 로그인해야 합니다.
- **테스트할 빌드**가 필요합니다. iOS는 시뮬레이터용 `.app.zip` 또는 `.tar.gz`/`.tgz` 파일을 사용하고 Android는 `.apk` 파일을 사용합니다. 실제 기기용 `.ipa`는 업로드할 수 없습니다. Android APK를 Apple Silicon 에뮬레이터에 설치하려면 `arm64-v8a` ABI가 필요합니다. 아직 빌드가 없다면 앱 개발자에게 시뮬레이터 또는 에뮬레이터용 빌드를 요청하세요. CI에서 빌드를 만들고 업로드하는 방법은 [CI에서 빌드 올리기](/ko/operate/ci-distribution)를 참고하세요.
:::

<a id="_1-tapflow-설치"></a>

## 1. tapflow 설치 {#_1-install-tapflow}

::: code-group

```sh [npm]
npm install -g tapflow
```

```sh [yarn]
yarn global add tapflow
```

```sh [pnpm]
pnpm add -g tapflow
```

:::

<a id="_2-환경-준비"></a>

## 2. 환경 준비 {#_2-set-up-the-environment}

시뮬레이터와 에뮬레이터를 실행할 Mac에서 필요한 환경을 한 번에 설치하세요.

```sh
tapflow setup
```

`tapflow setup`은 무언가를 설치하기 전에 매번 먼저 묻습니다. Xcode는 직접 설치할 수 없어서 App Store를 열어 줍니다. Xcode를 설치한 뒤 Enter를 누르면 설정이 계속됩니다. [Apple 개발자 사이트](https://developer.apple.com/xcode/)에서도 Xcode를 받을 수 있습니다. iOS 설정 중에 macOS가 두 가지 승인 창을 표시할 수 있습니다.

- **오디오 녹음 권한**: 기기 소리를 브라우저로 보내는 데 필요합니다. **Allow**를 클릭하세요.
- **시스템 확장 승인**: iOS 네트워크 제어에 쓰는 네트워크 필터가 시스템 확장이라서 macOS가 승인을 요청합니다. 승인하지 않으면 설정이 `SETUP INCOMPLETE`로 끝나고 남은 작업이 표시됩니다. 승인 없이도 네트워크 제어를 제외한 모든 기능이 작동합니다.

한 플랫폼만 설정하려면 `tapflow setup ios` 또는 `tapflow setup android`를 실행하세요.

설정이 끝나면 `tapflow doctor`를 실행해 확인하세요. 각 단계의 작업은 [환경 준비](/ko/operate/environment-setup)를 참고하세요.

<a id="_3-tapflow-설정-선택"></a>

## 3. tapflow 설정(선택 사항) {#_3-configure-tapflow-optional}

기본값인 터널 없음, HTTP, Lean 모드 끔으로 충분하다면 이 단계를 건너뛰세요. 설정 파일이 없어도 `tapflow start`는 기본값으로 실행됩니다.

```sh
tapflow init
```

`tapflow init`은 터널, 스트리밍 성능(HTTP 또는 HTTPS), Lean 모드를 묻고 답을 `tapflow.config.json`에 저장합니다. 코딩 에이전트에게 tapflow를 알려 주는 `AGENTS.md`도 함께 만듭니다. 포트, SMTP, 비밀 값처럼 묻지 않는 설정은 이 파일이나 환경 변수로 바꿉니다. [tapflow 설정](/ko/operate/configure)을 참고하세요.

<a id="_4-릴레이-에이전트-시작"></a>

## 4. 릴레이와 에이전트 시작 {#_4-start-the-relay-agent}

같은 Mac에서 다음 명령을 실행하세요.

```sh
tapflow start
```

`tapflow start`는 먼저 설치, 설정, 데이터 경로를 출력합니다. 릴레이와 에이전트가 준비되면 아래와 같은 배너가 나타납니다. Mac에서는 `ios` 에이전트가 항상 연결되고, Android 환경(adb)이 설치되어 있으면 `android` 에이전트도 함께 연결됩니다. 첫 번째 에이전트가 연결에 실패하면 `start`는 오류 배너를 표시하고 중단됩니다. 다른 에이전트가 이미 연결된 뒤에 연결에 실패한 에이전트는 ⚠ 줄에 표시되고 나머지는 계속 실행됩니다.

```text
  →  Relay started on http://localhost:4000

  ✓  Connecting ios agent…

  ┌─────────────────────────────────────────────┐
  │  ✓  TAPFLOW READY                           │
  └─────────────────────────────────────────────┘
     Relay  : http://localhost:4000
     Open http://localhost:4000 in your browser.
     Press Ctrl+C to stop.
```

터미널을 열어 두세요. `Ctrl+C`를 누르면 릴레이와 에이전트가 함께 종료됩니다.

::: tip 다른 서버에서 릴레이 실행
`tapflow relay start`와 `tapflow agent start`를 사용하세요. [배포 방식 선택](/ko/operate/deployment)을 참고하세요.
:::

<a id="_5-관리자-계정-생성"></a>
<a id="_1-관리자-계정-생성"></a>

## 5. 관리자 계정 만들기 {#_5-create-the-admin-account}

tapflow에는 기본 계정이 없습니다. 첫 번째 계정에는 Admin 역할이 부여됩니다. 이 Mac의 브라우저에서 계정을 만드세요.

1. 이 Mac의 브라우저에서 `http://localhost:4000`을 엽니다. 아직 계정이 없으므로 **Set up tapflow** 페이지(`/setup`)가 나타납니다.
2. **Admin email**, **Password**(8자 이상), **Confirm password**를 입력합니다.
3. **Create admin account**를 클릭합니다. 로그인 페이지로 이동합니다.

<a id="_2-로그인"></a>
<a id="_6-대시보드-열기"></a>

로그인 페이지에서 방금 만든 이메일과 비밀번호를 입력하고 **Sign in**을 클릭합니다. App Center가 열립니다.

::: warning 첫 번째 계정은 이 Mac에서만 만들 수 있습니다
다른 컴퓨터에서 페이지를 열면 입력 양식 대신 이 Mac에서 `tapflow admin init`을 실행하라는 안내가 나타납니다. 설정 페이지는 계정이 하나도 없을 때만 나타납니다. 이후 계정은 모두 초대를 받아 만듭니다.
:::

::: tip 브라우저가 없는 서버
터미널에서 `tapflow admin init`을 실행하세요. 명령이 이메일과 비밀번호를 입력받아 관리자 계정을 만듭니다. 먼저 릴레이가 실행 중이어야 합니다. 아무도 직접 입력할 수 없는 설치 환경이라면 `TAPFLOW_ADMIN_EMAIL`과 `TAPFLOW_ADMIN_PASSWORD`를 설정하세요. 릴레이가 시작될 때 계정을 만듭니다. [설정 파일](/ko/reference/configuration#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email)을 참고하세요.
:::

<a id="_4-첫-번째-앱-추가"></a>

## 6. 빌드 업로드 {#upload-your-build}

1. App Center의 오른쪽 위에서 **Upload build**를 클릭합니다.
2. **File** 영역을 클릭해 빌드를 선택하거나 해당 영역으로 파일을 끌어다 놓습니다.
3. **Upload**를 클릭합니다. **Build uploaded** 알림이 나타나고 빌드가 목록에 추가됩니다.

tapflow는 파일에서 bundle ID, 버전, 빌드 번호를 읽어 앱 항목을 만듭니다. 리뷰 상태, 첫 빌드를 올리기 전에 앱을 추가하는 방법, CI에서 업로드하는 방법은 [App Center](/ko/testing/app-center#upload-a-build)를 참고하세요.

<a id="_5-세션-시작"></a>

## 7. QA 세션 시작 {#start-a-session}

1. 방금 올린 빌드에서 **Start QA**를 클릭합니다.
2. **Select Mac** 페이지에서 이 Mac의 카드를 선택합니다.
3. **Select device** 페이지에서 기기를 클릭합니다. **Available** 상태인 기기를 선택하면 기기가 부팅됩니다.

기기가 켜지면 빌드가 자동으로 설치됩니다. 기기 옆 정보 카드에는 <strong>Starting device…</strong>가 표시된 뒤 <strong>Installing app…</strong>이 표시됩니다. 각 페이지의 자세한 내용은 [QA 세션](/ko/testing/qa-session)을 참고하세요.

## 8. 기기 화면 누르기 {#first-tap}

설치가 끝나면 툴바에 **Launch app** 버튼이 나타납니다. 버튼을 클릭해 앱을 여세요.

기기 화면을 클릭하면 탭이 되고 드래그하면 스와이프가 됩니다. 글자를 입력하려면 기기 화면을 한 번 클릭한 뒤 입력하세요. 앱이 반응하면 설정이 끝난 것입니다. 그 밖의 조작 방법은 [기기 조작](/ko/testing/device-controls)을 참고하세요.

## 9. 팀원 초대 {#invite-a-teammate}

팀원은 아무것도 설치할 필요가 없습니다. 초대 링크 하나로 가입하고 브라우저에서 테스트할 수 있습니다.

1. 대시보드 사이드바의 **Settings**에서 **Team**을 엽니다. Admin에게만 메뉴가 보입니다.
2. **Invite member**를 클릭한 뒤 **Email**과 **Role**을 설정합니다. 기본 역할은 **QA**입니다.
3. **Generate invite link**를 클릭합니다. 대화상자에 링크가 나타납니다.
4. 채팅이나 이메일로 팀원에게 링크를 보냅니다. 링크는 7일 동안 유효합니다.

초대 링크의 주소는 다음 순서로 정해집니다. `tapflow init`으로 터널을 설정했다면 시작 배너의 `Public :` 줄에 표시된 주소가 들어갑니다. 터널이 없으면 설정 파일의 `relay.url`이 들어가는데, 이 값이 `localhost`면 쓰지 않습니다. 둘 다 없을 때 이 Mac에서 `http://localhost:4000`으로 대시보드를 열었다면 `localhost` 대신 이 Mac의 LAN 주소가 들어갑니다. `/invite` 앞부분(예: `http://192.168.0.10:4000`)은 팀원이 이후에 사용할 대시보드 주소입니다.

네트워크 밖에 있는 팀원이 릴레이에 접속하려면 터널이 필요합니다. [외부 접속](/ko/operate/external-access)을 참고하세요. 역할별 권한과 팀원 관리 방법은 [팀·역할·토큰](/ko/operate/team-and-roles#invite-teammates)을 참고하세요.

## 다음 단계 {#next-steps}

- [팀원 시작 가이드](/ko/get-started/teammates): 초대받은 팀원이 가입하고 테스트하는 방법입니다. 초대 링크와 함께 보내세요.
- [수동 QA](/ko/testing): QA 세션에서 사용할 수 있는 딥 링크, 네트워크 제어, 녹화, 댓글 등의 기능을 확인하세요.
- [AI 에이전트 QA](/ko/ai-agents): AI 에이전트가 MCP로 기기를 조작해 테스트하도록 할 수 있습니다.
- [자동화 QA](/ko/automation): 저장한 플로우를 CI에서 AI 모델 없이 재생합니다.
- [CI에서 빌드 올리기](/ko/operate/ci-distribution): 수동으로 올리는 대신 CI가 빌드를 업로드하도록 설정합니다.
- [배포 방식 선택](/ko/operate/deployment): 릴레이를 별도 호스트에서 실행하거나 Mac을 추가합니다.
- [문제 해결](/ko/troubleshooting): 설치나 연결이 진행되지 않으면 `tapflow doctor` 출력과 함께 증상을 확인하세요.

## 옮겨진 섹션 {#moved-sections}

예전 최초 설정 페이지(`/dashboard/setup`)의 나머지 섹션은 아래 페이지로 옮겨졌습니다.

- [팀·역할·토큰](/ko/operate/team-and-roles)
  - <a id="_3-팀원-초대" data-moved-to="/ko/operate/team-and-roles#_3-팀원-초대"></a>[팀원 초대](/ko/operate/team-and-roles#_3-팀원-초대)
- [팀원 시작 가이드](/ko/get-started/teammates)
  - <a id="_6-팀원에게-공유하기" data-moved-to="/ko/get-started/teammates#_6-팀원에게-공유하기"></a>[팀원에게 공유하기](/ko/get-started/teammates#_6-팀원에게-공유하기)
