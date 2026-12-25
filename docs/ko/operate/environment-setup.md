---
title: 환경 준비
description: "tapflow doctor로 Mac의 환경을 확인하고 tapflow setup으로 빠진 항목을 설치하세요. iOS에는 Xcode와 시뮬레이터 런타임이, Android에는 JDK, Android SDK, AVD가 필요합니다."
---

# 환경 준비

tapflow에서 기기를 실행하는 Mac에는 iOS 시뮬레이터용 Xcode와 Android 에뮬레이터용 Android SDK가 필요합니다. `tapflow doctor`로 설치된 항목과 빠진 항목을 확인할 수 있으며 `tapflow setup`은 빠진 항목 대부분을 설치합니다. 이 페이지는 Mac 기준입니다. Linux나 Windows PC에서도 `tapflow setup android`와 `tapflow doctor android`를 쓸 수 있으며([시스템 요구사항 → Linux](/ko/operate/requirements#linux), [시스템 요구사항 → Windows](/ko/operate/requirements#windows)), setup은 SDK 설정을 Linux에서는 `~/.bashrc` 또는 `~/.zshrc`에 쓰고 Windows에서는 사용자 환경 변수에 씁니다.

## tapflow doctor로 확인 {#tapflow-doctor}

```sh
tapflow doctor
```

인자 없이 실행하면 Mac에서는 iOS를, 모든 머신에서는 Android를 확인합니다. 따라서 iOS에만 사용하는 Mac에서는 Android SDK가 없으면 검사에 실패합니다. 한 플랫폼만 확인하려면 플랫폼을 인자로 넘기세요.

```sh
tapflow doctor ios
tapflow doctor android
```

| 영역 | 확인 항목 |
|------|--------|
| 공통 | Node.js 버전, 포트 4000의 사용 가능 여부 |
| iOS | Xcode, `xcrun simctl`, 사용 가능한 시뮬레이터, 네트워크 필터의 설치 여부와 버전, 네트워크 훅과 심볼, Lean 모드 |
| Android | Android SDK, `adb`, `aapt`(build-tools), AVD, Lean 모드 |

각 줄에는 **✓**(준비 완료), **⚠**(주의 필요), **✗**(실패) 중 하나가 표시됩니다. <strong>✗</strong>가 있을 때만 명령이 코드 `1`로 종료되며 경고만 있으면 `0`으로 종료됩니다.

- 시뮬레이터가 없거나, Android 에뮬레이터는 설치되어 있는데 AVD가 없으면 경고가 표시됩니다. doctor를 실행할 때 기기가 실행 중일 필요는 없습니다.
- Xcode가 없거나 Xcode를 개발자 디렉터리로 선택하지 않았다면 iOS 항목에서는 Xcode, 네트워크 필터, 네트워크 훅만 확인합니다.
- Android SDK에 `cmdline-tools/latest`가 있어야 SDK를 찾은 것으로 판단합니다. `tapflow setup android`가 이 도구를 설치합니다.
- 포트 검사는 설정한 포트와 관계없이 항상 4000을 확인합니다. 릴레이가 이미 4000에서 실행 중이면 해당 줄이 실패하고 명령이 `1`로 종료됩니다. 릴레이를 중지한 상태에서 doctor를 실행하세요.

자동화에 사용할 때는 `--json`이 결과를 JSON으로 출력하고 같은 방식으로 종료됩니다.

```sh
tapflow doctor --json
```

## tapflow setup으로 설치 {#tapflow-setup}

<VideoPlayer src="/media/tapflow-setup.mp4" />

```sh
tapflow setup ios
tapflow setup android
```

인자 없이 실행하면 `tapflow setup`은 Mac에서 iOS를 설정하고 `adb`가 이미 설치된 경우에만 Android를 설정합니다. `adb`가 설치되지 않은 상태에서 터미널로 setup을 실행하면 <strong>Also set up Android? (adb not found)</strong>라고 묻습니다.

터미널에서 실행하면 setup은 대부분의 항목을 설치하기 전에 진행할지 묻고 설치합니다. 입력과 출력이 모두 터미널이어야 합니다. 파이프로 연결하거나 리디렉션하면(`tapflow setup | tee log` 또는 CI에서 실행하는 경우) 아무 작업도 하지 않고 빠진 단계마다 명령을 출력합니다. 남은 단계가 있으면 `1`로 종료됩니다. 빠진 것이 없는 환경이면 `0`으로 종료됩니다. 마지막에는 **SETUP COMPLETE**를 출력하거나 **SETUP INCOMPLETE**와 함께 남은 단계를 출력합니다.

### iOS {#ios}

1. **Homebrew**: 없으면 설치합니다.
2. **Xcode**: setup은 Xcode를 설치할 수 없어 App Store를 열어 줍니다. 거기서나 [Apple 개발자 사이트](https://developer.apple.com/xcode/)에서 Xcode를 설치한 뒤 Enter를 눌러 계속하세요.
3. **Xcode 활성화**: 필요할 때 Xcode를 개발자 디렉터리로 선택하기 전에 묻고 라이선스에 동의하고 최초 실행 설정을 진행하기 전에 한 번 묻습니다. 두 작업 모두 관리자 비밀번호가 필요합니다.
4. **시뮬레이터 런타임**: 시뮬레이터가 아직 없으면 다운로드합니다.
5. **오디오 권한**: 시뮬레이터 오디오에 필요한 권한을 미리 요청합니다([오디오](/ko/testing/audio#permission-one-time)).
6. **네트워크 확장**: iOS 네트워크 제어에 필요한 시스템 확장을 설치하며 macOS에서 승인을 요청합니다. 터미널 밖에서는 설치하지 않으므로 나중에 `tapflow migrate net-filter`를 실행합니다. [iOS 네트워크 확장](/ko/operate/network-extension)을 참고합니다.

### Android {#android}

1. **Homebrew**: 없으면 설치합니다.
2. **JDK**: JDK를 찾지 못하면 Homebrew로 Temurin을 설치합니다.
3. **Android SDK**: `~/Library/Android/sdk`에 명령줄 도구, platform-tools, 에뮬레이터, build-tools, android-35 시스템 이미지로 SDK를 구성하고 SDK 라이선스에 동의합니다. 이 단계는 먼저 묻지 않습니다. Android Studio 앱은 필요하지 않습니다.
4. **AVD**: AVD가 하나도 없으면 먼저 묻고 폼 팩터마다 하나씩 최대 네 개를 만듭니다. `tapflow-compact`, `tapflow-phone`, `tapflow-large`, `tapflow-tablet`입니다. AVD가 하나라도 있으면 만들지 않습니다.

setup은 사용하는 셸에 따라 `~/.zshrc` 또는 `~/.bashrc`에 두 가지 설정도 씁니다. `ANDROID_HOME`을 SDK로 설정하고 SDK의 `platform-tools`와 `emulator` 디렉터리를 `PATH`에 추가합니다. 다른 셸을 사용한다면 직접 추가하세요. setup을 실행한 터미널에는 설정이 반영되지 않으므로 새 터미널을 열거나 `exec $SHELL`을 실행한 뒤 `tapflow doctor`로 확인하세요.

Linux에서는 Homebrew 없이 같은 순서로 `tapflow setup android`를 진행합니다. JDK를 찾거나 압축을 풀고, SDK 디렉터리로 `ANDROID_HOME`, `ANDROID_SDK_ROOT` 또는 `~/Android/Sdk`를 쓰며, 마지막에 KVM 하드웨어 가속을 확인합니다. 명령줄 도구의 압축을 풀려면 `unzip`이 필요합니다. x64 호스트가 필요합니다. Google의 Android SDK는 Linux arm64용 에뮬레이터 패키지를 제공하지 않으므로 에뮬레이터가 이미 설치되어 있지 않으면 arm64에서 설정을 중단하며, AVD는 `x86_64` 시스템 이미지를 사용합니다. 셸이 bash나 zsh이면 setup이 먼저 묻고 나서 `ANDROID_HOME`과 SDK 도구 폴더를 `~/.bashrc` 또는 `~/.zshrc`에 추가하고, 다른 셸이면 직접 추가할 줄을 안내합니다.

Windows PC에서는 `tapflow setup android`가 SDK를 `%LOCALAPPDATA%\Android\Sdk`에 설치합니다. `ANDROID_HOME` 또는 `ANDROID_SDK_ROOT`가 설정되어 있으면 그 경로를 쓰고, SDK 설정을 셸 파일 대신 사용자 환경 변수에 쓰며, 마지막에 하드웨어 가속을 확인합니다. [시스템 요구사항 → Windows](/ko/operate/requirements#windows)를 참고하세요.

<a id="디바이스-부팅은-자동입니다"></a>

## 세션을 열면 기기 시작 {#booting-is-automatic}

setup은 시작할 수 있는 기기를 준비하며 기기를 시작하지는 않습니다. 팀원이 기기에서 QA 세션을 열면 에이전트가 기기를 시작하므로 setup을 마친 뒤 직접 시작할 필요가 없습니다.
