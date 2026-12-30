---
title: 시스템 요구사항
description: "릴레이 호스트, 기기를 실행하는 머신, 팀원의 브라우저에 필요한 환경을 안내합니다. Node.js 22.14, iOS용 Apple silicon Mac과 Xcode, Android용 Android SDK(Mac, Linux 또는 Windows PC)와 tapflow를 테스트한 macOS 및 Xcode 버전을 다룹니다."
---

# 시스템 요구사항

tapflow는 세 부분으로 구성됩니다. 세 부분을 한 머신에서 실행해도 되고 각각 다른 머신에서 실행해도 됩니다. 대시보드를 제공하는 tapflow 서버인 릴레이, 기기를 실행하는 머신(Mac 또는 Android만 쓰는 Linux·Windows PC)의 tapflow 에이전트, 팀원이 대시보드를 여는 브라우저입니다.

<a id="릴레이-서버"></a>

## 릴레이 {#relay-server}

- Node.js 22.14 이상이 필요합니다. Node.js 23은 23.6 이상이어야 합니다.
- x64 또는 arm64의 macOS, Linux, Windows를 사용할 수 있습니다. Linux는 Ubuntu 22.04나 Debian 12처럼 glibc 2.34 이상을 쓰거나 Alpine처럼 musl을 쓰는 배포판이어야 합니다. 그 밖의 시스템에서는 [릴레이의 데이터베이스 모듈을 따로 설치](/ko/troubleshooting/install-and-agents#database-module)하세요. 릴레이는 기기를 실행하지 않으므로 Xcode, 에뮬레이터, Apple silicon이 필요하지 않습니다.
- Android 빌드를 업로드할 때 앱 이름, 버전, 패키지 이름을 읽으려면 릴레이 호스트에 Android SDK build-tools의 `aapt`가 필요합니다. `aapt`가 없으면 특정 앱에 업로드한 `.apk`는 거부되고 앱을 지정하지 않고 업로드한 파일은 알 수 없는 앱으로 분류됩니다.
- 업로드한 iOS 빌드에 시뮬레이터용으로 빌드된 코드가 있는지는 Linux와 Docker를 포함한 모든 릴레이 호스트에서 확인합니다. 릴레이가 앱 실행 파일에서 각 슬라이스의 빌드 대상 플랫폼을 읽으므로 실제 기기용 빌드는 업로드할 때 거부됩니다. 배포 대상(deployment target)이 iOS 12 미만인 빌드처럼 플랫폼을 읽을 수 없는 빌드는 확인하지 않으므로 업로드된 뒤 열 때 실패할 수 있습니다([iOS 빌드가 업로드되지만 열리지 않음](/ko/troubleshooting/builds#ios-build-does-not-open)).

<a id="에이전트"></a>

## 기기를 실행하는 머신 {#agent}

tapflow 에이전트는 시뮬레이터와 에뮬레이터를 시작하고 릴레이로 스트리밍합니다. 어느 머신이든 릴레이와 마찬가지로 Node.js 22.14 이상(Node.js 23은 23.6 이상)이 필요합니다. Mac에서는 iOS와 Android를 함께 실행할 수 있고 Linux와 Windows PC에서는 Android만 실행합니다.

### iOS(Mac) {#ios}

- Apple silicon Mac이 필요합니다. 에이전트의 iOS 보조 프로그램은 arm64용으로만 빌드되므로 Intel Mac에서는 tapflow로 iOS 시뮬레이터를 실행할 수 없습니다. Intel 지원은 [#464](https://github.com/jo-duchan/tapflow/issues/464)에서 추적하고 있으며 일정은 정해지지 않았습니다.
- Xcode와 iOS 시뮬레이터 런타임을 설치해야 합니다. 런타임은 iOS 17 이상을 선택하세요. [네트워크 제어](/ko/testing/network-control)에 쓰는 것처럼 시뮬레이터 안에서 실행되는 tapflow 구성 요소 일부가 iOS 17 이상용으로 빌드되기 때문입니다. 사용 중인 Xcode에서 실행할 수 있는 iOS 버전은 Apple의 [Xcode 시스템 요구사항](https://developer.apple.com/xcode/system-requirements/) 표에 있는 **Simulator** 열에서 확인할 수 있습니다. tapflow는 iPhone과 iPad 시뮬레이터를 실행하지만 모든 iOS 버전에서 테스트하지는 않았습니다.
- tapflow는 macOS 26과 27에서 Xcode 26과 27로 테스트합니다. 에이전트는 버전을 확인하지 않지만 다른 버전은 테스트하지 않으므로 새 버전이 나오면 tapflow가 지원할 때까지 테스트한 버전을 계속 사용하세요.

### Android(Mac) {#android}

- tapflow는 Apple silicon Mac에서 테스트합니다. Intel Mac에서 Android 실행은 테스트하지 않았습니다.
- Android SDK와 `adb`, `emulator` 도구가 필요합니다. tapflow는 `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `~/Library/Android/sdk`와 `PATH`에서 SDK를 찾습니다.
- Android Virtual Device(AVD)가 필요합니다. `tapflow setup android`는 android-35 `google_apis` 이미지로 AVD를 만듭니다. Apple silicon에서는 `arm64-v8a` 이미지를 사용합니다. 다른 Android 버전이나 다른 휴대폰, 태블릿, 폴더블에서 테스트하려면 `google_apis` 이미지로 [AVD를 만드세요](/ko/operate/agents#create-an-avd). 모든 Android 버전에서 테스트하지는 않았습니다.

### Windows(Android 전용) {#windows}

Android 에뮬레이터만 사용한다면 Windows에서도 에이전트를 실행할 수 있습니다. Windows는 커뮤니티에서 지원하며 tapflow 메인테이너는 Windows에서 테스트하지 않습니다.

- x64 PC가 필요합니다. Android Emulator는 Windows on Arm에서 실행되지 않으므로 `tapflow setup android`는 이 환경에서 Android를 설정하지 않습니다.
- `tapflow setup android`는 JDK, Android SDK, AVD를 설치하고 하드웨어 가속을 확인합니다. AVD는 `x86_64` 시스템 이미지를 사용합니다.
- `tapflow doctor`는 `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `%LOCALAPPDATA%\Android\Sdk`에서 SDK를 찾습니다.
- Mac에서 Android 스트림에 사용하는 인코더는 Windows에서 실행되지 않으므로 에이전트는 Windows에서 대체 경로로 스트리밍합니다. Windows에서 에뮬레이터를 시작하고 스트리밍하는 과정은 검증되지 않았습니다.

### Linux(Android 전용) {#linux}

Android 에뮬레이터만 사용한다면 Linux에서도 에이전트를 실행할 수 있습니다. Linux는 커뮤니티에서 지원하며 tapflow 메인테이너는 Linux에서 테스트하지 않습니다.

- x64 PC가 필요합니다. Google의 Android SDK는 Linux arm64용 에뮬레이터 패키지를 제공하지 않으므로 `tapflow setup android`는 에뮬레이터가 이미 설치되어 있지 않으면 arm64에서 중단합니다.
- `tapflow setup android`는 JDK, Android SDK, AVD를 설치하고 KVM 하드웨어 가속을 확인합니다. 명령줄 도구의 압축을 풀려면 `unzip`이 필요합니다. AVD는 `x86_64` 시스템 이미지를 사용합니다.
- SDK는 `ANDROID_HOME`, `ANDROID_SDK_ROOT`가 설정되어 있으면 그 경로에, 둘 다 없으면 `~/Android/Sdk`에 설치합니다. `tapflow doctor`도 같은 위치를 찾습니다.
- 에뮬레이터 가속이 제대로 동작하려면 KVM이 필요합니다. setup은 KVM 사용 가능 여부를 안내하고, 쓸 수 없을 때는 확인할 항목을 알려 줍니다.
- Mac에서 Android 스트림에 사용하는 인코더는 Linux에서도 실행되지 않으므로 에이전트는 대체 경로로 스트리밍합니다. Linux에서 에뮬레이터를 시작하고 스트리밍하는 과정은 검증되지 않았습니다.

<a id="대시보드"></a>

## 브라우저 {#dashboard}

팀원은 일반적으로 사용하는 브라우저의 최신 버전이 필요합니다. 사무실 밖에서 접속하도록 [Tailscale](/ko/operate/external-access#tailscale-권장)을 설정하면 팀원 각자의 컴퓨터에도 Tailscale이 필요합니다.

macOS의 Firefox에서 iOS 시뮬레이터에 [텍스트를 붙여넣을 수 있습니다](/ko/testing/device-controls#clipboard).
