---
title: Android 에뮬레이터
description: "시작되지 않거나 중지되는 에뮬레이터 스트림, 에뮬레이터 창보다 낮아 보이는 색상 채도, Mac이 무인 상태일 때 느려지는 에뮬레이터를 다룹니다."
---

# Android 에뮬레이터

스트림이 시작되지 않거나 중지되는 Android 에뮬레이터, 에뮬레이터 창과 색상이 다르게 보이는 경우, Mac이 무인 상태일 때 에뮬레이터가 느려지는 경우의 문제 해결 방법을 안내합니다.

## 스트림이 시작되지 않거나 중지됨 {#stream-does-not-start-or-encoder-crashes}

<a id="스트림이-시작되지-않거나-인코더-크래시"></a>

에뮬레이터가 부팅되지만 브라우저에 화면이 나타나지 않으면 AVD(Android Virtual Device)의 시스템 이미지를 확인하세요. tapflow는 Play Store가 없는 Google APIs 이미지(`google_apis`)의 AVD에서 작동하며 `tapflow setup android`도 이 이미지로 AVD를 만듭니다. Play Store가 있는 이미지(`google_apis_playstore`)에서는 에뮬레이터가 비정상 종료될 수 있습니다. AVD가 이 이미지를 사용한다면 `google_apis` 이미지로 AVD를 만드세요.

```sh
sdkmanager "system-images;android-35;google_apis;arm64-v8a"
avdmanager create avd -n Pixel_8 -k "system-images;android-35;google_apis;arm64-v8a"
```

Intel Mac에서는 `arm64-v8a` 대신 `x86_64`를 사용하세요. Intel Mac에서의 Android는 테스트되지 않았습니다.

실행 중이던 스트림이 닫히거나 오류로 끝나면 에이전트가 스스로 다시 시작합니다. 연결은 유지된 채 프레임만 오지 않는 스트림은 다시 시작하지 않습니다. 다시 시작에 실패하면 기기에 <strong>Boot failed:</strong>와 함께 다음 메시지 중 하나가 표시됩니다.

- `adb no longer lists the emulator`: adb가 에뮬레이터를 더 이상 찾지 못합니다. 보통 에뮬레이터가 중지되어 발생합니다. 기기를 다시 열어 부팅하세요.
- `scrcpy failed to restart`: 기기를 다시 여세요. 문제가 계속되면 에이전트를 다시 시작하세요.

## 에뮬레이터 창보다 색상의 채도가 낮아 보임 {#colors-look-different-from-the-emulator-less-saturated}

<a id="색이-에뮬레이터와-다르게-보임-채도가-낮음"></a>

tapflow에서는 Android 에뮬레이터 자체 창보다 색상의 채도가 약간 낮아 보일 수 있습니다. 정상이며 이 차이만으로 스트림이 손상됐다고 볼 수는 없습니다. 아래 측정에서는 tapflow의 색상이 에뮬레이터 창보다 디자인 원본에 더 가까웠습니다.

::: details 측정 예시
단색 주황색을 색상 선택기로 측정했습니다.

| 원본(Figma) | tapflow | 에뮬레이터 창 |
|----------------|---------|----------|
| `#FF8000` (G=128) | `#FF7700` (G=119) | `#FF6C00` (G=108) |

검정, 흰색, 순수한 빨강·초록·파랑은 세 곳에서 모두 일치했습니다. 주황색의 G 채널 값만 달랐습니다.
:::

## Mac이 무인 상태일 때 에뮬레이터가 느려짐 {#emulator-is-slow-when-the-mac-is-unattended}

<a id="무인-상태에서-에뮬레이터가-느려짐"></a>

`TAPFLOW_ALLOW_DISPLAY_SLEEP`이 설정되어 있지 않으면 에이전트는 Mac과 디스플레이가 잠자기 상태로 전환되지 않게 합니다([디스플레이가 잠자기 상태로 전환됨](/ko/troubleshooting/streaming#display-sleep)). 그래도 Mac이 무인 상태일 때 에뮬레이터가 느려진다면 다음 사항을 확인하세요.

| 확인할 것 | 이유 |
|-------|-----|
| **전원 어댑터 연결** | 배터리를 사용하면 macOS가 CPU 성능을 낮출 수 있으며 Mac이 잠자기 상태로 전환되지 않게 해도 성능은 낮아집니다. |
| **노트북 덮개 열림** | 보통 덮개를 닫으면 노트북이 잠자기 상태로 전환되며 에이전트가 이를 막을 수 없습니다. |
