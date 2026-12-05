---
title: 리뷰 웹훅
description: "팀원이 대시보드에서 빌드를 Done 또는 Rejected로 표시하면 등록해 둔 URL로 tapflow가 POST 요청을 보냅니다. 전송 시점, tapflow.config.json이나 REST API로 엔드포인트를 등록하는 방법, 페이로드, 서명 검증, 요청을 보낼 수 있는 주소를 안내합니다."
---

# 리뷰 웹훅 {#webhooks}

<a id="웹훅"></a>

팀원이 대시보드에서 빌드를 **Done** 또는 **Rejected**로 표시하면 등록해 둔 URL로 tapflow가 POST 요청을 보내게 할 수 있습니다. 엔드포인트에서 요청을 받아 Slack 메시지를 게시하거나 릴리스의 다음 단계를 시작할 수 있으므로 팀의 판정을 직접 전달할 필요가 없습니다. 요청에는 빌드 ID, 플랫폼, 앱 버전, 새 상태가 담기며 앱 파일이나 화면은 담기지 않습니다.

## 전송 시점 {#when-it-fires}

<a id="발화-조건"></a>

<a id="동작-방식"></a>

웹훅은 App Center의 빌드 행에서 누군가 빌드의 [리뷰 상태](/ko/testing/app-center#review-status)를 **Done** 또는 **Rejected**로 변경할 때만 전송됩니다.

- [업로드](/ko/operate/ci-distribution#_2-upload-the-build)할 때 함께 보낸 상태로는 **Done** 또는 **Rejected**라도 웹훅이 전송되지 않습니다. 이후에는 토큰으로 상태를 변경할 수 없으므로 CI만으로는 웹훅을 보낼 수 없습니다.
- 이미 설정된 상태로 다시 설정하거나 **Backlog** 또는 **In Progress**로 변경해도 웹훅이 전송되지 않습니다.

전송 조건을 만족하는 변경마다 릴레이는 등록 방식과 관계없이 활성화된 엔드포인트마다 POST 요청을 한 번 시도합니다. 연결에 실패하거나 수신자가 오류로 응답하거나 5초 안에 응답이 오지 않아도 다시 보내지 않고 경고 로그만 남깁니다. 상태 변경 자체는 성공합니다.

## 엔드포인트 등록 {#register-an-endpoint}

<a id="엔드포인트-등록"></a>

`tapflow.config.json`에 엔드포인트를 등록하거나 REST API로 런타임에 추가합니다. 대시보드에는 웹훅 화면이 없습니다.

릴레이가 직접 접속할 수 있는 최종 URL을 입력합니다. 릴레이는 리디렉션을 따라가지 않으며 `localhost`로 요청을 보내지 않습니다. 릴레이 호스트 자체에서 수신한다면 호스트의 LAN 주소를 사용합니다([아래](#security)).

### tapflow.config.json에서 등록 {#declare-in-config-json-recommended}

릴레이 설정을 파일로 관리할 때 이 방법을 사용합니다. 릴레이 호스트의 `tapflow.config.json`에서 `webhooks` 배열에 항목을 추가합니다.

```json
{
  "webhooks": [
    { "url": "https://ci.internal/hooks/tapflow", "secretEnv": "TAPFLOW_WEBHOOK_SECRET_CI" }
  ]
}
```

| 키 | 설명 |
|---|---|
| `url` | POST 요청을 수신할 주소입니다(필수). |
| `secretEnv` | 서명에 쓸 시크릿이 담긴 환경 변수의 이름입니다. 선택 사항이지만 설정하세요([아래](#verifying-the-signature)). 변수에 값이 없으면 릴레이는 그 엔드포인트에 웹훅을 서명 없이 보냅니다. |
| `enabled` | `false`로 설정하면 이 엔드포인트로 전송하지 않습니다. 기본값은 `true`입니다. |

시크릿은 `tapflow.config.json`에 넣지 마세요. 데이터 디렉터리의 `.env`(기본 설치에서는 `~/.tapflow/data/.env`)나 릴레이 환경에 넣습니다.

```ini
TAPFLOW_WEBHOOK_SECRET_CI=a-long-random-string
```

릴레이는 시작할 때 배열을 읽으므로 변경한 뒤 다시 시작합니다. `url`이 릴레이가 거부하는 주소([아래](#security))인 항목은 건너뛰고 경고 로그를 남깁니다. 배열 자체의 형식이 잘못된 경우에는 배열 전체를 건너뛰고 경고 로그를 남깁니다. 설정 파일로 등록한 엔드포인트는 REST API 목록에 나타나지 않으며 API로 변경할 수도 없습니다.

### REST API로 등록 {#register-via-the-rest-api}

<a id="rest-api로-등록"></a>

Admin, Developer, QA는 API 유형 토큰(스코프 `view, builds:write`)으로 `POST /api/v1/webhooks`를 보내 엔드포인트를 등록할 수 있습니다. Viewer는 엔드포인트를 등록하거나 목록을 조회할 수 없습니다.

```sh
curl -X POST https://your-relay/api/v1/webhooks \
  -H "Authorization: Bearer $TAPFLOW_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://ci.internal/hooks/tapflow","secret":"a-long-random-string"}'
```

요청 본문에는 `url`이 필요하고 `secret`과 `enabled`는 선택 사항입니다. `url`이 릴레이가 거부하는 주소([아래](#security))이면 `400`으로 응답합니다. 등록할 때는 호스트 이름을 이름만 보고 판단하므로 거부하는 주소로만 해석되는 이름도 등록은 되지만 그 엔드포인트로는 아무것도 전송되지 않습니다. 응답에는 엔드포인트의 `id`가 포함되며 이 ID로 엔드포인트를 변경하거나 삭제합니다. 엔드포인트 목록 조회, 변경, 삭제는 [REST API 레퍼런스](/ko/reference/api#웹훅-webhooks)를 참고하세요. 목록에는 시크릿이 반환되지 않습니다.

## 페이로드 {#payload}

<a id="페이로드"></a>

본문은 JSON입니다.

```json
{
  "event": "build.status_changed",
  "build": {
    "id": "42",
    "platform": "ios",
    "appVersion": "1.4.0",
    "status": "Done"
  },
  "changedAt": "2026-07-03T10:00:00.000Z"
}
```

| 필드 | 설명 |
|---|---|
| `event` | 항상 `build.status_changed`입니다. |
| `build.id` | 문자열로 된 빌드 ID입니다. |
| `build.platform` | `ios` 또는 `android`입니다. |
| `build.appVersion` | App Center에 표시되는 빌드 버전입니다. 버전이 없으면 `null`입니다. |
| `build.status` | `Done` 또는 `Rejected`입니다. |
| `changedAt` | 상태가 변경된 시각입니다. ISO 8601 형식을 사용합니다. |

요청은 `Content-Type: application/json`으로 전송됩니다.

## 서명 검증 {#verifying-the-signature}

<a id="서명-검증"></a>

엔드포인트에 시크릿이 있으면 tapflow는 HMAC-SHA256으로 본문에 서명하고 `X-Tapflow-Signature` 헤더에 서명을 담아 보냅니다. 서명은 `sha256=` 뒤에 16진수 다이제스트를 붙인 형식입니다. 시크릿이 없으면 헤더를 보내지 않으며 URL을 알게 된 사람은 누구나 tapflow의 요청처럼 보이는 요청을 수신자에게 보낼 수 있습니다.

요청을 확인하려면 같은 시크릿으로 원본 본문의 서명을 계산해 받은 서명과 비교합니다.

```js
import crypto from 'crypto'

function isFromTapflow(rawBody, signature, secret) {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
  const a = Buffer.from(signature ?? '')
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
```

서명은 받은 그대로의 요청 본문으로 계산합니다. JSON을 파싱한 뒤 다시 직렬화하면 공백이나 이스케이프가 달라져 서명이 일치하지 않을 수 있습니다. 서명은 본문이 tapflow에서 바뀌지 않고 왔다는 것만 보여 주며 요청이 새것인지는 보여 주지 않으므로 캡처된 요청을 다시 보낼 수 있습니다. 이것이 문제가 된다면 `build.id`와 `changedAt`으로 중복을 거르세요.

## 웹훅을 보낼 수 있는 주소 {#security}

<a id="보안"></a>

릴레이는 아래에서 거부하는 주소를 제외하고 LAN이나 인터넷의 `http://` 및 `https://` URL로 웹훅을 보냅니다.

- **거부하는 주소**: `localhost`와 그 하위 이름, 루프백 범위(`127.0.0.0/8`, `::1`), `0.0.0.0/8`과 `::`, 링크 로컬 주소(`169.254.0.0/16`과 `fe80::/10`), AWS IPv6 메타데이터 주소 `fd00:ec2::254`, 앞의 IPv4 주소를 IPv6 형식으로 쓴 주소입니다. `169.254.0.0/16`에는 클라우드 메타데이터 주소 `169.254.169.254`가 포함됩니다. 사용자 이름이나 비밀번호가 들어간 URL도 거부되므로 전송을 인증하려면 `secret`을 사용합니다.
- **전송할 때마다 확인**: 설정 파일이나 API로 엔드포인트를 등록할 때는 호스트 이름을 이름만 보고 판단합니다. 릴레이는 전송할 때마다 그 이름을 조회하고 허용된 주소에만 연결하므로 거부하는 주소로만 해석되는 이름은 등록은 되지만 요청을 받지 못합니다.
- **허용하는 주소**: 네트워크의 CI 서버에 쓸 수 있도록 사설 LAN 주소(`10.x`, `172.16.x`~`172.31.x`, `192.168.x`)는 허용됩니다. 릴레이 호스트 자체의 LAN 주소도 포함됩니다. 웹훅을 관리할 수 있는 사람은 누구나 릴레이가 LAN의 주소로 요청을 보내게 할 수 있습니다([접근 제어 경계](/ko/reference/security#접근-제어-경계)).

<a id="빌드를-tapflow에-올리는-방향"></a>

## 관련 문서 {#related}

- [CI에서 빌드 올리기](/ko/operate/ci-distribution): 업로드 요청과 GitHub Actions 예제를 안내합니다.
- [App Center](/ko/testing/app-center#review-status): 팀원이 리뷰 상태를 설정하는 위치를 안내합니다.
- [REST API](/ko/reference/api#웹훅-webhooks): 엔드포인트 목록 조회, 변경, 삭제 방법을 안내합니다.
