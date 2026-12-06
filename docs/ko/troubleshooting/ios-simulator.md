---
title: iOS 시뮬레이터
description: "Intel Mac에서 spawn unknown error가 발생하는 iOS 시뮬레이터, Xcode 업데이트 후 CoreSimulator 서비스 버전 불일치, 디스크에서 찾을 수 없는 시뮬레이터, iOS 17 이하에서 자모로 분리되는 한글 입력을 다룹니다."
---

# iOS 시뮬레이터

열거나 부팅할 수 없는 iOS 시뮬레이터와 자모로 분리되는 한글 입력의 문제 해결 방법을 안내합니다.

## 기기를 열 때 `spawn unknown error`가 발생함 {#spawn-unknown-error}

iOS 에이전트는 별도 프로그램으로 시뮬레이터를 조작하는데 이 프로그램은 Apple Silicon용으로만 빌드되어 있습니다. 그래서 Intel Mac에서는 macOS가 이 프로그램의 실행을 거부하고 iOS 기기를 열 때 `spawn unknown error`(Node의 표현으로는 `Unknown system error -86`)가 발생합니다. 터미널에서 Mac을 확인하세요.

```bash
uname -m
sysctl -n sysctl.proc_translated
```

- `uname -m`이 `x86_64`를 출력하고 `sysctl`이 `0`이나 오류를 출력하거나 아무것도 출력하지 않으면 Intel Mac입니다. 이 Mac에서는 iOS 에이전트를 실행할 수 없으므로 Apple Silicon Mac에서 실행하세요. 릴레이와 대시보드는 그대로 둘 수 있습니다. Intel 지원은 [#464](https://github.com/jo-duchan/tapflow/issues/464)에서 추적 중이며 일정은 정해지지 않았습니다. [시스템 요구사항](/ko/operate/requirements#ios)도 참고하세요.
- `uname -m`이 `arm64`를 출력하면 Apple Silicon Mac입니다.
- `sysctl`이 `1`을 출력하면 Apple Silicon Mac이며 터미널이 Rosetta에서 실행 중입니다. 그래서 `uname -m`이 `x86_64`를 출력한 것입니다.

Apple Silicon Mac에서 오류가 발생했다면 Intel 제한이 원인은 아닙니다. 에이전트 출력을 첨부해 [이슈를 등록하세요](https://github.com/jo-duchan/tapflow/issues).

## CoreSimulator 서비스 버전이 일치하지 않음 {#ios-simulator-service-version-mismatch}

Xcode를 업데이트한 뒤에도 이전 Xcode의 시뮬레이터 서비스가 실행 중일 수 있습니다. 이 경우 시뮬레이터 명령이 `Service version (X) does not match expected service version (Y)` 또는 `CoreSimulator.framework was changed`와 함께 실패합니다.

에이전트는 서비스를 다시 시작하고 실패한 명령을 한 번 더 실행합니다. 그래도 실패하면 기기에 <strong>Boot failed:</strong>와 함께 `CoreSimulatorService version mismatch`로 시작하는 메시지가 표시됩니다. 에이전트를 실행하는 macOS 계정으로 서비스를 직접 중지하고 기기를 다시 여세요. 이 명령은 그 계정의 시뮬레이터 서비스를 중지하므로 에이전트가 실행하는 다른 시뮬레이터도 멈출 수 있습니다. 팀원이 쓰던 세션도 마찬가지입니다.

```sh
killall -9 com.apple.CoreSimulator.CoreSimulatorService
```

## 시뮬레이터를 디스크에서 찾을 수 없음 {#simulator-data-missing}

Xcode 또는 macOS 업데이트로 이전 iOS 런타임이 제거되면 시뮬레이터의 데이터는 사라졌지만 기기 목록에는 남아 있을 수 있습니다. 이 시뮬레이터를 부팅하면 `Unable to boot device because it cannot be located on disk`와 함께 실패합니다.

누군가 기기를 열면 에이전트가 시뮬레이터를 초기화(erase)하고 한 번 더 부팅해 복구합니다. 초기화하면 데이터가 새로 만들어지므로 설치되어 있던 앱은 사라집니다. 에이전트가 복구하려고 시뮬레이터를 초기화하는 경우는 이 오류나 `data is no longer present`가 발생했을 때뿐입니다.

그래도 기기가 열리지 않으면 런타임이 사라진 시뮬레이터를 모두 삭제하세요. 다음 명령은 실패한 시뮬레이터뿐 아니라 런타임이 사라진 시뮬레이터를 모두 삭제합니다.

```sh
xcrun simctl delete unavailable
```

시뮬레이터 하나가 계속 실패하면 UDID로 삭제하고 Xcode에서 새로 만드세요. 아래 UDID는 예시이므로 `tapflow devices`에 표시되는 UDID로 바꾸세요.

```sh
xcrun simctl delete 822F00B0-D9CF-4B78-8EDD-6322974E4079
```

## iOS 17 이하에서 한글 입력이 자모로 분리됨 {#ios-17-and-earlier-—-korean-text-splits-into-individual-characters}

<a id="ios-17-이하-—-한글-입력-시-자모-분리"></a>

iOS 17 이하 시뮬레이터에서는 한글 자모가 음절로 조합되지 않아 "안녕"이 "ㅇㅏㄴㄴㅕㅇ"으로 입력됩니다. 이 버그는 tapflow가 아니라 iOS 17 이하 시뮬레이터의 키보드 입력에 있으며 Messages 같은 시스템 앱에서도 발생합니다. Xcode → Settings → Components에서 iOS 18 이상을 설치하고 그 버전의 시뮬레이터를 사용하세요.

::: details 참고 자료
- [React Native #41494](https://github.com/facebook/react-native/issues/41494)
- [Flutter #135825](https://github.com/flutter/flutter/issues/135825)
:::
