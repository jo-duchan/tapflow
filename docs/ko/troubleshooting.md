---
title: 문제 해결
description: "보이는 증상으로 tapflow 문제를 찾아 해결합니다. 에이전트와 Mac, 기기, 빌드, 스트림과 세션, 로그인 문제를 다룹니다. tapflow doctor로 Mac을 확인하고 릴레이 로그를 읽는 방법도 안내합니다."
---

# 문제 해결

아래에서 보이는 증상을 찾아 해결 방법으로 이동하세요. 일치하는 증상이 없다면 기기를 실행하는 머신에서 [`tapflow doctor`](#start-with-doctor)를 실행하고 릴레이 호스트에서 [릴레이 로그](#viewing-logs)를 읽으세요.

## 증상 찾기 {#symptoms}

### 에이전트와 Mac {#symptoms-agents}

| 보이는 증상 | 해결 방법 |
|---|---|
| 설치하거나 업데이트한 뒤 릴레이가 `Could not locate the bindings file`을 출력하고 중지됨 | [설치한 뒤 릴레이가 시작되지 않음](/ko/troubleshooting/install-and-agents#install-scripts-blocked) |
| 릴레이가 `Could not load the database module`을 출력하고 중지됨 | [릴레이가 데이터베이스 모듈을 불러오지 못함](/ko/troubleshooting/install-and-agents#database-module) |
| `tapflow agent start`가 **AGENT ALREADY RUNNING**, **CLAIM LEFT BY ANOTHER ACCOUNT** 또는 **NO PLATFORM AVAILABLE**을 출력하고 중지됨 | [에이전트가 시작할 때 중지됨](/ko/troubleshooting/install-and-agents#agent-connection-issues) |
| 에이전트가 대시보드에 나타나지 않거나 **CONNECTION FAILED**를 출력함 | [에이전트가 릴레이에 연결되지 않음](/ko/troubleshooting/install-and-agents#agent-cannot-connect-to-the-relay) |
| 에이전트가 `reconnecting in …`을 계속 로그에 남김 | [연결된 뒤 계속 재연결함](/ko/troubleshooting/install-and-agents#agent-keeps-reconnecting) |
| `tapflow doctor` 검사 항목이 실패함 | [`tapflow doctor` 검사가 실패함](/ko/troubleshooting/install-and-agents#tapflow-doctor-failures) |
| `tapflow init`이 **CONFIG KEPT**를 출력함 | [`tapflow init`이 CONFIG KEPT를 출력함](/ko/troubleshooting/install-and-agents#tapflow-init-says-config-kept) |
| 릴레이가 예상하지 못한 설정이나 데이터베이스를 사용함 | [릴레이가 예상하지 못한 설정이나 데이터베이스를 사용함](/ko/troubleshooting/install-and-agents#the-relay-is-using-a-configuration-or-database-you-did-not-expect) |
| iOS 네트워크 확장을 설치하거나 교체하는 동안 Mac의 네트워크가 끊김 | [필터를 교체하는 동안 Mac의 네트워크가 끊긴 경우](/ko/operate/network-extension#network-lost-on-replace) |

### 기기 {#symptoms-devices}

| 보이는 증상 | 해결 방법 |
|---|---|
| iOS 기기를 열 때 `spawn unknown error`가 발생함 | [기기를 열 때 `spawn unknown error`가 발생함](/ko/troubleshooting/ios-simulator#spawn-unknown-error) |
| Xcode 또는 macOS 업데이트 후 iOS 시뮬레이터가 부팅되지 않음 | [CoreSimulator 서비스 버전이 일치하지 않음](/ko/troubleshooting/ios-simulator#ios-simulator-service-version-mismatch), [시뮬레이터를 디스크에서 찾을 수 없음](/ko/troubleshooting/ios-simulator#simulator-data-missing) |
| iOS 시뮬레이터에서 한글 입력이 자모로 분리됨 | [iOS 17 이하에서 한글 입력이 자모로 분리됨](/ko/troubleshooting/ios-simulator#ios-17-and-earlier-—-korean-text-splits-into-individual-characters) |
| Android 에뮬레이터의 스트림이 시작되지 않거나 중지됨 | [스트림이 시작되지 않거나 중지됨](/ko/troubleshooting/android-emulator#stream-does-not-start-or-encoder-crashes) |
| Android 에뮬레이터 창보다 색상의 채도가 낮아 보임 | [에뮬레이터 창보다 색상의 채도가 낮아 보임](/ko/troubleshooting/android-emulator#colors-look-different-from-the-emulator-less-saturated) |
| Mac이 무인 상태일 때 에뮬레이터가 느려짐 | [Mac이 무인 상태일 때 에뮬레이터가 느려짐](/ko/troubleshooting/android-emulator#emulator-is-slow-when-the-mac-is-unattended) |
| 기기를 오프라인으로 전환할 수 없음 | [네트워크 제어 문제 해결](/ko/testing/network-control#troubleshooting) |

### 빌드 {#symptoms-builds}

| 보이는 증상 | 해결 방법 |
|---|---|
| 릴레이가 업로드를 거부함 | [릴레이가 업로드를 거부함](/ko/troubleshooting/builds#ios-build-upload-errors) |
| iOS 빌드가 업로드되지만 시뮬레이터에서 열리지 않음 | [iOS 빌드가 업로드되지만 열리지 않음](/ko/troubleshooting/builds#ios-build-does-not-open) |
| Android 빌드에 **Install failed: INSTALL_FAILED_NO_MATCHING_ABIS**가 표시됨 | [앱이 설치되지 않음(`INSTALL_FAILED_NO_MATCHING_ABIS`)](/ko/troubleshooting/builds#install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator) |
| APK가 **Unversioned**로 표시됨 | [APK가 Unversioned로 표시됨](/ko/troubleshooting/builds#an-apk-upload-shows-as-unversioned-or-merges-into-the-wrong-app) |

### 스트림과 세션 {#symptoms-stream}

| 보이는 증상 | 해결 방법 |
|---|---|
| 스트림이 지연되거나 버벅임 | [스트림이 지연되거나 버벅임](/ko/troubleshooting/streaming#stream-lag) |
| 스트림이 흐림 | [스트림이 흐림](/ko/troubleshooting/streaming#blurry-or-low-resolution-stream-on-lan) |
| 기기가 저절로 종료되거나 세션이 종료되었거나 시작할 수 없다는 알림이 표시됨 | [세션이 저절로 종료되거나 시작되지 않음](/ko/troubleshooting/streaming#session-issues) |

### 로그인과 토큰 {#symptoms-sign-in}

| 보이는 증상 | 해결 방법 |
|---|---|
| `tapflow admin init`이 **Already initialized**를 출력함 | [`tapflow admin init`이 Already initialized를 출력함](/ko/troubleshooting/accounts#tapflow-admin-init-fails-already-initialized) |
| **Invalid email or password**가 표시되며 로그인에 실패함 | [로그인에 실패함](/ko/troubleshooting/accounts#sign-in-fails) |
| 초대 링크에 **Invitation expired**가 표시됨 | [초대 링크가 만료됨](/ko/troubleshooting/accounts#invitation-link-expired) |
| 비밀번호 재설정 링크에 **Link expired**가 표시됨 | [비밀번호 재설정 링크가 만료됨](/ko/troubleshooting/accounts#password-reset-link-expired) |
| 초대 시 이메일이 이미 팀원으로 등록되어 있다고 표시됨 | [초대 시 이메일이 이미 팀원으로 등록되어 있다고 표시됨](/ko/troubleshooting/accounts#invite-already-a-member) |
| 업그레이드 후 모든 팀원이 로그아웃됨 | [업그레이드 후 모든 팀원이 로그아웃됨](/ko/troubleshooting/accounts#signed-out-after-upgrading) |
| 비밀번호 재설정 후 토큰이 작동하지 않음 | [비밀번호 재설정 후 토큰이 작동하지 않음](/ko/troubleshooting/accounts#tokens-revoked-by-reset) |
| 릴레이 로그에 계정들이 대소문자만 다르다는 경고가 표시됨 | [두 계정이 대소문자만 다름](/ko/troubleshooting/accounts#accounts-differ-in-case) |

## `tapflow doctor`부터 시작하기 {#start-with-doctor}

`tapflow doctor`는 머신에서 기기를 실행하는 데 필요한 사항을 플랫폼별로 확인하고 실패하거나 경고가 표시된 각 항목의 조치 방법을 출력합니다. 한 플랫폼만 확인하려면 `ios` 또는 `android`를 추가하세요.

```sh
tapflow doctor
tapflow doctor ios
```

출력된 안내만으로는 부족한 항목도 있습니다. 릴레이도 실행하는 Mac의 `Port 4000` 검사가 그 예입니다([`tapflow doctor` 검사가 실패함](/ko/troubleshooting/install-and-agents#tapflow-doctor-failures)). 전체 검사 항목은 [CLI 레퍼런스](/ko/reference/cli#tapflow-doctor)에 나와 있습니다.

## 릴레이 로그 읽기 {#viewing-logs}

<a id="로그-확인"></a>

`tapflow logs`는 릴레이의 최근 활동 로그를 읽으며 릴레이 호스트에서만 실행할 수 있습니다. 릴레이 호스트에서 실행하면 최근 100줄이 출력되고 `--lines`로 줄 수를 최대 500줄까지 지정할 수 있습니다. 이 로그가 릴레이의 출력 전부는 아닙니다. 예를 들어 시작할 때 출력되는 경고는 릴레이를 실행한 터미널, 서비스 관리자, 컨테이너의 출력에서만 볼 수 있습니다.

```sh
tapflow logs
tapflow logs --lines 200
```

릴레이가 Docker에서 실행 중이라면 Docker 호스트에서 `docker compose logs relay`를 실행하세요.

<!-- 다른 페이지로 옮겨 간 섹션의 예전 id. 화면에 보이지 않고, 이 id로 들어오면 data-moved-to로
     보낸다(theme/MovedAnchors.vue). docsMoves가 모든 대상이 있는지 검사한다. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="에이전트-연결-문제" data-moved-to="/ko/troubleshooting/install-and-agents#에이전트-연결-문제"></a>
<a id="agent-already-running" data-moved-to="/ko/troubleshooting/install-and-agents#agent-already-running"></a>
<a id="에이전트가-릴레이에-연결되지-않음" data-moved-to="/ko/troubleshooting/install-and-agents#에이전트가-릴레이에-연결되지-않음"></a>
<a id="tapflow-doctor-실패" data-moved-to="/ko/troubleshooting/install-and-agents#tapflow-doctor-실패"></a>
<a id="ios-항목이-모두-실패함" data-moved-to="/ko/troubleshooting/install-and-agents#ios-항목이-모두-실패함"></a>
<a id="xcode-not-found-—-xcode가-설치되어-있지-않은-경우" data-moved-to="/ko/troubleshooting/install-and-agents#xcode-not-found-—-xcode가-설치되어-있지-않은-경우"></a>
<a id="xcode-not-found-—-xcode는-설치되어-있지만-xcode-select가-설정되지-않은-경우" data-moved-to="/ko/troubleshooting/install-and-agents#xcode-not-found-—-xcode는-설치되어-있지만-xcode-select가-설정되지-않은-경우"></a>
<a id="실행-중인-시뮬레이터가-없는-경우" data-moved-to="/ko/troubleshooting/install-and-agents#실행-중인-시뮬레이터가-없는-경우"></a>
<a id="adb-not-found" data-moved-to="/ko/troubleshooting/install-and-agents#adb-not-found"></a>
<a id="tapflow-init이-config-kept라고-합니다" data-moved-to="/ko/troubleshooting/install-and-agents#tapflow-init이-config-kept라고-합니다"></a>
<a id="릴레이가-예상과-다른-설정이나-db를-씁니다" data-moved-to="/ko/troubleshooting/install-and-agents#릴레이가-예상과-다른-설정이나-db를-씁니다"></a>
<a id="spawn-unknown-error" data-moved-to="/ko/troubleshooting/ios-simulator#spawn-unknown-error"></a>
<a id="ios-simulator-service-version-mismatch" data-moved-to="/ko/troubleshooting/ios-simulator#ios-simulator-service-version-mismatch"></a>
<a id="simulator-data-missing" data-moved-to="/ko/troubleshooting/ios-simulator#simulator-data-missing"></a>
<a id="ios-17-이하-—-한글-입력-시-자모-분리" data-moved-to="/ko/troubleshooting/ios-simulator#ios-17-이하-—-한글-입력-시-자모-분리"></a>
<a id="ios-빌드-업로드-오류" data-moved-to="/ko/troubleshooting/builds#ios-빌드-업로드-오류"></a>
<a id="업로드-시-400-오류" data-moved-to="/ko/troubleshooting/builds#업로드-시-400-오류"></a>
<a id="install-failed-no-matching-abis-—-apple-silicon-에뮬레이터와-호환되지-않는-apk" data-moved-to="/ko/troubleshooting/builds#install-failed-no-matching-abis-—-apple-silicon-에뮬레이터와-호환되지-않는-apk"></a>
<a id="apk-업로드가-unversioned-로-표시되거나-다른-앱에-병합됨" data-moved-to="/ko/troubleshooting/builds#apk-업로드가-unversioned-로-표시되거나-다른-앱에-병합됨"></a>
<a id="android-에뮬레이터-문제" data-moved-to="/ko/troubleshooting/android-emulator"></a>
<a id="스트림이-시작되지-않거나-인코더-크래시" data-moved-to="/ko/troubleshooting/android-emulator#스트림이-시작되지-않거나-인코더-크래시"></a>
<a id="색이-에뮬레이터와-다르게-보임-채도가-낮음" data-moved-to="/ko/troubleshooting/android-emulator#색이-에뮬레이터와-다르게-보임-채도가-낮음"></a>
<a id="무인-상태에서-에뮬레이터가-느려짐" data-moved-to="/ko/troubleshooting/android-emulator#무인-상태에서-에뮬레이터가-느려짐"></a>
<a id="network-not-set-up" data-moved-to="/ko/operate/network-extension#network-not-set-up"></a>
<a id="_1-설치" data-moved-to="/ko/operate/network-extension#_1-설치"></a>
<a id="_2-승인" data-moved-to="/ko/operate/network-extension#_2-승인"></a>
<a id="_3-재시작이-필요한-경우" data-moved-to="/ko/operate/network-extension#_3-재시작이-필요한-경우"></a>
<a id="무엇이-설치돼-있는지-확인" data-moved-to="/ko/operate/network-extension#무엇이-설치돼-있는지-확인"></a>
<a id="그래도-안-될-때" data-moved-to="/ko/operate/network-extension#그래도-안-될-때"></a>
<a id="network-lost-on-replace" data-moved-to="/ko/operate/network-extension#network-lost-on-replace"></a>
<a id="network-stopped" data-moved-to="/ko/operate/network-extension#network-stopped"></a>
<a id="세션-관련" data-moved-to="/ko/troubleshooting/streaming#세션-관련"></a>
<a id="세션이-자동으로-종료됨" data-moved-to="/ko/troubleshooting/streaming#세션이-자동으로-종료됨"></a>
<a id="stream-lag" data-moved-to="/ko/troubleshooting/streaming#stream-lag"></a>
<a id="lan-유선-권장" data-moved-to="/ko/troubleshooting/streaming#lan-유선-권장"></a>
<a id="wi-fi에서-약-0-5초-주기로-끊기는-경우-awdl" data-moved-to="/ko/troubleshooting/streaming#wi-fi에서-약-0-5초-주기로-끊기는-경우-awdl"></a>
<a id="호스트-cpu·ram-부족" data-moved-to="/ko/troubleshooting/streaming#호스트-cpu·ram-부족"></a>
<a id="디스플레이-절전" data-moved-to="/ko/troubleshooting/streaming#디스플레이-절전"></a>
<a id="lan에서-화면이-흐리거나-해상도가-낮은-경우" data-moved-to="/ko/troubleshooting/streaming#lan에서-화면이-흐리거나-해상도가-낮은-경우"></a>
<a id="인증-관련" data-moved-to="/ko/troubleshooting/accounts"></a>
<a id="tapflow-admin-init-실패-already-initialized" data-moved-to="/ko/troubleshooting/accounts#tapflow-admin-init-실패-already-initialized"></a>
<a id="초대-링크가-만료됨" data-moved-to="/ko/troubleshooting/accounts#초대-링크가-만료됨"></a>
<a id="비밀번호-재설정-링크가-만료됨" data-moved-to="/ko/troubleshooting/accounts#비밀번호-재설정-링크가-만료됨"></a>
</div>
