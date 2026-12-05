---
title: 빌드와 업로드
description: "릴레이가 업로드를 거부한 이유와 변경할 사항, 업로드되지만 열리지 않는 iOS 빌드, INSTALL_FAILED_NO_MATCHING_ABIS와 함께 설치에 실패하는 앱, Unversioned로 표시되는 APK를 다룹니다."
---

# 빌드와 업로드

릴레이가 거부한 빌드 업로드, 업로드되지만 설치되지 않는 빌드, **Unversioned**로 표시되는 APK의 문제 해결 방법을 안내합니다. CI에서 업로드하는 방법은 [CI에서 빌드 올리기](/ko/operate/ci-distribution)를 참고하세요.

## 릴레이가 업로드를 거부함 {#ios-build-upload-errors}

<a id="ios-빌드-업로드-오류"></a>

<a id="업로드-시-400-오류"></a>

릴레이는 업로드를 거부하면 오류 메시지로 응답합니다. 대시보드에는 메시지가 알림으로 표시됩니다. CI에서 `curl -sSf`를 쓰면 응답 본문을 출력하지 않고 실패합니다. 메시지를 확인하려면 `-f` 대신 `--fail-with-body`(curl 7.76 이상)를 쓰거나 원인을 찾는 동안 `-f` 없이 요청을 한 번 실행하세요. `-f`가 없으면 업로드가 거부되어도 `curl`은 `0`으로 종료됩니다. 아래에서 메시지를 찾으세요.

| 메시지 | 할 일 |
|---|---|
| `iOS simulator builds must be in .app.zip or .tar.gz format.` | 실제 기기용으로 빌드된 `.ipa`를 업로드했습니다. `xcodebuild -sdk iphonesimulator`로 시뮬레이터용 빌드를 만든 뒤 `.app` 폴더를 zip으로 압축하세요. 클라우드 빌드 서비스에서 만든 시뮬레이터 빌드의 `.tar.gz`도 사용할 수 있습니다. |
| `Android emulator installs require an .apk.` | `.aab`를 업로드했습니다. `.apk`를 빌드하세요. |
| `Only .app.zip / .tar.gz (iOS) or .apk (Android) files allowed` | 파일 이름이 `.zip`, `.tar.gz`, `.tgz` 또는 `.apk`로 끝나지 않습니다. |
| `No .app directory found in the archive.` | `.app` 폴더는 압축 파일의 최상위에 있어야 합니다. 압축을 풀었을 때 `MyApp.app`을 포함한 폴더가 아니라 `MyApp.app`이 나와야 합니다. |
| `This build contains device-only slices.` | 앱에 시뮬레이터에서 실행할 수 있는 코드가 없습니다. 예를 들어 이전 32비트 기기용으로만 빌드된 경우입니다. `-sdk iphonesimulator`로 빌드하세요. |
| `Corrupt or invalid .tar.gz archive.` 또는 `Archive`로 시작하는 메시지 | `.tar.gz`가 손상되었거나 링크 또는 압축 파일 밖으로 나가는 경로가 들어 있거나 압축을 풀었을 때 릴레이의 허용 크기를 넘습니다. `.app` 폴더에서 링크 없이 다시 만드세요. 압축을 푼 크기가 너무 크다면 운영자에게 제한을 문의하세요. |
| `File exceeds the upload size limit` | 파일이 크기 제한을 넘었습니다. 운영자가 `TAPFLOW_MAX_BUILD_BYTES`를 설정하지 않았다면 제한은 500 MB입니다. 더 작은 빌드를 업로드하거나 운영자에게 제한을 높여 달라고 요청하세요. |
| `Not enough free disk space for this upload` | 릴레이 호스트에 파일을 저장할 공간이 없습니다. 예를 들어 오래된 빌드를 삭제해 릴레이 호스트의 공간을 확보하세요. |
| `version_name and build_number are at most 100 characters` | 두 필드에 보내는 값을 더 짧게 줄이세요. |
| `Unauthorized` (401) | 토큰이 없거나 잘못되었거나 만료 또는 폐기되었습니다. CI 단계에서 토큰을 넘기는지 확인하세요. 토큰이 만료되었거나 소유자가 비밀번호를 재설정했다면([비밀번호 재설정 후 토큰이 작동하지 않음](/ko/troubleshooting/accounts#tokens-revoked-by-reset)) 새 API 유형 토큰을 만들고([토큰 만들기](/ko/operate/ci-distribution#_1-generate-a-token)) CI 시크릿을 교체하세요. |
| `Insufficient scope` (403) | 토큰이 API 유형이 아닙니다. 유형을 **API**로 지정해 토큰을 만드세요(스코프 `view, builds:write`). |
| `Viewers have read-only access` (403) | 토큰 소유자 또는 로그인한 팀원이 Viewer입니다. 업로드하려면 QA, Developer 또는 Admin 역할이 필요합니다. |

## iOS 빌드가 업로드되지만 열리지 않음 {#ios-build-does-not-open}

릴레이의 업로드 검사는 시뮬레이터에서 실행할 코드가 없는 빌드만 찾아냅니다. 검사는 CPU 아키텍처만 보는데 최신 iPhone용 빌드와 시뮬레이터 빌드는 아키텍처(`arm64`)가 같아 둘을 구분하지 못합니다. 따라서 빌드는 업로드되지만 시뮬레이터에서 열리지 않습니다. `lipo`가 없는 릴레이 호스트(Linux 또는 Docker)에서는 이 검사를 건너뜁니다. 빌드가 업로드되지만 시뮬레이터에서 열리지 않으면 `-sdk iphonesimulator`로 빌드했는지 확인하세요.

## 앱이 설치되지 않음(`INSTALL_FAILED_NO_MATCHING_ABIS`) {#install-failed-no-matching-abis-—-apk-not-compatible-with-apple-silicon-emulator}

<a id="install-failed-no-matching-abis-—-apple-silicon-에뮬레이터와-호환되지-않는-apk"></a>

앱 설치에 실패하면 기기에 <strong>Install failed:</strong>와 함께 에뮬레이터 또는 시뮬레이터가 출력한 이유가 표시됩니다. Android에서 `INSTALL_FAILED_NO_MATCHING_ABIS`는 APK의 네이티브 코드가 에뮬레이터가 지원하는 ABI용으로 빌드되지 않았다는 뜻입니다. Apple Silicon Mac의 에뮬레이터는 `arm64-v8a` 이미지를 실행하므로 네이티브 코드가 있는 APK의 ABI(application binary interface)에 `arm64-v8a`가 포함되어야 합니다.

APK에 포함된 ABI를 확인하려면 Android build-tools의 `aapt`를 실행하세요.

```sh
aapt dump badging your-app.apk | grep native-code
```

`native-code` 항목이 없으면 APK에 네이티브 코드가 없으므로 ABI는 원인이 아닙니다. 항목에 ABI가 나열되어 있지만 `arm64-v8a`가 없다면 앱 빌드의 ABI 필터 또는 분할 설정에 `arm64-v8a`를 추가하고 APK를 다시 빌드하세요.

## APK가 Unversioned로 표시됨 {#an-apk-upload-shows-as-unversioned-or-merges-into-the-wrong-app}

<a id="apk-업로드가-unversioned-로-표시되거나-다른-앱에-병합됨"></a>

릴레이는 릴레이 호스트에 설치된 Android build-tools의 `aapt`로 APK의 이름, 버전, 패키지 이름을 읽습니다. build-tools가 없으면 이 정보를 읽을 수 없습니다.

- `app_id` 없이 업로드하면 버전 없이 **Unversioned**로 저장됩니다. 패키지 이름을 읽지 못한 빌드는 모두 같은 앱에 모입니다.
- `app_id`와 함께 업로드하면 `Android build-tools (aapt) not found on the relay host`와 함께 거부되므로 빌드가 잘못된 앱에 분류되지 않습니다.

확인하려면 릴레이 호스트에서 `tapflow doctor android`를 실행하고 `aapt (build-tools)` 항목을 읽으세요. Docker에서 실행하지 않는 릴레이라면 릴레이 호스트에 build-tools를 설치하고 다시 업로드하세요. Mac에서는 `tapflow setup android`로 Android SDK의 나머지 도구와 함께 설치합니다. SDK가 이미 있다면 `sdkmanager`로 build-tools만 추가할 수 있습니다.

```sh
sdkmanager --sdk_root="$ANDROID_HOME" "build-tools;35.0.0"
```

Docker에서 실행되는 릴레이에는 Android SDK가 없습니다. Docker 호스트에 build-tools를 설치해도 컨테이너에서는 쓸 수 없으므로 릴레이가 APK의 이름, 버전, 패키지 이름을 읽지 못합니다. 이때는 `app_id` 없이 업로드하세요. 빌드는 그 앱에 **Unversioned**로 저장됩니다. `app_id`와 함께 업로드하면 거부됩니다.

build-tools가 설치되어 있는데 `app_id`와 함께 업로드할 때 `Could not read the package name from the APK`와 함께 거부된다면 APK가 손상되었거나 릴레이가 `aapt`를 실행하지 못한 것입니다. 릴레이 호스트에서 `tapflow doctor android`의 `aapt (build-tools)` 항목에 표시된 `aapt`로 `aapt dump badging your-app.apk`를 실행하세요. 유효한 APK라면 `package: name=` 항목이 출력됩니다. 이때는 릴레이가 그 `aapt`를 실행하지 못한 것이므로 릴레이를 실행하는 사용자에게 실행 권한이 있는지 확인하세요. 파일에 대한 오류가 출력되면 APK를 다시 빌드하세요.
