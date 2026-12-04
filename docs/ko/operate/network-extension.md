---
title: iOS 네트워크 확장
description: "시뮬레이터를 실행하는 Mac에 iOS 네트워크 제어에 필요한 네트워크 확장을 설치하고 승인합니다. tapflow doctor로 상태를 확인하고 네트워크 확장이 볼 수 있는 정보, 제거 방법, 중단 시 복구 방법을 알아봅니다."
---

# iOS 네트워크 확장

iOS 시뮬레이터를 오프라인으로 전환하려면 시뮬레이터를 실행하는 Mac에 tapflow의 네트워크 확장을 설치해야 합니다. 이 페이지에서는 네트워크 확장을 설치하고 승인하는 방법, 상태를 확인하는 방법, 볼 수 있는 정보, 제거 방법, 중단 시 대처 방법을 안내합니다.

## 네트워크 확장 설치 {#network-not-set-up}

네트워크 확장은 tapflow에 포함되어 있으며 명령 하나로 설치할 수 있습니다. 명령을 실행하기 전에 다음 사항을 확인하세요.

- **Mac 앞에서 작업하세요.** macOS는 Mac에서 직접 관리자 비밀번호로 승인하도록 요청합니다. 브라우저에서 대신 승인할 수는 없습니다. 필터를 켜면 Mac에서 이미 열려 있는 연결이 잠시 끊길 수도 있습니다. SSH 세션도 포함됩니다.
- **기기와 릴레이를 중지하세요.** 시뮬레이터가 부팅되어 있거나 에뮬레이터가 연결되어 있거나 릴레이가 포트 4000에서 서비스를 제공 중이면 설치가 거부됩니다. 필터를 켜면 이 연결도 끊기기 때문입니다. 명령은 발견한 항목을 출력합니다(**DEVICES ARE IN USE**). 그래도 진행하려면 `tapflow migrate net-filter --ignore-running-devices`를 실행하세요.

### 1. 설치

처음 설정하는 Mac에서는 iOS 설정에 네트워크 확장이 포함됩니다. 설치 전에 진행할지 물으며 터미널에서 실행할 때만 설치합니다.

```sh
tapflow setup ios
```

이 기능이 생기기 전에 설정한 Mac이거나 나중에 설치하려면 다음 명령을 실행하세요.

```sh
tapflow migrate net-filter
```

이 Mac에 승인된 tapflow 네트워크 확장이 없다면 명령은 macOS가 승인을 요청할 때 승인 화면을 열어 줄지 먼저 묻습니다. 아니요로 답해도 설치는 진행되며 Ctrl+C 또는 Esc를 누르면 설치가 취소됩니다.

### 2. 승인

macOS가 승인 요청을 표시하면 **Open System Settings**를 선택합니다. 강조된 **OK**는 요청 창만 닫습니다. **System Settings → General → Login Items & Extensions → Network Extensions**에서 tapflow 항목의 필터를 켭니다. 이후 macOS가 tapflow의 네트워크 콘텐츠 필터링을 허용할지 물으면 허용합니다.

승인 화면을 열도록 답했다면 macOS가 승인을 기다릴 때 화면이 자동으로 열립니다. 명령은 창이 열렸는지 알 수 없으므로 위 경로도 출력합니다. macOS는 이미 승인을 기다리는 네트워크 확장에 다시 요청을 표시하지 않으므로 두 번째 실행에서는 이 화면으로 가는 것이 가장 빠릅니다.

명령은 macOS가 승인을 요청한 시점부터 최대 2분 동안 승인을 기다립니다. 그 안에 승인하면 필터가 켜지고 설치가 끝납니다.

그때까지 승인하지 않으면 이후 동작은 명령을 실행한 위치에 따라 달라집니다.

- **터미널에서 실행한 경우**: 설치 전에 승인 화면을 열지 묻지 않았다면 명령이 이때 묻습니다. 설치 전이든 이때든 거절하지 않았다면 2분 더 기다렸다가 승인하는 즉시 필터를 켭니다. 그 2분 동안 기기를 사용하기 시작하면 필터를 켜지 않고 중단하며 기기 이름을 출력합니다. 네트워크 확장은 승인됐지만 이 명령은 필터를 켜지 않습니다. 출력에 필터가 꺼져 있다고(OFF) 나오면 기기를 중지하고 명령을 다시 실행할 때까지 iOS 네트워크 제어를 사용할 수 없습니다. `--ignore-running-devices`를 붙이면 기기 사용 여부를 확인하지 않고 필터를 켭니다.
- **그 외의 경우** 또는 추가 2분이 지난 경우: **APPROVAL NEEDED**를 출력하고 종료합니다. 네트워크 확장을 승인한 다음 `tapflow migrate net-filter`를 다시 실행해 필터를 켜세요.

### 3. 재시작이 필요한 경우

이미 설치된 네트워크 확장을 교체할 때는 보통 Mac을 재시작해야 완료되며 명령은 **RESTART TO FINISH**를 출력하고 종료합니다. **재시작할 때까지는 이전 버전이 계속 실행됩니다.** 새 파일은 제자리에 있지만 macOS가 이전 네트워크 확장을 계속 실행하므로 대시보드에도 Mac이 설정되지 않은 상태로 계속 표시됩니다.

### 무엇이 설치돼 있는지 확인

```sh
tapflow doctor ios
```

네트워크 확장 상태는 두 줄에 표시됩니다. 둘 다 경고이며 doctor가 실패하지는 않습니다.

- **Network filter**: 네트워크 확장이 설치되고 승인되었는지, 필터가 켜져 있는지 표시합니다. 필터가 꺼져 있어도 다른 곳에서는 설치되고 승인된 상태로 표시되므로 이 줄에서 확인하세요.
- **Network filter version**: 네트워크 확장이 설치되고 승인되면 표시됩니다. 이 Mac의 버전과 현재 tapflow에 포함된 버전을 비교합니다.

**버전이 있는 항목은 두 가지입니다.** `/Applications`의 앱과 그 안의 시스템 확장입니다. 앱만 변경한 릴리스에서는 macOS가 실행 중인 필터를 교체하지 않으므로 두 버전이 다를 수 있습니다. 버전 표시 줄에는 어느 쪽이 오래되었는지 나옵니다.

| 오래된 항목 | 조치 |
|---|---|
| `/Applications`의 앱 | `tapflow migrate net-filter`를 실행하세요. 네트워크 확장을 교체하지 않고 새 앱을 복사하지만 필터를 껐다 켜므로 기기를 중지해야 합니다. 에이전트가 이 앱을 실행하므로 오래된 버전을 교체해야 합니다. |
| 네트워크 확장, 재시작 안내가 있는 경우 | Mac을 재시작하세요. 교체할 네트워크 확장은 설치되어 있으며 재시작하면 교체가 완료됩니다. |
| 네트워크 확장, 재시작 안내가 없는 경우 | `tapflow migrate net-filter`를 실행하세요. |
| 이 Mac이 더 최신 tapflow용으로 설정된 경우 | 이 Mac에서 tapflow를 업그레이드하세요. 최신 필터를 교체하면 필터에 의존하는 에이전트가 작동하지 않으므로 migrate는 이전 버전으로 되돌리기를 거부합니다. |

**앱이 사라졌지만 네트워크 확장이 계속 실행 중이면 tapflow는 재설치를 거부합니다.** 네트워크 확장의 버전만으로는 어떤 tapflow가 설치했는지 알 수 없습니다. 더 최신 tapflow가 설치했는지 알 수 없는 상태에서 덮어 설치하면 사용 중인 필터를 교체할 수 있습니다. 네트워크 확장이 실행되는 동안에는 어느 버전의 tapflow도 설치를 거부하므로 네트워크 확장을 제거한 뒤 다시 설치하세요. `tapflow doctor ios`와 실행을 거부한 명령이 다음 단계를 출력합니다.

1. 필터를 끕니다. 앱이 사라졌으므로 패키지 안의 프로그램을 사용합니다. 실행할 정확한 명령은 출력된 안내를 참고합니다.
2. System Settings → General → Login Items & Extensions → Network Extensions에서 TapflowNetFilter 옆의 ⋯ 버튼을 누르고 **Delete Extension**을 선택합니다. 앱이 이미 `/Applications`에서 사라졌어도 삭제할 수 있습니다.
3. Mac을 재시작합니다. 재시작하면 제거가 완료됩니다.

### 그래도 안 될 때

설치에 실패하면 명령은 <strong>The filter install did not finish (exit N).</strong>을 출력하고 `1`로 종료합니다. 숫자는 대개 필터 프로그램 자체의 종료 코드입니다.

| 코드 | 의미 |
|---|---|
| 1 | 활성화에 실패했습니다. |
| 2 | 네트워크 필터 설정을 읽을 수 없습니다. |
| 3 | 설정을 저장할 수 없습니다. System Settings에서 필터링을 거절한 경우도 포함됩니다. |
| 6 | 시스템 확장 관리자가 45초 안에 응답하지 않았습니다. |
| 8 | 필터 프로그램이 인자를 이해하지 못했습니다. |

`-1`은 프로그램이 시간 초과되었거나 실행되지 않았다는 뜻입니다. 승인 대기와 재시작 대기는 실패가 아닙니다. 각각 **APPROVAL NEEDED** 또는 **RESTART TO FINISH**를 출력하고 `0`으로 종료합니다.

**INSTALLED, BUT NOTHING IS FILTERING YET**은 설치가 수락되었지만 필터가 30초 안에 실행 중이라는 상태를 보고하지 않았다는 뜻입니다. Mac에서 새 연결을 맺을 수 없다면 명령의 안내에 따라 필터를 끄세요([아래](#network-lost-on-replace)).

필터 프로그램을 실행할 때마다 `/tmp/tapflow-netfilter-host.log`에 로그가 기록됩니다. macOS는 재시작할 때 이 로그를 지웁니다.

## 네트워크 확장이 볼 수 있는 정보 {#what-you-are-trusting}

<a id="무엇을-신뢰하게-되는가"></a>

네트워크 확장은 루프백(`localhost`)을 제외하고 **Mac이 새로 만드는 모든 연결**을 트래픽이 Mac을 떠나기 전에 전달받아 통과 여부를 결정합니다. 이는 tapflow가 요청하는 신뢰 중 가장 큰 부분입니다.

- **볼 수 있는 정보**: 연결을 연 프로세스를 확인해 시뮬레이터의 연결과 Mac 자체의 연결을 구분할 수 있으며 연결 대상 포트도 볼 수 있습니다. 연결로 전송하는 내용은 읽지 않습니다.
- **차단하는 연결**: 오프라인 상태인 시뮬레이터의 새 연결을 차단합니다. 다만 UDP 포트 53을 사용하는 DNS 조회는 통과시키며 그 시뮬레이터에서 TCP로 보내는 DNS 요청은 차단합니다. Mac 자체의 연결과 시뮬레이터에서 시작되었는지 확인할 수 없는 연결은 항상 통과시킵니다.
- **앱 내부**: tapflow는 네트워크 확장과 별도로 시뮬레이터에서 시작하는 앱에 라이브러리를 불러옵니다. 라이브러리는 앱에 기기가 오프라인이라고 알리고 앱의 열린 연결을 닫습니다.
- **Mac 외부로 보내는 정보**: 없습니다. 네트워크 확장은 Mac에서 통과 여부를 결정하며 기록하는 상태 파일도 Mac에 남습니다.
- **서명 주체**: tapflow의 Developer ID로 서명하며 Apple의 공증을 받았습니다.

**서명으로 증명할 수 있는 것과 없는 것.** 다음 두 명령으로 앱이 Developer ID로 서명되고 공증을 받았으며 서명 이후 변경되지 않았는지 확인할 수 있습니다.

```sh
codesign -dv --verbose=4 /Applications/TapflowNetFilter.app
spctl -a -vv /Applications/TapflowNetFilter.app
```

출력에서 두 줄을 확인하세요. `spctl`은 `accepted`와 `source=Notarized Developer ID`를 출력해야 합니다. `spctl`은 어떤 Developer ID로 서명한 앱이든 수락하므로 `codesign` 출력의 `TeamIdentifier`가 tapflow의 Team ID인 `6FBS3QP893`인지 확인해 서명 주체가 tapflow인지도 확인하세요.

이 명령들은 바이너리가 저장소의 Swift 소스로 빌드되었음을 증명하지는 **않습니다**. 앱은 tapflow 메인테이너의 Mac에서 빌드하고 서명한 뒤 저장소에 커밋하므로 소스만으로는 빌드를 재현할 수 없습니다. 직접 읽은 소스로 빌드한 바이너리를 원한다면 소스를 읽고 직접 빌드하세요. 유료 Apple Developer 계정이 필요합니다.

## 필터 끄기 또는 네트워크 확장 제거 {#remove-the-extension}

**필터를 끄는 것과 네트워크 확장을 제거하는 것은 다릅니다.** System Settings → General → Login Items & Extensions → Network Extensions에서 항목을 꺼도 네트워크 확장은 설치된 상태로 남습니다. 제거하려면 다음 단계를 따르세요.

1. 이 Mac에서 `tapflow start` 또는 `tapflow agent start`로 시작한 tapflow를 모두 중지합니다. 실행 중인 iOS 에이전트가 필터를 다시 켜기 때문입니다.
2. 필터를 끈 다음 앱을 삭제합니다. `&&`는 필터를 끄는 데 성공했을 때만 앱을 삭제합니다. `--off`가 실패하면 앱을 삭제하지 않습니다. 필터를 끄려면 앱이 필요합니다.

   ```sh
   /Applications/TapflowNetFilter.app/Contents/MacOS/TapflowNetFilter --off && rm -rf /Applications/TapflowNetFilter.app
   ```

3. 같은 System Settings 화면에서 TapflowNetFilter 옆의 ⋯ 버튼을 누르고 **Delete Extension**을 선택합니다. 앱이 사라진 뒤에도 목록에 남으므로 여기서 삭제할 수 있습니다.
4. Mac을 재시작합니다. 재시작하면 제거가 완료됩니다. 재시작 전까지 `systemextensionsctl list`에는 `terminated waiting to uninstall on reboot`로 표시됩니다.

`systemextensionsctl uninstall`은 사용할 수 없습니다. System Integrity Protection(SIP)이 켜진 Mac에서는 macOS가 이 명령을 거부합니다. `/Applications/TapflowNetFilter.app`만 삭제해도 네트워크 확장은 제거되지 않습니다. macOS는 앱이 사라진 네트워크 확장도 계속 실행하며 `tapflow doctor ios`는 그 상태를 별도로 보고합니다([Mac의 상태 확인](#무엇이-설치돼-있는지-확인)).

## 문제 해결

### 필터를 교체하는 동안 Mac의 네트워크가 끊긴 경우 {#network-lost-on-replace}

새 연결은 **`No route to host`** 오류와 함께 즉시 실패하지만 이미 열려 있던 연결은 계속 작동합니다. 따라서 브라우저는 멈춰도 다른 작업은 계속될 수 있습니다. 다음 명령을 실행하면 재시작하지 않고 네트워크를 복구할 수 있습니다.

```sh
/Applications/TapflowNetFilter.app/Contents/MacOS/TapflowNetFilter --off
```

이 명령으로 필터를 끕니다. 필터를 다시 켤 때까지 iOS 네트워크 제어를 사용할 수 없습니다. 마이그레이션을 다시 실행하면 필터가 켜집니다.

```sh
tapflow migrate net-filter
```

필터는 시뮬레이터의 연결뿐 아니라 Mac이 새로 만드는 모든 연결의 통과 여부를 결정합니다. 필터가 켜진 상태에서 중단되면 macOS는 확인되지 않은 새 연결을 통과시키지 않고 모두 차단합니다. 네트워크 확장을 교체하면 필터가 잠시 중단되므로 교체 중에 이런 일이 발생합니다.

`tapflow migrate net-filter`는 새 앱을 복사하기 전에 필터를 끄려고 시도하며 실패해도 계속 진행합니다. 네트워크 확장을 교체하기 전에는 필터를 다시 끄며 실패하면 교체하지 않고 중단한 뒤 그 사실을 알립니다. 중단할 때 필터가 꺼진 상태로 남았는지도 알립니다. 필터가 꺼져 있으면 네트워크는 작동하고 iOS 네트워크 제어만 사용할 수 없습니다. 첫 시도가 실패할 수 있으므로 마이그레이션 중에도 네트워크가 끊길 수 있습니다. SSH가 아닌 Mac 앞에서 명령을 실행하세요.

### 오프라인 기기가 스스로 네트워크에 다시 연결된 경우 {#network-stopped}

확인하는 동안 기기가 네트워크에 다시 연결되었다는 알림이 나오면 **지금까지 확인한 오프라인 동작을 다시 확인해야 합니다.** 트래픽이 통과하기 시작한 시점부터 알림이 표시된 시점까지 요청이 성공했을 수 있습니다.

중단된 것은 트래픽을 차단하던 Mac의 필터입니다. 필터가 꺼졌거나 필터 프로세스가 종료되어 macOS가 다시 시작하는 중입니다. 다시 시작하는 데 보통 약 6초가 걸리며 측정한 다섯 번 중 한 번은 21초가 걸렸습니다. 그동안 시뮬레이터의 트래픽은 통과합니다.

**확인**

```sh
tapflow doctor ios
```

**Network filter** 줄에 필터가 설치되지 않았거나 승인되지 않았거나 꺼져 있다고 표시되면 [설치 및 승인](#network-not-set-up) 단계로 돌아가세요. 필터가 꺼져 있어도 `systemextensionsctl list`에는 `[activated enabled]`로 표시되므로 이 목록에서는 필터가 꺼졌는지 알 수 없습니다.

doctor가 문제를 발견하지 못했는데 이런 일이 계속된다면 필터 프로세스가 반복해서 종료되는 것입니다. 로그는 `dev.tapflow.netfilter` 하위 시스템에 있습니다.

```sh
log show --last 10m --predicate 'subsystem == "dev.tapflow.netfilter"' --info --debug --style compact
```

**조치**

기기를 다시 오프라인으로 전환하고 처음부터 다시 확인하세요. 같은 알림이 계속 나타나면 원인을 찾기 전까지 그 Mac에서 확인한 오프라인 동작을 신뢰할 수 없으므로 그동안 다른 Mac을 사용하세요.

기능 자체는 [네트워크 제어](/ko/testing/network-control)를 참고하세요.
