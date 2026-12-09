---
title: 스트림 품질
description: "기기 스트림의 표시 품질을 결정하는 요소를 안내합니다. 브라우저가 사용하는 디코더(Smooth 또는 Standard), 접속 출발 주소에 따라 에이전트가 적용하는 해상도 제한, 제한을 변경하는 변수를 다룹니다."
---

# 스트림 품질 {#streaming-quality}

<a id="스트림-품질"></a>

tapflow는 보통 각 기기 화면을 H.264 영상으로 브라우저에 보냅니다. 화면 품질은 브라우저가 사용하는 디코더와 에이전트가 보내는 해상도에 따라 달라집니다. 둘 다 대시보드에서 정하는 값이 아닙니다. 브라우저가 릴레이에 접속하는 방식에 따라 결정되므로 릴레이를 [HTTPS](/ko/operate/https)로 제공하는 것이 품질을 개선하는 주된 방법입니다. 에이전트에서 해상도 제한을 변경할 수도 있습니다([아래](#tuning-the-resolution)).

## 프로필 {#profiles}

<a id="프로파일"></a>

대시보드에는 브라우저가 어떤 디코더를 쓰는지 나타내는 두 프로필 중 하나가 표시됩니다.

| 프로필 | 조건 | 디코더 |
|---|---|---|
| **Smooth** | 페이지가 HTTPS 또는 `localhost`에 있고 브라우저가 WebCodecs를 지원하는 경우 | WebCodecs. 브라우저와 컴퓨터가 지원하면 하드웨어로 디코딩 |
| **Standard** | 그 밖의 페이지 | WASM(tinyh264). 소프트웨어로 디코딩 |

QA 세션에서 기기 아래의 프레임 레이트 옆에 라벨이 표시됩니다. Smooth로 전환하는 데 필요한 조건을 확인하려면 **Standard**를 클릭하세요.

두 디코더 모두 WebGL2가 필요합니다. WebGL2가 없는 브라우저에는 iOS 기기 화면이 JPEG 이미지로 전송되고 Android 기기 화면은 전송되지 않습니다.

## 해상도 {#resolution}

해상도 제한은 세션을 시작하는 사람의 브라우저가 어디에서 접속했는지에 따라 달라집니다. 릴레이가 그 브라우저의 주소를 보고 에이전트가 그 주소에 따라 해상도를 제한합니다. 세션 화면을 보는 사람은 모두 같은 스트림을 받으며 각 브라우저는 자체 디코더로 스트림을 디코딩합니다.

| 세션을 시작하는 사람의 브라우저 | 제한(긴 변 기준) |
|---|---|
| `localhost`가 아닌 LAN 주소에서 일반 HTTP로 접속 | 1280 px |
| LAN 주소에서 HTTPS로 접속하거나 릴레이 호스트의 `localhost`에서 접속 | 제한 없음: 네이티브 해상도 |
| LAN 밖의 주소에서 HTTP 또는 HTTPS로 접속 | 1000 px |

기기 화면이 제한보다 작으면 원래 크기로 보냅니다.

릴레이는 다음 주소를 LAN 주소로 판단합니다.

- `localhost`: `127.0.0.1`과 `::1`
- 사설·링크 로컬 IPv4 범위: `10.x`, `172.16.x`부터 `172.31.x`, `192.168.x`, `169.254.x`
- `fc`, `fd`, `fe80`으로 시작하는 IPv6 주소

tailnet의 `100.x`를 포함한 다른 모든 주소는 LAN 밖의 주소입니다.

`tapflow flow run`이나 AI 에이전트가 브라우저 없이 시작한 세션에는 일반 HTTP 페이지와 같은 제한이 적용됩니다. LAN에서 시작한 경우 제한은 1280 px입니다.

## 배포 구성별 프로필 {#how-your-deployment-maps-to-a-profile}

<a id="배포-방식에-따른-프로파일"></a>

| 구성 | 팀원이 받는 스트림 |
|---|---|
| LAN의 릴레이에 일반 HTTP로 접속 | Standard, 최대 1280 px |
| LAN의 릴레이에 HTTPS로 접속 | Smooth, 네이티브 해상도 |
| 터널을 통한 HTTPS 접속(`tailscale serve` 또는 VPS + rathole) | Smooth, 네이티브 해상도 |
| 일반 HTTP를 사용하는 기본 Tailscale 주소 | Standard, 최대 1000 px |

`tailscale serve`나 rathole로 접속한 팀원은 HTTPS에서 네이티브 해상도를 받고 일반 HTTP에서는 1280 px로 제한된 스트림을 받습니다. 이런 터널로 접속하는 팀원의 해상도를 낮추려면 두 가지 방법을 사용할 수 있습니다.

- 에이전트에서 `TAPFLOW_MAX_SIZE`를 설정해 LAN을 포함한 모든 연결의 해상도를 제한하세요([아래](#tuning-the-resolution)).
- 릴레이 호스트의 `TAPFLOW_TRUSTED_PROXIES`에 릴레이 앞에 있는 프록시를 설정하세요. 그러면 릴레이가 프록시에서 전달한 원래 주소로 각 접속자를 판단하고 LAN 밖의 접속자에게는 LAN 외부 제한이 적용됩니다. 기본 제한은 1000 px입니다.

## 해상도 조정 {#tuning-the-resolution}

<a id="해상도-튜닝"></a>

해상도 제한은 에이전트가 적용하므로 에이전트를 실행하는 머신에서 다음 변수를 설정하세요. 보통 기기를 실행하는 Mac입니다. `tapflow start` 또는 `tapflow agent start`를 실행하는 셸이나 그 tapflow 설치가 사용하는 데이터 디렉터리의 `.env`에 설정하세요. 릴레이 전용 호스트는 이 변수를 무시합니다.

| 변수 | 기본값 | 설명 |
|---|---|---|
| `TAPFLOW_MAX_SIZE` | 없음 | 모든 연결과 플랫폼에 적용할 제한입니다. 긴 변 기준의 px 단위입니다. 위의 제한을 대체하며 `0`이면 아래 플랫폼 변수로 제한하지 않는 한 네이티브 해상도로 보냅니다. |
| `TAPFLOW_MAX_SIZE_LAN` | `1280` | LAN에서 일반 HTTP로 접속할 때의 제한입니다. |
| `TAPFLOW_MAX_SIZE_EXTERNAL` | `1000` | LAN 밖의 주소에 적용할 제한입니다. |
| `TAPFLOW_IOS_MAX_SIZE` | 없음 | `TAPFLOW_MAX_SIZE`와 같지만 iOS에만 적용합니다. `TAPFLOW_MAX_SIZE`보다 우선합니다. |
| `TAPFLOW_ANDROID_MAX_SIZE` | 없음 | `TAPFLOW_MAX_SIZE`와 같지만 Android 에뮬레이터에만 적용합니다. `TAPFLOW_MAX_SIZE`보다 우선합니다. |
| `TAPFLOW_ANDROID_FPS` | `30` | Android 에뮬레이터의 프레임 레이트 제한입니다. |

스트림은 에이전트와 릴레이 사이의 연결에도 영향을 받습니다. 같은 유선 LAN에 두세요([에이전트 설정](/ko/operate/agents#start-the-agent)).

## 관련 문서 {#related}

- [HTTPS](/ko/operate/https): 팀원이 Smooth를 사용하도록 설정하는 방법을 안내합니다.
- [스트림이 지연되거나 버벅임](/ko/troubleshooting/streaming#stream-lag): 스트림이 지연되거나 버벅일 때의 해결 방법을 안내합니다.
