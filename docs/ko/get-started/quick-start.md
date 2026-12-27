---
title: 빠른 시작
description: 운영자를 위한 튜토리얼입니다. Mac 한 대에 tapflow를 설치하고 Admin 계정을 만든 뒤 이미 있는 빌드를 업로드해 화면을 처음 탭합니다. 마지막으로 팀원을 초대하고 대시보드 주소를 보냅니다.
---

<a id="최초-설정"></a>

# 빠른 시작

Mac 한 대에 tapflow를 설치하고 브라우저에서 앱을 테스트합니다. 마지막 단계에서는 팀원을 초대해 같은 빌드를 테스트하게 할 수 있습니다.

팀원에게 이미 초대 링크를 받았다면 [팀원 시작 가이드](/ko/get-started/teammates)로 이동하세요.

::: info 시작하기 전에
- **Apple silicon(M 시리즈) Mac**: iOS에 필요합니다. Intel Mac에서는 tapflow로 iOS 시뮬레이터를 실행할 수 없습니다. Android 에뮬레이터는 Intel Mac에서도 실행되지만 tapflow는 그 환경에서 테스트하지 않았습니다.
- **tapflow를 테스트한 macOS 버전**: tapflow는 버전을 확인하지 않습니다. 다만 테스트한 macOS와 Xcode 버전은 [시스템 요구사항](/ko/operate/requirements)에 있는 버전뿐입니다.
- **[Node.js](https://nodejs.org/) 22.14 이상**: tapflow를 설치하기 전에 설치하세요.
- **Apple 계정(iOS만 해당)**: App Store 또는 Apple 개발자 사이트에서 Xcode를 다운로드할 때 필요합니다. Xcode가 없으면 2단계에서 `tapflow setup`이 App Store를 열어 줄지 묻습니다.
- **Mac의 관리자 비밀번호**: `tapflow setup`이 Homebrew와 JDK를 설치할 때와 Xcode 설정을 마무리할 때 묻습니다.
- **테스트할 앱 빌드**: iOS는 시뮬레이터용 `.app.zip`, `.tar.gz`, `.tgz`, Android는 `.apk`가 필요합니다. 실제 기기용 `.ipa`는 업로드할 수 없습니다. 네이티브 코드가 있는 APK를 Apple silicon Mac의 에뮬레이터에 설치하려면 ABI에 `arm64-v8a`가 있어야 합니다([자세히](/ko/troubleshooting/builds#install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator)). 아직 빌드가 없다면 앱 개발자에게 시뮬레이터 또는 에뮬레이터용 빌드를 요청하세요.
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

::: warning npm 12 이상, pnpm 10 이상
이 버전은 tapflow에 필요한 설치 스크립트를 차단하므로 위 명령으로 설치하면 릴레이가 시작되지 않습니다. 대신 [스크립트를 허용하는 명령](/ko/troubleshooting/install-and-agents#install-scripts-blocked)으로 설치하세요. 버전은 `npm --version` 또는 `pnpm --version`으로 확인합니다.
:::

<a id="_2-환경-준비"></a>

## 2. 환경 준비 {#_2-set-up-the-environment}

시뮬레이터와 에뮬레이터를 실행할 Mac에서 다음 명령을 실행하세요.

```sh
tapflow setup
```

인자 없이 실행하면 iOS를 준비합니다. Android 도구가 이미 설치되어 있으면 Android도 함께 준비하고 없으면 <strong>Also set up Android? (adb not found)</strong>를 묻습니다. 한 플랫폼만 설정하려면 대신 `tapflow setup ios` 또는 `tapflow setup android`를 실행하세요.

Android를 준비할 때는 Android SDK 도구와 패키지를 묻지 않고 설치하고 라이선스에도 자동으로 동의합니다. 반면 Homebrew, JDK, iOS 시뮬레이터 런타임, 네트워크 필터 설치와 관리자 권한이 필요한 Xcode 단계, 오디오 권한 요청, Android 에뮬레이터 생성 전에는 먼저 묻습니다.

**Xcode 설치:** `tapflow setup`은 Xcode 자체를 설치할 수 없습니다. 안내가 나오면 Enter를 눌러 App Store를 열고 Xcode를 설치한 다음 Enter를 다시 누르면 설정이 이어집니다. Xcode는 [Apple 개발자 사이트](https://developer.apple.com/xcode/)에서도 다운로드할 수 있습니다.

**macOS 권한 승인:** iOS 설정 중에 macOS가 오디오 녹음 허용을 요청할 수 있습니다. 기기의 소리를 브라우저로 보내는 데 필요하므로 **Allow**를 클릭하세요. iOS 네트워크 제어에 쓰는 시스템 확장인 네트워크 필터의 승인을 요청할 수도 있습니다. 네트워크 필터를 승인하지 않으면 설정이 `SETUP INCOMPLETE`로 끝나고 빠진 항목을 알려 줍니다. 네트워크 제어를 제외한 나머지 기능은 그대로 작동합니다.

설정이 끝나면 `tapflow doctor`를 실행해 환경을 확인하세요. 새 터미널을 열라는 안내가 나오면 먼저 새 터미널을 여세요. 각 단계에서 하는 일은 [환경 준비](/ko/operate/environment-setup)를 참고하세요.

<a id="_3-tapflow-설정-선택"></a>

## 3. tapflow 설정(선택) {#_3-configure-tapflow-optional}

모든 팀원이 이 Mac과 같은 네트워크에 있고 그 네트워크를 신뢰한다면 이 단계를 건너뛰어도 됩니다. 이 경우 `tapflow start`는 설정 파일 없이 기본값으로 실행됩니다. 외부 접속용 터널은 사용하지 않고 일반 HTTP를 사용하며 Lean 모드는 꺼져 있습니다. Lean 모드를 사용하면 시뮬레이터와 에뮬레이터가 각각 사용하는 메모리가 줄어 Mac에서 더 많이 실행할 수 있습니다. 일반 HTTP는 로그인 정보를 암호화하지 않고 보내므로 온전히 신뢰할 수 없는 네트워크라면 `init`이 스트리밍 성능을 물을 때 **Smooth**(HTTPS)를 선택하세요. 직접 관리하는 도메인이나 기존 인증서가 필요합니다([보안](/ko/reference/security#lan-first-architecture) 참고).

```sh
tapflow init
```

`tapflow init`은 터널, 스트리밍 성능, Lean 모드를 묻고 답변을 `tapflow.config.json`에 기록합니다. 스트리밍 성능(일반 HTTP 또는 HTTPS)은 터널을 사용하지 않기로 선택한 경우에만 묻고 Lean 모드는 기기를 실행할 수 있는 머신에서만 묻습니다. `tapflow.config.json`이 이미 있으면 파일을 유지하고 아무것도 묻지 않습니다. 포트와 SMTP 같은 다른 설정도 `tapflow.config.json`이나 환경 변수에 넣고 시크릿은 데이터 디렉터리의 `.env`에 넣습니다. [tapflow 설정](/ko/operate/configure)을 참고하세요.

`tapflow init`은 코딩 에이전트용 지침도 남깁니다. 이 지침이 있으면 [코딩 에이전트에게 설치한 tapflow에 대해 물어볼 수 있습니다](/ko/get-started/ask-ai#ask-from-your-install).

<a id="_4-릴레이-에이전트-시작"></a>

## 4. 릴레이와 에이전트 시작 {#_4-start-the-relay-agent}

같은 Mac에서 다음 명령을 실행하세요.

```sh
tapflow start
```

Android만 설정했다면 대신 `tapflow start --platform android`를 실행하세요. Xcode가 없으면 `ios` 에이전트가 실패하고 `android` 에이전트가 연결되기 전에 `start`가 종료됩니다.

먼저 설치, 설정, 데이터 경로를 출력하고 릴레이와 에이전트가 준비되면 아래와 같은 배너를 표시합니다. `ios` 에이전트가 먼저 시작하며 Xcode가 필요합니다. `adb`가 `PATH`에 있으면 `android` 에이전트도 시작합니다.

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

이 터미널은 열어 두세요. `Ctrl+C`를 누르면 릴레이와 에이전트가 함께 종료됩니다.

`start`가 대신 오류 배너를 표시하고 끝나거나 ⚠로 시작하는 줄에 에이전트 이름을 출력하면 `tapflow doctor`를 실행하고 [문제 해결](/ko/troubleshooting)을 참고하세요. ⚠ 줄이 표시된 뒤에도 릴레이와 다른 에이전트는 계속 실행됩니다.

::: tip 다른 서버에서 릴레이 실행
`tapflow relay start`와 `tapflow agent start`를 사용하세요. [배포 방식 선택](/ko/operate/deployment)을 참고하세요.
:::

<a id="_5-관리자-계정-생성"></a>
<a id="_1-관리자-계정-생성"></a>

## 5. Admin 계정 만들기 {#_5-create-the-admin-account}

tapflow에는 기본 계정이 없습니다. 첫 계정에는 Admin 역할이 부여되며 이 Mac의 브라우저에서 계정을 만듭니다.

1. 3단계에서 HTTPS를 선택하지 않았다면 이 Mac의 브라우저에서 `http://localhost:4000`을 엽니다. HTTPS를 선택했다면 `https://localhost:4000`을 엽니다. 인증서가 `localhost`가 아니라 도메인용이므로 브라우저가 경고를 표시합니다. 이 Mac에서는 경고를 무시하고 진행할 수 있습니다. 아직 계정이 없으므로 **Set up tapflow** 페이지(`/setup`)가 열립니다.
2. **Admin email**, **Password**(최소 8자), **Confirm password**를 입력합니다.
3. **Create admin account**를 클릭합니다. 로그인 페이지로 이동합니다.

<a id="_2-로그인"></a>
<a id="_6-대시보드-열기"></a>

로그인 페이지에서 방금 만든 이메일과 비밀번호를 입력하고 **Sign in**을 클릭하세요. App Center가 열립니다.

::: warning 첫 계정은 이 Mac에서만 만들 수 있습니다
다른 컴퓨터에서 페이지를 열면 입력 폼 대신 이 Mac에서 `tapflow admin init`을 실행하라는 안내가 표시됩니다. 설정 페이지는 계정이 없을 때만 표시되며 이후 계정은 모두 초대로 만듭니다.
:::

::: tip 브라우저가 없는 서버
터미널에서 `tapflow admin init`을 실행하세요. 이메일과 비밀번호를 입력하면 Admin 계정이 만들어집니다. 먼저 릴레이를 실행해야 합니다. `relay.url`이 설정되어 있으면 요청이 이 머신에서 나가도록 `--relay http://localhost:4000`을 붙이세요. HTTPS를 사용하는 릴레이에서는 이 명령으로 계정을 만들 수 없으므로 HTTPS를 설정하기 전에 실행하세요. Docker 이미지에는 CLI가 없으므로 대신 컨테이너에 `TAPFLOW_ADMIN_EMAIL`과 `TAPFLOW_ADMIN_PASSWORD`를 설정하세요. 릴레이가 시작하면서 계정을 만듭니다. [설정 파일](/ko/reference/configuration#create-the-first-admin-account-in-a-docker-container-tapflow-admin-email)을 참고하세요.
:::

<a id="_4-첫-번째-앱-추가"></a>

## 6. 빌드 업로드 {#upload-your-build}

1. App Center 오른쪽 위에서 **Upload build**를 클릭합니다.
2. **File** 영역을 클릭해 빌드를 선택하거나 파일을 영역에 끌어다 놓습니다.
3. **Upload**를 클릭합니다. **Build uploaded** 알림이 표시되고 빌드가 App Center 목록에 추가됩니다.

tapflow는 파일에서 bundle ID, 버전, 빌드 번호를 읽어 빌드를 해당 앱에 추가합니다. 앱이 없으면 새로 만듭니다. 첫 빌드를 업로드하기 전에 앱을 추가하려면 [App Center](/ko/testing/app-center#upload-a-build)를 참고하세요. 대신 CI에서 빌드를 업로드하려면 [CI에서 빌드 올리기](/ko/operate/ci-distribution)를 참고하세요.

<a id="_5-세션-시작"></a>

## 7. QA 세션 시작 {#start-a-session}

1. 방금 업로드한 빌드에서 **Start QA**를 클릭합니다.
2. **Select Mac** 페이지에서 이 Mac의 카드를 선택합니다.
3. **Select device** 페이지에서 기기를 클릭합니다. **Available** 상태의 기기는 선택하면 부팅됩니다.

기기가 켜지면 빌드가 자동으로 설치됩니다. 기기 옆 정보 카드에 <strong>Starting device…</strong>가 표시되고 이어서 <strong>Installing app…</strong>이 표시됩니다. 각 페이지의 자세한 내용은 [QA 세션](/ko/testing/qa-session)을 참고하세요.

## 8. 기기 탭하기 {#first-tap}

설치가 끝나면 툴바에 **Launch app** 버튼(재생 아이콘)이 나타납니다. 버튼을 클릭해 앱을 여세요.

기기 화면을 클릭하면 탭, 클릭한 채 끌면 스와이프입니다. 글자를 입력하려면 화면을 한 번 클릭하고 입력하세요. 앱이 이 동작에 반응하면 준비가 끝났습니다. 다른 조작은 [기기 조작](/ko/testing/device-controls)을 참고하세요.

## 9. 팀원 초대 {#invite-a-teammate}

팀원은 초대 링크로 가입하고 브라우저에서 바로 앱 빌드를 테스트할 수 있습니다. 따로 설치할 것은 없지만 팀에서 Tailscale로 접속한다면 팀원도 각자 컴퓨터에 Tailscale을 설치해야 합니다.

3단계에서 HTTPS를 선택했다면 링크를 만들기 전에 `relay.url`을 포트를 포함한 도메인으로 설정하고(예: `wss://tapflow.example.com:4000`, [설정 파일](/ko/reference/configuration) 참고) 실행 중인 `tapflow start`를 재시작하세요. 인증서는 도메인용이라 보통 이 Mac의 LAN 주소에는 맞지 않으므로 링크가 도메인을 써야 합니다.

1. 대시보드 사이드바에서 **Settings** 아래의 **Team**을 엽니다. Admin에게만 표시됩니다.
2. **Invite member**를 클릭한 뒤 **Email**을 입력하고 **Role**을 선택합니다. 역할은 기본으로 **QA**입니다.
3. **Generate invite link**를 클릭합니다. 대화상자에 링크가 표시됩니다. 팀원이 `/invite` 앞의 주소를 열 수 있는지 확인하세요(아래 참고).
4. 대화상자의 링크를 채팅이나 이메일로 팀원에게 보냅니다. 링크는 7일 동안 유효하며 한 번만 사용할 수 있습니다. tapflow에서 이메일을 보낼 수 있다면([SMTP](/ko/reference/configuration#smtp-설정)가 설정된 경우) 초대 이메일도 발송되지만 이메일의 링크에는 다른 주소가 사용될 수 있습니다(아래 참고).

`/invite` 앞부분(예: `http://192.168.0.10:4000`)은 팀원이 이후에도 사용할 대시보드 주소입니다. 대화상자의 링크에는 다음 중 위에서부터 처음 해당하는 주소를 사용합니다.

1. `tapflow init`으로 터널을 설정한 경우 배너의 `Public :` 줄에 있는 터널 주소.
2. 설정 파일의 `relay.url`. 단, `localhost` 같은 루프백 주소는 제외합니다.
3. 이 Mac에서 `localhost`로 대시보드를 연 경우 이 Mac의 LAN 주소.
4. 그 밖의 경우 대시보드를 연 주소.

초대 이메일의 링크는 대화상자의 링크와 주소가 다를 수 있습니다([배포 방식 선택](/ko/operate/deployment#internal-access-same-network) 참고). 이메일 링크가 `localhost`를 가리키면 팀원이 열 수 없으므로 대화상자의 링크를 보내세요.

네트워크 밖에 있는 팀원이 릴레이에 접속하려면 터널이 필요합니다. [외부 접속](/ko/operate/external-access)을 참고하세요. 각 역할이 할 수 있는 일과 팀원 관리 방법은 [팀·역할·토큰](/ko/operate/team-and-roles)을 참고하세요.

## 다음 단계 {#next-steps}

- [팀원 시작 가이드](/ko/get-started/teammates): 초대받은 팀원이 가입하고 테스트하는 방법을 안내합니다. 초대 링크와 함께 보내세요.
- [수동 QA](/ko/testing): 빌드를 골라 기기에서 테스트하고 발견한 내용을 공유하는 방법을 안내합니다.
- [AI 에이전트 QA](/ko/ai-agents): AI 에이전트가 MCP로 기기를 조작하며 테스트하는 방법을 안내합니다.
- [자동화 QA](/ko/automation): 저장한 플로우를 CI에서 AI 모델 없이 재생하는 방법을 안내합니다.
- [CI에서 빌드 올리기](/ko/operate/ci-distribution): 빌드를 직접 올리는 대신 CI에서 올리는 방법을 안내합니다.
- [배포 방식 선택](/ko/operate/deployment): 별도 호스트에서 릴레이를 실행하거나 Mac을 추가하는 방법을 안내합니다.
- [문제 해결](/ko/troubleshooting): 설치나 연결이 진행되지 않을 때 증상을 찾아 `tapflow doctor` 출력과 비교하세요.

<!-- 다른 페이지로 옮겨 간 섹션의 예전 id. 화면에 보이지 않고, 이 id로 들어오면 data-moved-to로
     보낸다(theme/MovedAnchors.vue). docsMoves가 모든 대상이 있는지 검사한다. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="_3-팀원-초대" data-moved-to="/ko/operate/team-and-roles#_3-팀원-초대"></a>
<a id="_6-팀원에게-공유하기" data-moved-to="/ko/get-started/teammates#_6-팀원에게-공유하기"></a>
</div>
