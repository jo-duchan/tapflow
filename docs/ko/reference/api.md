---
title: REST API
description: "/api/v1 아래의 tapflow REST API 전체 레퍼런스입니다. 인증과 PAT 스코프, 역할, 필드 형식, 오류와 함께 인증, 초대, 비밀번호 재설정, 앱, 빌드, 웹훅, 댓글, 팀, 토큰, 프로필, 설정, 녹화, 실행과 실행 영상, 에이전트, 기기 설정, 세션, Flow Capture, 릴레이, 로그의 모든 엔드포인트를 다룹니다."
---

# REST API

릴레이가 `/api/v1/` 아래에서 제공하는 모든 엔드포인트의 인증 방식과 요청, 응답, 오류를 안내합니다. API 주소는 `http(s)://<relay-host>/api/v1/`입니다. API를 기반으로 하는 대시보드와 주소와 포트가 같습니다. CI에서 빌드를 올리는 방법은 [CI에서 빌드 올리기](/ko/operate/ci-distribution)를 참고하세요.

대부분의 엔드포인트는 JSON을 받고 반환합니다. `multipart/form-data`나 원시 바이트를 받는 엔드포인트는 요청 설명에 이를 명시하고, 파일을 반환하거나 본문을 반환하지 않는 엔드포인트는 응답 설명에 명시합니다.

## 인증 방식 {#authentication}

각 엔드포인트의 **인증** 줄에서 요청에 필요한 인증 방식을 확인할 수 있습니다. 다음 중 하나로 표시합니다.

| 인증 | 요청에 필요한 것 |
|---|---|
| 없음 | 없습니다. |
| 릴레이 호스트에서만 | 인증 정보는 필요 없지만 요청이 릴레이 호스트의 루프백 주소(`localhost`)로 들어와야 합니다. 같은 컴퓨터에서 LAN 주소로 보낸 요청과 터널을 거친 요청은 거부합니다. |
| 쿠키 | 로그인한 대시보드 세션이 필요합니다. `POST /api/v1/auth/login`이 설정하는 `tapflow_token` 쿠키로 유효 기간은 7일입니다. 개인 액세스 토큰(PAT)은 `401`로 거부합니다. |
| 쿠키 또는 PAT(`<scope>`) | 쿠키 또는 그 스코프가 있는 PAT를 담은 `Authorization: Bearer tflw_pat_<token>` 헤더가 필요합니다. |

엔드포인트에 특정 역할이 필요하면 같은 줄에 **역할**도 표시합니다. **역할**이 없는 엔드포인트는 모든 역할을 허용합니다. 그래도 자신의 토큰만 다룰 수 있는 경우처럼 작업 대상을 제한한다면 설명에 명시합니다.

대시보드에서 Admin, Developer, QA에게 표시하는 **Settings → Tokens**에서 PAT를 생성합니다([팀·역할·토큰](/ko/operate/team-and-roles#tokens)). API 유형 토큰(`view, builds:write`) 또는 **Agent** 유형 토큰(스코프 `agent`)을 생성할 수 있으며 **Agent** 유형 토큰은 Admin만 생성할 수 있습니다. PAT를 허용하는 엔드포인트는 다음이 전부입니다.

| PAT 스코프 | 엔드포인트 |
|-----------|-----------|
| `builds:write` | `GET /builds`, `GET /builds/:id`, `POST /builds`, `POST /comments`, 모든 웹훅 엔드포인트, `/runs` 아래의 모든 `POST` |
| `view` | `GET /apps`, `PUT` 및 `DELETE /device-favourites`, `/runs` 아래의 모든 `GET`, 세 개의 [세션 엔드포인트](#세션-sessions), `/uploads/` 아래의 파일(`/api/v1/` 아래가 아닌 릴레이 루트), 다른 컴퓨터에서 연 기기 세션 WebSocket |
| `agent` | 릴레이 호스트가 아닌 다른 호스트에서 실행하는 tapflow 에이전트의 WebSocket 연결. 토큰을 생성한 팀원이 Admin인 동안에만 허용합니다. |

이 페이지에서 인증이 필요한 나머지 엔드포인트는 쿠키만 받습니다. 요청에 둘 다 있으면 어느 쪽으로 판단할지는 스코프에 따라 다릅니다. `builds:write` 엔드포인트는 유효한 PAT로 판단하고 쿠키는 보지 않으므로 그 스코프가 없는 PAT는 유효한 쿠키가 함께 있어도 `403`을 받습니다. `view` 엔드포인트는 유효한 쿠키로 판단하고 PAT는 보지 않습니다. 알 수 없거나 폐기되었거나 만료된 PAT는 인증 정보가 없는 것으로 취급하므로 유효한 쿠키도 함께 보내지 않으면 릴레이가 `401`을 반환합니다.

쿠키를 사용하고 `Authorization` 헤더 없이 무언가를 변경하는 요청은 `Origin` 헤더가 릴레이에서 허용하지 않는 사이트를 가리키면 `403`으로 거부합니다. `GET`, `HEAD`, `OPTIONS`를 제외한 모든 메서드가 여기에 해당합니다. PAT를 보내는 스크립트에는 영향을 주지 않습니다.

## 역할 {#roles}

PAT로 인증한 요청에는 토큰 소유자의 현재 역할이 적용됩니다. 역할을 검사하는 엔드포인트는 요청마다 현재 역할을 확인하므로 다시 로그인하거나 토큰을 새로 만들지 않아도 역할 변경이 적용됩니다.

Viewer는 빌드, 앱, 웹훅, 실행 기록을 변경할 수 없습니다. Viewer가 빌드를 업로드하거나 수정하거나 삭제를 예약 또는 취소하면 릴레이가 `403`을 반환합니다. 앱을 생성, 이름 변경, 삭제, 병합, 분리할 때와 모든 웹훅 엔드포인트를 사용할 때(목록 조회 포함), 실행 기록에 쓰기를 시도할 때도 마찬가지입니다. Viewer도 빌드와 실행을 읽고 댓글을 작성하고 녹화를 올리고 Flow Capture를 사용하고 기기를 즐겨찾기에 추가하고 자신의 프로필과 환경설정, 비밀번호를 변경할 수 있습니다. 대시보드는 Admin, Developer, QA에게만 **Settings → Tokens**를 표시하지만 API에서는 Viewer도 API 유형 토큰을 생성할 수 있습니다. Admin만 사용할 수 있는 엔드포인트는 **역할** 줄에 명시합니다.

## 필드 형식 {#field-formats}

타임스탬프 문자열에는 두 가지 형식이 있습니다. 아래 예제마다 각 필드에서 사용하는 형식을 표시합니다.

| 형식 | 예 | 설명 |
|---|---|---|
| SQLite | `"2026-12-06 09:30:00"` | 시간대 표시가 없는 UTC입니다. ISO 8601 형식이 아니므로 파서에 따라 읽는 방식이 다릅니다. 예를 들어 V8의 `new Date()`는 현지 시간으로 읽습니다. 파싱하기 전에 `"2026-12-06T09:30:00Z"` 형식으로 바꾸세요. |
| ISO 8601 | `"2026-12-06T09:30:00.000Z"` | UTC입니다. |

몇몇 필드는 Unix epoch 기준 밀리초를 숫자로 표시하며 필드 설명에 명시합니다.

요청과 응답의 구조에서 `integer`는 정수이며 `number`는 소수를 포함할 수 있습니다. 요청 명세의 `필수`는 반드시 보내야 하는 필드이고 `선택`은 생략할 수 있는 필드입니다. 응답 예제에서는 아래 설명에 달리 명시하지 않는 한 표시된 모든 필드가 존재하며 `null`이 아닙니다. 크기는 이진 단위입니다. 1 MB는 1,048,576바이트이며 이름이 `_mb`로 끝나는 필드도 이 MB 단위입니다.

## 오류 응답 {#에러-응답}

릴레이는 오류를 `{ "error": "..." }` 형식의 JSON으로 반환합니다. 예외적으로 녹화 다운로드의 오류, 녹화 업로드에서 파일이 없을 때의 `400`과 업로드를 읽거나 쓰지 못했을 때의 `500`, `/uploads/` 아래 파일의 `403`과 `404`는 일반 텍스트로 응답합니다. `416`에는 본문이 없습니다. 플로우 실행 영상 업로드에서 발생하는 세 가지 오류에는 `reason` 필드가 추가됩니다([`POST .../video/chunks/:seq`](#post-api-v1-runs-id-flows-idx-video-chunks-seq)).

| 상태 | 의미 | 예 |
|--------|---------|---------|
| `400` | 필드가 없거나 유효하지 않습니다 | `{ "error": "File required" }` |
| `401` | 유효한 쿠키나 PAT가 없거나 인증 정보가 틀렸습니다 | `{ "error": "Unauthorized" }`, `{ "error": "Invalid credentials" }` |
| `403` | 역할, 스코프 또는 출처가 허용되지 않습니다 | `{ "error": "Forbidden" }`, `{ "error": "Insufficient scope" }`, `{ "error": "Viewers have read-only access" }` |
| `404` | 리소스가 없습니다 | `{ "error": "Build not found" }` |
| `409` | 현재 상태에서는 작업할 수 없습니다 | `{ "error": "Device is not booted" }` |
| `410` | 링크나 토큰이 만료되었거나 이미 사용되었거나 존재하지 않거나, 릴레이가 플로우 실행 영상을 더 이상 보관하지 않습니다 | `{ "error": "Invitation expired or not found" }` |
| `413` | 본문이 너무 큽니다. JSON 본문이 1 MB를 초과했거나 업로드 크기가 엔드포인트에서 `413`으로 명시한 제한을 초과했습니다. 제한을 초과한 업로드 중에는 설명에 명시한 대로 `400`을 받는 경우도 있습니다 | `{ "error": "Body too large" }` |
| `415` | 파일이 엔드포인트에서 받는 이미지 유형이 아닙니다 | `{ "error": "A thumbnail is a JPEG" }` |
| `416` | 플로우 실행 영상의 `Range` 요청 범위가 파일을 벗어납니다. 응답에 `Content-Range: bytes */<size>` 헤더가 있습니다 | (본문 없음) |
| `429` | 로그인 실패 횟수가 너무 많습니다. `Retry-After` 헤더가 있습니다. `POST /auth/login`만 반환합니다 | `{ "error": "Too many attempts. Try again later." }` |
| `500` | 서버 오류입니다 | `{ "error": "Internal server error" }` |
| `502` | 에이전트가 오프라인이거나 오류를 반환했습니다 | `{ "error": "Agent offline" }` |
| `504` | 에이전트가 제시간에 응답하지 않았습니다 | `{ "error": "Screenshot timed out" }` |
| `507` | 릴레이 호스트의 디스크가 너무 차서 파일을 저장할 수 없거나 플로우 실행 영상 저장 공간이 가득 찼습니다 | `{ "error": "Relay storage for videos is full", "reason": "storage-full" }` |

댓글, 팀원 또는 토큰을 삭제하면 릴레이가 본문 없이 `204`를 반환합니다. 앱이나 웹훅을 삭제하거나 예약된 빌드 삭제를 취소하면 `200 { "ok": true }`를 반환합니다.

## 인증 {#인증-auth}

### `GET /api/v1/auth/status`

릴레이에 계정이 있는지와 현재 요청으로 첫 계정을 생성할 수 있는지 반환합니다.

**인증:** 없음

**응답 `200`**

```json
{ "initialized": false, "canInitialize": true }
```

계정이 하나라도 있으면 `initialized`는 `true`입니다. `canInitialize`는 계정이 없고 요청이 릴레이 호스트에서 왔을 때만 `true`입니다. 계정이 있으면 `false`이며 다른 컴퓨터에서 요청할 때도 터널 사용 여부와 관계없이 `false`입니다.

둘 다 `false`라면 요청이 다른 컴퓨터에서 온 것입니다. 릴레이 호스트에서 대시보드의 `/setup` 페이지를 열거나 [`tapflow admin init`](/ko/reference/cli#tapflow-admin-init)을 사용해 첫 계정을 생성하세요. Docker에서는 `TAPFLOW_ADMIN_EMAIL`과 `TAPFLOW_ADMIN_PASSWORD`로 생성할 수 있습니다. [`POST /api/v1/auth/init`](#post-api-v1-auth-init)에도 같은 규칙이 적용됩니다.

### `POST /api/v1/auth/init`

첫 계정을 Admin으로 생성합니다.

**인증:** 릴레이 호스트에서만

```
Body (JSON):
  email     string  필수
  password  string  필수 (8자 이상)
```

**응답 `201`**

```json
{ "ok": true }
```

응답은 쿠키를 설정하지 않습니다. 이후 [`POST /api/v1/auth/login`](#post-api-v1-auth-login)으로 로그인하세요. 이메일은 앞뒤 공백을 제거하고 소문자로 저장합니다.

릴레이 호스트에서 오지 않은 요청에는 계정 존재 여부와 관계없이 다음 `403`을 반환합니다.

```json
{ "error": "Initialization is only allowed from localhost. Run `tapflow admin init` on the relay host." }
```

계정이 이미 있으면 릴레이 호스트에서 온 요청에는 `403 { "error": "Already initialized" }`를 반환합니다. 필드가 없으면 `400 { "error": "email and password required" }`를, 비밀번호가 너무 짧으면 `400 { "error": "Password must be at least 8 characters" }`를 반환합니다.

### `POST /api/v1/auth/login`

로그인하고 7일 동안 유효한 `tapflow_token` 쿠키를 설정합니다.

**인증:** 없음

```
Body (JSON):
  email     string  필수
  password  string  필수
```

**응답 `200`**

```json
{ "ok": true, "role": "Admin" }
```

이메일은 ASCII 영문자의 대소문자와 앞뒤 공백을 구분하지 않고 비교합니다. 이메일이나 비밀번호가 틀리면 `401 { "error": "Invalid credentials" }`를, 필드가 없으면 `400 { "error": "email and password required" }`를 반환합니다.

같은 클라이언트 주소와 이메일로 다섯 번 연속 로그인에 실패하면 로그인을 1초 동안 잠급니다. 이후 실패할 때마다 잠금 시간이 두 배로 늘어나며 최대 15분까지 늘어납니다. 잠금 중에는 비밀번호가 맞더라도 모든 시도에 `Retry-After` 헤더와 함께 `429`를 반환합니다. 로그인에 성공하면 실패 횟수가 초기화됩니다.

### `POST /api/v1/auth/logout`

로그아웃하고 `tapflow_token` 쿠키를 삭제합니다.

**인증:** 없음

**응답 `200`**

```json
{ "ok": true }
```

릴레이는 쿠키의 토큰을 취소하지 않습니다. 복사해 둔 토큰은 만료되거나 계정의 비밀번호가 변경될 때까지 유효합니다.

### `GET /api/v1/auth/me`

로그인한 계정을 반환합니다.

**인증:** 쿠키

**응답 `200`**

```json
{
  "id": 1,
  "email": "admin@example.com",
  "displayName": "Admin",
  "avatarUrl": "/uploads/avatars/user-1.png",
  "role": "Admin",
  "flowCapture": true
}
```

`displayName`은 `null`이 아닙니다. 닉네임이 없으면 이메일에서 `@` 앞부분을 사용합니다. `avatarUrl`은 아바타가 없으면 `null`입니다. `flowCapture`는 릴레이가 이 계정의 QA 단계를 캡처하는지 나타냅니다([`PATCH /api/v1/me/preferences`](#patch-api-v1-me-preferences)).

### `POST /api/v1/auth/change-password`

로그인한 계정의 비밀번호를 변경합니다.

**인증:** 쿠키

```
Body (JSON):
  currentPassword  string  필수
  newPassword      string  필수 (8자 이상)
```

**응답 `200`**

```json
{ "ok": true }
```

응답은 현재 브라우저에 새 `tapflow_token` 쿠키를 설정합니다. 같은 계정으로 로그인한 다른 모든 브라우저는 로그아웃되며 그 쿠키로 연 연결도 닫힙니다. 계정의 PAT는 계속 작동하며 에이전트, CI, MCP 클라이언트처럼 PAT로 연 연결도 유지됩니다.

현재 비밀번호가 틀리면 `401 { "error": "Incorrect current password" }`를 반환합니다. 비밀번호가 없는 계정에는 `400 { "error": "No password set" }`을 반환합니다.

## 초대 {#초대-invitations}

### `GET /api/v1/invitations/verify`

초대 토큰이 유효한지 확인합니다.

**인증:** 없음

```
Query:
  token  string  필수 (64자 16진수)
```

**응답 `200`**

```json
{ "role": "QA" }
```

`role`은 새 계정에 부여할 역할입니다. 초대는 7일 동안 유효합니다. 초대가 만료되었거나 이미 사용되었거나 존재하지 않으면 `410 { "error": "Invitation expired or not found" }`를 반환합니다.

### `POST /api/v1/invitations/accept`

초대를 수락하고 계정을 생성한 뒤 `tapflow_token` 쿠키를 설정합니다.

**인증:** 없음

```
Content-Type: multipart/form-data

Fields:
  token         string  필수
  password      string  필수 (8자 이상)
  display_name  string  선택
File:
  avatar        file    선택 (PNG 또는 JPEG, 최대 2 MB)
```

**응답 `200`**

```json
{ "ok": true }
```

계정에는 초대에 적힌 역할과 이메일이 부여되고 초대는 사용된 것으로 표시됩니다. `display_name`이 없으면 이메일의 `@` 앞부분을 닉네임으로 사용하며 이메일이 없는 초대에서는 `User`를 사용합니다. 다른 형식의 아바타는 오류 없이 무시합니다.

초대로 기존 계정을 변경할 수는 없습니다. 초대의 이메일로 이미 계정이 있으면 `409 { "error": "This email already has an account. Sign in instead." }`를 반환합니다. 만료되었거나 사용되었거나 알 수 없는 토큰에는 `410`을 반환합니다. 2 MB를 초과하는 아바타에는 `400 { "error": "Max 2MB for avatar" }`을 반환합니다. 필드가 8개를 초과하거나 필드 크기가 16 KB를 초과하거나 파일이 두 개 이상이면 `413 { "error": "Body too large" }`를 반환합니다.

## 비밀번호 재설정

### `GET /api/v1/auth/reset-password/verify`

비밀번호 재설정 토큰이 유효한지 확인합니다.

**인증:** 없음

```
Query:
  token  string  필수
```

**응답 `200`**

```json
{ "ok": true }
```

재설정 토큰은 발급 후 2시간 동안 유효합니다. 토큰이 만료되었거나 이미 사용되었거나 새 링크로 대체되었거나 존재하지 않으면 `410 { "error": "Token expired or not found" }`를 반환합니다.

### `POST /api/v1/auth/reset-password`

재설정 토큰으로 새 비밀번호를 설정합니다.

**인증:** 없음

```
Body (JSON):
  token     string  필수
  password  string  필수 (8자 이상)
```

**응답 `200`**

```json
{ "ok": true }
```

계정의 모든 브라우저 세션이 종료되므로 새 비밀번호로 다시 로그인하세요. 계정의 PAT가 폐기되고 다른 컴퓨터에서 이 계정으로 연 모든 연결이 닫힙니다. 에이전트 연결도 포함됩니다. 폐기된 PAT를 사용하던 클라이언트에는 새 PAT를 만드세요. 이 계정의 다른 미사용 재설정 링크도 작동하지 않습니다.

만료되었거나 사용되었거나 대체되었거나 존재하지 않는 토큰에는 `410`을 반환합니다.

### `POST /api/v1/team/members/:id/send-reset`

팀원의 비밀번호 재설정 링크를 생성합니다. SMTP가 설정되어 있으면 이메일로도 보냅니다.

**인증:** 쿠키 · **역할:** Admin

**응답 `200`**

```json
{ "ok": true, "emailSent": true, "token": "3f9a…c41e", "resetUrl": "http://192.168.0.10:4000/reset-password?token=3f9a…c41e" }
```

`token`은 64자의 16진수 문자열입니다. 링크는 2시간 동안 한 번 사용할 수 있습니다. 새 링크를 생성하면 팀원의 이전 재설정 링크는 무효화됩니다. SMTP가 설정되지 않았거나 팀원을 이메일 없이 초대했거나 이메일을 보내지 못했으면 `emailSent`는 `false`입니다. `resetUrl`에는 [`POST /api/v1/team/invite`](#post-api-v1-team-invite)의 `inviteUrl`과 같은 규칙을 적용합니다. `null`이면 `<relay-url>/reset-password?token=<token>` 형식으로 링크를 만드세요.

ID에 해당하는 팀원이 없으면 `404 { "error": "Member not found" }`를 반환합니다.

## 앱 {#앱-apps}

### `GET /api/v1/apps`

모든 앱과 각 앱의 최신 빌드 요약을 반환합니다.

**인증:** 쿠키 또는 PAT(`view`)

**응답 `200`**

```json
{
  "items": [
    {
      "id": 7,
      "name": "My App",
      "bundle_id_key": "com.example.app",
      "bundle_ids": { "ios": "com.example.app", "android": "com.example.android" },
      "build_platforms": ["android", "ios"],
      "platform": "both",
      "created_at": "2026-05-01T00:00:00.000Z",
      "latest_build_id": 42,
      "version_name": "1.2.3",
      "build_number": "89",
      "status_label": "In Progress",
      "latest_uploaded_at": "2026-05-15 12:00:00"
    }
  ]
}
```

앱은 최신순으로 나열합니다. 최신 빌드는 마지막으로 업로드한 빌드이며 `latest_uploaded_at`은 SQLite 형식의 업로드 시간입니다. `created_at`은 ISO 8601 형식입니다. 단, 이전 버전의 릴레이에서 생성한 앱은 SQLite 형식을 유지합니다([필드 형식](#field-formats)).

`bundle_ids`는 플랫폼별 앱의 bundle ID이며 ID가 없는 플랫폼에서는 `null`입니다. `bundle_id_key`는 이전 클라이언트를 위해 유지합니다. 두 ID가 다르면 iOS ID를 담고 앱에 bundle ID가 없으면 `null`입니다. `build_platforms`는 앱에 빌드가 있는 플랫폼을 알파벳순으로 나열하며 빌드가 없으면 `[]`입니다.

빌드가 없는 앱의 `latest_build_id`, `version_name`, `build_number`, `status_label`, `latest_uploaded_at`은 `null`입니다. `version_name`과 `build_number`에는 [`PATCH /api/v1/builds/:id`](#patch-api-v1-builds-id)로 설정한 덮어쓰기 값이 적용됩니다. 이전 버전의 릴레이에서 업로드한 빌드는 `version_name`과 `build_number`가 `null`일 수도 있습니다.

### `POST /api/v1/apps`

앱을 직접 생성합니다.

**인증:** 쿠키 · **역할:** Admin, Developer, QA

```
Body (JSON):
  name          string            필수
  bundle_id_key string            필수
  platform      ios|android|both  필수
```

**응답 `201`**

```json
{ "id": 7, "ok": true }
```

iOS와 Android에서 같은 bundle ID를 사용하는 앱은 `both`로 한 번 생성하세요. ID가 다르면 한 플랫폼용으로 앱을 생성하고 다른 플랫폼의 빌드를 `app_id`와 함께 업로드하세요. 앱에 그 플랫폼의 ID가 아직 없고 다른 앱에서도 빌드의 bundle ID를 사용하지 않으면 릴레이가 ID를 앱에 추가합니다.

어느 플랫폼에서든 이미 bundle ID를 사용하는 앱이 있으면 `409 { "error": "App with this bundle ID already exists" }`를 반환합니다. `__unknown__`은 예약되어 있으므로 `400 { "error": "That bundle ID is reserved" }`를 반환합니다. 필드가 없으면 `400`을, `platform`이 `ios`, `android`, `both` 중 하나가 아니면 `400 { "error": "platform must be ios, android or both" }`를 반환합니다.

### `PATCH /api/v1/apps/:id`

앱 이름을 변경합니다.

**인증:** 쿠키 · **역할:** Admin, Developer, QA

```
Body (JSON):
  name  string  필수
```

**응답 `200`**

```json
{ "ok": true }
```

이름이 비어 있으면 `400 { "error": "name is required" }`를, 앱이 없으면 `404 { "error": "App not found" }`를 반환합니다.

### `DELETE /api/v1/apps/:id`

앱과 그 앱의 모든 빌드를 삭제합니다. 빌드의 댓글, 녹화, 실행 기록도 함께 삭제합니다.

**인증:** 쿠키 · **역할:** Admin, Developer, QA

**응답 `200`**

```json
{ "ok": true }
```

빌드 파일, 녹화, 실행 스크린샷, 실행 영상, 댓글에 첨부한 이미지를 디스크에서 삭제합니다. 앱이 없으면 `404 { "error": "App not found" }`를 반환합니다.

### `POST /api/v1/apps/:id/merge`

다른 앱의 한 플랫폼을 이 앱으로 옮깁니다. `fromAppId`는 원본 앱이며 `:id`는 대상 앱입니다.

**인증:** 쿠키 · **역할:** Admin, Developer, QA

```
Body (JSON):
  fromAppId  integer       필수  이동할 원본 앱
  platform   ios|android   필수  이동할 플랫폼
```

**응답 `200`**

```json
{ "ok": true, "appId": 7, "removedAppId": 9 }
```

플랫폼의 bundle ID와 빌드를 함께 옮기며 빌드에 연결된 댓글, 녹화, 실행 기록도 함께 이동합니다. 대상 앱의 이름은 유지합니다. 원본 앱에 bundle ID가 없고 두 플랫폼 모두에 빌드가 남지 않으면 원본 앱을 삭제합니다. 병합을 되돌리려면 [`POST /api/v1/apps/:id/split`](#post-api-v1-apps-id-split)으로 플랫폼을 다시 분리하세요. 삭제된 원본 앱의 이름은 복구되지 않습니다.

`removedAppId`는 삭제된 원본 앱이며 원본 앱을 삭제하지 않았다면 생략합니다. `fromAppId`에는 숫자 문자열도 사용할 수 있습니다.

오류는 다음과 같습니다.

- 옮길 플랫폼에 bundle ID가 있고 대상 앱에도 그 플랫폼의 ID가 이미 있으면 `409`를 반환합니다.
- 원본 앱에서 한 플랫폼만 옮길 수 없으면 `409`를 반환합니다. 원본 앱이 두 플랫폼에서 하나의 bundle ID를 사용하거나 다른 플랫폼의 bundle ID를 담은 빌드가 있는 경우입니다.
- 어느 한 앱이 없으면 `404`를 반환합니다.
- 원본 앱과 대상 앱이 같거나 원본 앱에 그 플랫폼의 항목이 없거나 어느 한 앱이 bundle ID를 읽지 못한 빌드를 모으는 앱(`__unknown__`)이면 `400`을 반환합니다.

### `POST /api/v1/apps/:id/split`

이 앱의 한 플랫폼을 새 앱으로 옮깁니다. 병합의 반대 작업입니다.

**인증:** 쿠키 · **역할:** Admin, Developer, QA

```
Body (JSON):
  platform   ios|android   필수  이동할 플랫폼
  name       string        필수  새 앱의 이름
```

**응답 `200`**

```json
{ "ok": true, "appId": 12 }
```

`appId`는 새 앱입니다. 플랫폼의 bundle ID와 빌드를 함께 옮기며 빌드에 연결된 댓글, 녹화, 실행 기록도 함께 이동합니다. [`GET /api/v1/apps`](#get-api-v1-apps)에서 새 앱이 맨 앞에 표시됩니다.

오류는 다음과 같습니다.

- 이 앱에 옮길 플랫폼만 있으면 `400 { "error": "Nothing would stay behind" }`를 반환합니다. 다른 플랫폼이 남아 있어야 합니다.
- 이 앱이 두 플랫폼에서 하나의 bundle ID를 사용하거나 다른 플랫폼의 bundle ID를 담은 빌드가 있으면 `409`를 반환합니다.
- 앱이 없으면 `404`를 반환합니다.
- 이름이 비어 있거나 앱에 항목이 없는 플랫폼을 지정하거나 bundle ID를 읽지 못한 빌드를 모으는 앱(`__unknown__`)을 지정하면 `400`을 반환합니다.

이 앱의 `app_id`를 지정하고 옮긴 bundle ID를 담은 업로드는 새 앱으로 갑니다. bundle ID를 읽지 못한 iOS 빌드는 `app_id`를 따르므로 옮긴 플랫폼에 bundle ID가 없었다면 CI에서 새 앱의 `app_id`를 지정하세요. 패키지 이름을 읽지 못한 Android 빌드는 `app_id`를 지정하면 거부합니다.

## 빌드 {#빌드-builds}

### `POST /api/v1/builds`

빌드를 업로드합니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

```
Content-Type: multipart/form-data

Fields:
  status        string   선택 (Backlog|In Progress|Done|Rejected)
  label         string   선택 (100자를 넘으면 잘라 냄)
  version_name  string   선택 (최대 100자, 넘으면 거부)
  build_number  string   선택 (최대 100자, 넘으면 거부)
  app_id        integer  선택
  platform      string   선택 (무시됨)
File:
  file          file     필수 (필드 이름 무관)
```

iOS 빌드는 `.app` 폴더를 담은 `.zip`(`.app.zip`)이나 `.tar.gz` 또는 `.tgz` 시뮬레이터 빌드입니다. Android 빌드는 `.apk`입니다. 릴레이는 `platform`이 아닌 파일 형식에서 플랫폼을 읽습니다. 파일 크기는 기본값으로 최대 500 MB이며 `TAPFLOW_MAX_BUILD_BYTES`로 바꿀 수 있습니다.

::: warning iOS 빌드
`.ipa` 파일은 지원하지 않습니다. `.app.zip`이나 클라우드 시뮬레이터 빌드에서 생성한 `.tar.gz` 또는 `.tgz`를 업로드하세요. `xcodebuild -sdk iphonesimulator`로 빌드하고 `.app` 폴더를 압축해 `.app.zip`을 만드세요.
:::

- `status`는 초기 리뷰 상태를 지정합니다. 생략하거나 다른 값을 보내면 상태를 설정하지 않습니다.
- `label`은 App Center에서 빌드를 식별하는 자유 텍스트로 브랜치 이름이나 `rc-1` 등을 쓸 수 있습니다. `version_label`로 반환합니다. 앱 이름으로는 사용하지 않습니다. 빌드 파일에 앱 이름이 없으면 파일 이름을 사용합니다.
- `version_name`과 `build_number`는 빌드를 표시하고 그룹화할 때 빌드 파일의 값을 덮어씁니다. 파일은 변경하지 않습니다. 값이 비어 있으면 파일의 값을 사용합니다.
- `label`, `version_name`, `build_number`의 앞뒤 공백은 제거합니다.
- `app_id`는 빌드를 추가할 기존 앱을 지정합니다. 빌드가 속할 앱을 결정하는 방법은 아래와 같습니다.

릴레이가 파일에서 bundle ID를 읽을 수 있는지에 따라 빌드가 속할 앱을 다음과 같이 결정합니다.

| Bundle ID | `app_id` | 빌드가 속할 앱 |
|---|---|---|
| 읽음 | 보내지 않음 | 읽은 bundle ID와 같은 ID를 가진 앱에 추가합니다. 그런 앱이 없으면 빌드 이름으로 새 앱을 만듭니다. |
| 읽음 | 보냄 | `app_id`로 지정한 앱에 빌드 플랫폼의 bundle ID가 아직 없고 다른 앱에도 빌드의 ID가 없으며 그 앱이 bundle ID를 읽지 못한 빌드를 모으는 앱이 아니면 그 앱에 추가합니다. 이때 ID도 앱에 추가합니다. 그 외의 경우나 `app_id`가 가리키는 앱이 없으면(병합으로 삭제된 앱 등) 위와 같이 읽은 bundle ID와 같은 ID를 가진 앱에 추가합니다. |
| 읽지 못함 | 보내지 않음 | bundle ID를 읽지 못한 모든 빌드를 모으는 하나의 앱에 추가합니다. |
| 읽지 못함 | 보냄 | iOS는 ID를 추가하지 않고 `app_id`로 지정한 앱에 빌드를 추가합니다. Android는 `400`으로 거부합니다. `app_id`가 가리키는 앱이 없으면 `404`를 반환합니다. |

**응답 `201`**

```json
{
  "id": 42,
  "app_id": 7,
  "name": "My App",
  "version_name": "1.2.3",
  "build_number": "89",
  "binary": { "version_name": "1.2.3", "build_number": "89" },
  "version_label": "rc-1",
  "bundle_id": "com.example.app",
  "status_label": "In Progress",
  "platform": "ios",
  "uploaded_at": "2026-12-06 09:30:00"
}
```

`version_name`과 `build_number`는 현재 사용하는 값이며 재정의한 값이 있으면 그 값입니다. `binary`에는 빌드 파일에서 읽은 값을 담습니다. `version_name`이 `binary.version_name`과 다르거나 `build_number`가 `binary.build_number`와 다르면 그 값을 덮어쓴 것입니다. `version_name`, `build_number`, `binary`의 필드, `version_label`, `bundle_id`, `status_label`은 값이 없으면 `null`입니다. 이 응답에는 `completed_at`, `delete_after`, `uploader`가 없습니다.

오류는 다음과 같습니다.

- 파일이 없거나 크기 제한을 초과하거나 파일 형식이 위에 나열된 형식이 아니거나(`.ipa`와 `.aab` 포함) `.zip`에 `.app`이 없거나 `version_name` 또는 `build_number`가 100자를 초과하면 `400`을 반환합니다.
- `app_id`가 가리키는 앱이 없고 bundle ID를 읽을 수 없으면 `404`를 반환합니다.
- 릴레이 호스트의 디스크가 너무 차서 파일을 저장할 수 없으면 `507`을 반환합니다.

### `GET /api/v1/builds`

빌드 목록 한 페이지를 반환합니다.

**인증:** 쿠키 또는 PAT(`builds:write`)

```
Query:
  page      integer                                  선택 (기본값: 0)
  limit     integer                                  선택 (1–100, 기본값: 20)
  q         string                                   선택 (버전 이름 또는 라벨의 일부)
  platform  ios|android                              선택
  status    Backlog|In Progress|Done|Rejected        선택
  app_id    integer                                  선택
  sort      uploaded_at|version_name|status_label    선택 (기본값: uploaded_at)
  dir       asc|desc                                 선택 (기본값: desc)
```

`limit`이 1~100 범위를 벗어나면 그 범위로 제한합니다. 알 수 없는 `sort`는 `uploaded_at`으로 정렬하며 `asc`가 아닌 `dir`은 모두 내림차순으로 정렬합니다. `q`는 현재 사용하는 버전 이름이나 `version_label`과 비교합니다.

**응답 `200`**

```json
{
  "items": [
    {
      "id": 42,
      "app_id": 7,
      "name": "My App",
      "version_name": "1.2.3",
      "build_number": "89",
      "binary": { "version_name": "1.2.3", "build_number": "89" },
      "version_label": "rc-1",
      "status_label": "Done",
      "platform": "ios",
      "bundle_id": "com.example.app",
      "uploaded_at": "2026-12-06 09:30:00",
      "completed_at": "2026-12-07 14:00:00",
      "delete_after": null,
      "uploader": "Kim QA"
    }
  ],
  "total": 128
}
```

각 항목에는 업로드 응답의 필드와 `completed_at`, `delete_after`, `uploader`가 있습니다. `completed_at`은 빌드를 `Done`으로 표시한 시간이며 상태가 `Done`이 아니면 `null`입니다. 업로드할 때 `status=Done`으로 보낸 빌드도 상태를 바꿨다가 다시 `Done`으로 설정하기 전까지는 `completed_at`이 `null`입니다. `delete_after`는 [`GET /api/v1/builds/:id`](#get-api-v1-builds-id)에서 설명합니다. `uploader`는 업로드한 팀원의 닉네임이며 닉네임이 없으면 이메일의 `@` 앞부분입니다. 업로드에 연결된 팀원 계정이 없으면 `null`입니다. `total`은 필터와 일치하는 빌드 수입니다.

### `GET /api/v1/builds/:id`

빌드 하나를 반환합니다.

**인증:** 쿠키 또는 PAT(`builds:write`)

**응답 `200`**

```json
{
  "id": 42,
  "app_id": 7,
  "name": "My App",
  "version_name": "1.2.3",
  "build_number": "89",
  "binary": { "version_name": "1.2.3", "build_number": "89" },
  "version_label": "rc-1",
  "status_label": "In Progress",
  "platform": "ios",
  "bundle_id": "com.example.app",
  "uploaded_at": "2026-12-06 09:30:00",
  "completed_at": null,
  "delete_after": "2026-12-13 09:30:00"
}
```

목록 항목에서 `uploader`를 뺀 필드가 있습니다. `delete_after`는 이 시간이 지나면 빌드의 파일과 기록을 삭제하는 시각이며 삭제가 예약되지 않았으면 `null`입니다. `status_label`과는 관계가 없습니다. 빌드를 `Done`으로 표시해도 삭제가 예약되지는 않습니다. 알 수 없는 빌드에는 `404`를 반환합니다.

### `PATCH /api/v1/builds/:id`

빌드의 상태, 라벨, 버전 또는 빌드 번호를 변경합니다.

**인증:** 쿠키 · **역할:** Admin, Developer, QA

```
Body (JSON):
  status_label   Backlog|In Progress|Done|Rejected|null  선택
  version_label  string|null                             선택 (최대 100자, 넘으면 거부)
  version_name   string|null                             선택 (최대 100자, 넘으면 거부)
  build_number   string|null                             선택 (최대 100자, 넘으면 거부)
```

텍스트 필드의 앞뒤 공백은 제거합니다. `version_label`이 비어 있거나 `null`이면 라벨을 삭제합니다. `version_name`이나 `build_number`가 비어 있거나 `null`이면 빌드 파일의 값으로 돌아가며 파일의 값과 같으면 덮어쓰지 않은 것으로 저장합니다.

**응답 `200`**

```json
{ "ok": true }
```

상태를 `Done`으로 바꾸면 `completed_at`을 설정하고 `Done`에서 다른 상태로 바꾸면 `completed_at`이 `null`이 됩니다. `Done`이나 `Rejected`로 변경하면 [웹훅](#웹훅-webhooks)에 알립니다. 빌드가 이미 그 상태이면 알리지 않습니다.

알 수 없는 `status_label`이거나 텍스트 필드가 100자를 초과하거나 텍스트가 아니거나 본문에 네 필드가 모두 없으면 `400`을 반환합니다. 알 수 없는 빌드에는 `404`를 반환합니다.

### `POST /api/v1/builds/:id/schedule-deletion`

빌드 삭제를 예약합니다.

**인증:** 쿠키 · **역할:** Admin, Developer, QA

**응답 `200`**

```json
{ "ok": true, "delete_after": "2026-12-13 09:30:00" }
```

릴레이는 `delete_after`를 현재 시간에 `TAPFLOW_BUILD_TTL_DAYS`를 더한 시간으로 지정합니다. 기본값은 7일입니다. 릴레이는 시작할 때와 이후 하루에 한 번 `delete_after`가 지난 빌드를 삭제하므로 그 시간으로부터 하루 안에 파일과 기록이 삭제됩니다. 알 수 없는 빌드에는 `404`를 반환합니다.

### `DELETE /api/v1/builds/:id/schedule-deletion`

예약된 삭제를 취소합니다. `delete_after`는 `null`이 됩니다.

**인증:** 쿠키 · **역할:** Admin, Developer, QA

**응답 `200`**

```json
{ "ok": true }
```

알 수 없는 빌드에는 `404`를 반환합니다.

### `DELETE /api/v1/builds/:id`

빌드를 즉시 삭제합니다. 댓글, 댓글 첨부 파일, 녹화, 플로우 실행 기록과 그 파일도 함께 삭제됩니다.

**인증:** 쿠키 · **역할:** Admin, Developer, QA

```
Query:
  force  true|false  선택 (기본값 false)
```

**응답 `204`** 본문 없음.

`force`가 없으면 릴레이는 사용 중인 빌드의 삭제를 `409`로 거부하고 이유를 알려 줍니다.

```json
{
  "error": "Build is in use",
  "reason": "build-in-use",
  "blockers": [
    { "reason": "install-pending", "message": "Build is currently being installed on a device" }
  ]
}
```

| `reason` | 빌드 상태 |
|---|---|
| `install-pending` | 기기에 설치 중 |
| `session-active` | 누군가 사용 중인 기기에 설치됨 |
| `session-waiting` | 테스터가 돌아오기를 기다리는 기기에 설치됨 |
| `session-watched` | 누군가 지켜보는 기기에 설치됨 |
| `run-active` | 아직 실행 중인 플로우 실행이 사용 중 |
| `video-upload` | 실행 영상이 아직 업로드 중. 실행이 끝난 뒤에도 영상의 마지막 부분이 올 수 있어 최대 120초 동안 포함됨 |
| `recording-upload` | 녹화가 아직 업로드 중 |

테스터가 자리를 비운 사이 AI 에이전트가 빌려 쓰는 기기는 `session-active`와 `session-waiting`이 함께 옵니다. `message`는 사람이 읽는 문장이라 바뀔 수 있습니다. 코드에서는 `reason`을 확인하세요. `force=true`이면 릴레이는 사용 중이어도 빌드를 삭제합니다. 진행 중인 설치는 오류로 끝나고, 그 빌드의 플로우 실행, 녹화, 영상 업로드는 다음 요청에서 `404`를 받습니다. 기기에 이미 설치된 앱은 계속 실행됩니다.

삭제된 빌드의 id는 이후 빌드에 다시 쓰이지 않습니다. `force`가 `true`나 `false`가 아니면 `400`을, 알 수 없는 빌드에는 `404`를 반환합니다. API 토큰으로는 빌드를 삭제할 수 없습니다.

## 웹훅 {#웹훅-webhooks}

빌드의 리뷰 상태가 **Done**이나 **Rejected**로 바뀔 때 릴레이가 알림을 보내는 엔드포인트를 관리합니다. 대시보드에서 사용하는 [`PATCH /api/v1/builds/:id`](#patch-api-v1-builds-id)로 상태를 변경할 때 알림을 보냅니다. 업로드할 때 보낸 상태로는 알림을 보내지 않습니다. `tapflow.config.json`에 등록한 엔드포인트는 여기에 표시되지 않으며 API로 변경할 수 없습니다. 웹훅 URL 자체가 시크릿인 경우가 많으므로 Viewer가 웹훅 엔드포인트를 사용하면 목록 조회를 포함해 모두 `403`을 반환합니다. 페이로드와 서명 검증은 [리뷰 웹훅](/ko/operate/webhooks)을 참고하세요.

### `GET /api/v1/webhooks`

등록된 웹훅을 반환합니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

**응답 `200`**

```json
{
  "webhooks": [
    { "id": 1, "url": "https://ci.internal/hooks/tapflow", "enabled": true, "has_secret": true, "created_at": "2026-12-06 09:30:00" }
  ]
}
```

시크릿 자체는 반환하지 않습니다. 비어 있지 않은 시크릿이 설정되어 있으면 `has_secret`은 `true`입니다.

### `POST /api/v1/webhooks`

웹훅을 등록합니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

```
Body (JSON):
  url      string        필수 (http 또는 https)
  secret   string|null   선택 (HMAC 서명 시크릿)
  enabled  boolean       선택 (기본값: true)
```

**응답 `201`**

```json
{ "id": 2, "url": "https://ci.internal/hooks/tapflow", "enabled": true, "has_secret": true, "created_at": "2026-12-06 09:30:00" }
```

`enabled: false`일 때만 웹훅을 비활성화합니다. `url`이 없거나 유효한 `http` 또는 `https` URL이 아니거나 인증 정보를 포함하거나 릴레이가 전송을 거부하는 호스트를 가리키면 `400`을 반환합니다([웹훅을 보낼 수 있는 주소](/ko/operate/webhooks#security)). 등록할 때는 호스트 이름만 확인합니다.

### `PATCH /api/v1/webhooks/:id`

웹훅을 수정합니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

```
Body (JSON):
  url      string        선택 (http 또는 https)
  secret   string|null   선택 (null이면 시크릿 제거)
  enabled  boolean       선택
```

**응답 `200`**

```json
{ "id": 2, "url": "https://ci.internal/hooks/tapflow", "enabled": false, "has_secret": false, "created_at": "2026-12-06 09:30:00" }
```

본문에 담긴 필드만 변경합니다. 새 `url`은 `POST`와 같은 방법으로 확인합니다. 본문에 세 필드가 모두 없으면 `400`을, 웹훅이 없으면 `404`를 반환합니다.

### `DELETE /api/v1/webhooks/:id`

웹훅을 삭제합니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

**응답 `200`**

```json
{ "ok": true }
```

웹훅이 없으면 `404`를 반환합니다.

## 댓글 {#댓글-comments}

### `GET /api/v1/comments`

빌드의 댓글을 오래된 순서로 반환합니다.

**인증:** 쿠키

```
Query:
  build_id  integer  필수
```

**응답 `200`**

```json
[
  {
    "id": 1,
    "body": "Login button is not tappable",
    "created_at": "2026-12-06T09:30:00Z",
    "author": "Kim QA",
    "authorAvatarUrl": "/uploads/avatars/user-3.png",
    "attachments": [
      { "id": 3, "file_path": "/uploads/comments/...", "mime": "image/png" }
    ]
  }
]
```

`created_at`은 밀리초가 없는 ISO 8601 형식입니다. 단, 이전 버전의 릴레이에서 작성한 댓글은 SQLite 형식을 유지합니다. `author`는 작성자의 닉네임이며 닉네임이 없으면 이메일의 `@` 앞부분입니다. `authorAvatarUrl`은 아바타가 없으면 `null`입니다. `body`는 이미지만 있는 댓글에서 `""`입니다. `attachments`는 첨부 파일이 없으면 `[]`입니다. `build_id`가 없으면 `400`을, 알 수 없는 빌드에는 `[]`를 반환합니다.

### `POST /api/v1/comments`

댓글을 작성합니다. 이미지 하나를 선택적으로 첨부할 수 있습니다.

**인증:** 쿠키 또는 PAT(`builds:write`)

```
Content-Type: multipart/form-data

Fields:
  build_id  integer  필수
  body      string   선택 (이미지 첨부가 없으면 필수)
File:
  attachment  image  선택 (PNG, JPEG 또는 WebP; 기본 5 MB)
```

Viewer를 포함해 모든 역할이 댓글을 작성할 수 있습니다. 댓글에는 공백이 아닌 `body`나 이미지 중 하나 또는 둘 다 필요합니다. 릴레이는 첨부 파일 파트의 `Content-Type`이 PNG, JPEG, WebP 중 하나이고 바이트가 그 형식의 완전한 파일일 때만 첨부 파일을 보관합니다. 다른 첨부 파일은 버립니다. `body`가 있으면 첨부 파일 없이 댓글을 저장하고 없으면 `400`으로 거부합니다. 이미지가 크기 제한을 초과하면 댓글 전체를 거부합니다. 첫 번째 파일 파트만 첨부 파일로 보관합니다.

**응답 `201`**

```json
{
  "id": 1,
  "body": "Login button is not tappable",
  "created_at": "2026-12-06T09:30:00Z",
  "author": "Kim QA"
}
```

`created_at`과 `author`는 위 목록과 같은 방식으로 채웁니다. 이 응답에는 `authorAvatarUrl`과 `attachments`가 없습니다.

오류는 다음과 같습니다.

- `build_id`가 없거나 `body`와 보관한 이미지가 모두 없거나 이미지가 제한을 초과하면 `400`을 반환합니다. 댓글의 유일한 내용이 버려진 첨부 파일인 경우도 포함합니다. 이미지 크기 제한의 기본값은 5 MB이며 `TAPFLOW_MAX_COMMENT_BYTES`로 바꿀 수 있습니다.
- 알 수 없는 빌드에는 `404`를 반환합니다.
- 릴레이 호스트의 디스크가 너무 차서 이미지를 저장할 수 없으면 `507`을 반환합니다.

### `DELETE /api/v1/comments/:id`

댓글을 삭제합니다.

**인증:** 쿠키

**응답 `204`** (본문 없음)

댓글 작성자나 Admin만 삭제할 수 있습니다. 다른 사람이 삭제하면 `403`을 반환합니다. 알 수 없는 댓글에는 `404`를 반환합니다. 첨부 파일도 디스크에서 함께 삭제되므로 `/uploads/` URL이 더 이상 응답하지 않습니다.

## 팀 {#팀-team}

### `GET /api/v1/team/members`

모든 팀원을 가입한 순서로 반환합니다.

**인증:** 쿠키 · **역할:** Admin

**응답 `200`**

```json
[
  {
    "id": 1,
    "email": "admin@example.com",
    "display_name": "Admin",
    "role": "Admin",
    "joined_at": "2026-12-06 09:30:00"
  }
]
```

`display_name`은 팀원이 닉네임을 설정하지 않았으면 `null`입니다. 이메일 없이 초대받은 팀원에게는 `@tapflow.local`로 끝나는 임의의 주소가 있습니다.

### `POST /api/v1/team/invite`

팀원을 초대합니다.

**인증:** 쿠키 · **역할:** Admin

```
Body (JSON):
  email  string                       선택 (생략하면 초대 이메일을 보내지 않음)
  role   Admin|Developer|QA|Viewer    선택 (기본값: QA)
```

**응답 `201`**

```json
{ "token": "abc123...", "emailSent": true, "inviteUrl": "http://192.168.0.10:4000/invite?token=abc123..." }
```

초대는 **7일** 후 만료됩니다. `role`이 네 가지 중 하나가 아니면 `QA`가 됩니다. `email`이 이미 팀원에게 속해 있으면 대소문자와 관계없이 `409`를 반환합니다.

SMTP가 설정되지 않았거나 `email`을 생략했거나 전송에 실패하면 `emailSent`는 `false`입니다. `inviteUrl`을 사용해 직접 초대를 보내세요. `null`이면 팀원이 릴레이에 접속할 때 쓰는 주소로 링크를 만드세요. 형식은 `<relay-url>/invite?token=<token>`입니다.

`inviteUrl`은 초대 이메일에 담긴 링크입니다. 다만 팀원이 열 수 있는 주소가 없으면 이메일은 `localhost` 링크로 대신 보내고 `inviteUrl`은 `null`입니다. 터널의 `publicUrl`로 만들며 그 값이 없으면 `relay.url`(`TAPFLOW_RELAY_URL`)을 사용합니다. `tapflow start`나 `tapflow relay start`로 터널을 실행하면 터널이 받은 주소를 `publicUrl`로 사용합니다. Tailscale이 감지한 주소도 포함됩니다. 독립 실행형 릴레이는 설정된 값을 사용합니다. 릴레이가 HTTPS를 제공하면 `http://` 터널 주소는 사용하지 않습니다. 사용할 주소가 없거나 유일한 주소가 `localhost`처럼 팀원이 열 수 없는 주소이면 `inviteUrl`은 `null`입니다.

### `GET /api/v1/team/invitations`

대기 중인 초대를 만료가 가까운 순서로 반환합니다. 대기 중인 초대는 아직 사용되지 않았고 폐기되거나 만료되지 않은 초대입니다.

**인증:** 쿠키 · **역할:** Admin

**응답 `200`**

```json
[
  {
    "id": 1,
    "email": "qa@example.com",
    "role": "QA",
    "created_at": "2026-12-06T09:30:00.000Z",
    "expires_at": "2026-12-13T09:30:00.000Z",
    "invited_by": 1,
    "inviter_email": "admin@example.com",
    "inviter_display_name": "Admin"
  }
]
```

토큰은 반환하지 않습니다. 이메일 없이 만든 초대는 `email`이 `null`입니다. 릴레이가 초대자를 기록하기 전에 만든 초대는 `created_at`, `invited_by`, `inviter_email`, `inviter_display_name`이 `null`입니다.

### `DELETE /api/v1/team/invitations/:id`

대기 중인 초대를 폐기합니다. 초대 링크는 즉시 동작을 멈춥니다.

**인증:** 쿠키 · **역할:** Admin

**응답 `204`** (본문 없음)

이미 사용되었거나 폐기되었거나 만료된 초대, 또는 없는 초대에는 `404`를 반환합니다.

### `PATCH /api/v1/team/members/:id`

팀원의 역할을 변경합니다.

**인증:** 쿠키 · **역할:** Admin

```
Body (JSON):
  role  Admin|Developer|QA|Viewer  필수
```

**응답 `200`**

```json
{ "ok": true }
```

`role`이 네 가지 중 하나가 아니면 `400`을, 팀원이 없으면 `404`를 반환합니다. 팀원의 역할을 Admin이 아닌 역할로 바꾸면 그 팀원이 보낸 것으로 기록된 대기 중인 초대가 폐기됩니다. 초대자가 기록되지 않은 오래된 초대(`invited_by`가 `null`)는 이렇게 폐기되지 않으므로 Admin이 대기 중인 초대 목록에서 직접 폐기해야 합니다.

### `DELETE /api/v1/team/members/:id`

팀원을 삭제합니다.

**인증:** 쿠키 · **역할:** Admin

**응답 `204`** (본문 없음)

팀원을 삭제하면 그 팀원의 PAT와 그 팀원이 보낸 것으로 기록된 대기 중인 초대가 폐기되고 열려 있는 연결도 닫힙니다. 에이전트 연결도 포함됩니다. 초대자가 기록되지 않은 오래된 초대(`invited_by`가 `null`)는 이렇게 폐기되지 않으므로 Admin이 대기 중인 초대 목록에서 직접 폐기해야 합니다. 자기 자신을 삭제하면 `400`을 반환합니다. 알 수 없는 팀원에는 `404`를 반환합니다.

## 토큰(개인 액세스 토큰) {#tokens-personal-access-tokens}

<a id="토큰-personal-access-tokens"></a>

### `GET /api/v1/tokens`

자신의 PAT를 최신순으로 반환합니다.

**인증:** 쿠키

**응답 `200`**

```json
[
  {
    "id": 1,
    "name": "GitHub Actions",
    "scope": "view,builds:write",
    "last_used_at": "2026-12-06 09:30:00",
    "expires_at": "2027-01-05T09:00:00.000Z",
    "created_at": "2026-12-06 09:00:00"
  }
]
```

호출자가 Admin이더라도 목록에는 자신의 토큰만 담깁니다. `last_used_at`은 토큰을 처음 사용할 때까지 `null`이며 만료 기간이 없는 토큰의 `expires_at`은 `null`입니다. `expires_at`은 ISO 8601 형식이며 `created_at`과 `last_used_at`은 SQLite 형식입니다.

### `POST /api/v1/tokens`

PAT를 생성합니다.

**인증:** 쿠키

```
Body (JSON):
  name             string  필수
  expires_in_days  number  선택 (0 이상; 생략, null 또는 0이면 만료 없음)
  scope            string  선택 (쉼표로 구분; 기본값: view,builds:write)
```

**응답 `201`**

```json
{ "token": "tflw_pat_abc123..." }
```

토큰 값은 생성할 때 **한 번만** 반환합니다.

- `name`의 앞뒤 공백은 제거합니다. `name`이 비어 있으면 `400`을 반환합니다.
- `expires_in_days`에는 일수를 입력하며 소수도 허용합니다. `"30"` 같은 숫자 문자열도 사용할 수 있습니다. API에는 정책상 상한이 없으며 대시보드에서는 1~365일을 선택할 수 있습니다. 유한한 숫자가 아니거나(빈 문자열 포함) 음수이거나 만료 시각이 날짜로 표현할 수 있는 범위를 넘으면 `400`을 반환합니다.
- `scope`에는 `view`, `builds:write`, `agent`를 사용할 수 있습니다. 다른 값에는 `400`을 반환합니다. `scope`가 비어 있으면 기본값을 사용합니다. 릴레이 호스트가 아닌 다른 호스트의 tapflow 에이전트는 `agent` 스코프(**Agent** 유형 토큰)로 연결합니다. Admin만 이 토큰을 생성할 수 있으며 다른 역할에는 `403`을 반환합니다.

### `DELETE /api/v1/tokens/:id`

자신의 PAT 하나를 즉시 폐기합니다.

**인증:** 쿠키

**응답 `204`** (본문 없음)

토큰으로 연 연결은 닫힙니다. 다른 팀원의 토큰이나 알 수 없는 토큰에는 `404`를 반환합니다.

## 프로필 {#프로필-profile}

### `PATCH /api/v1/profile`

자신의 프로필을 수정합니다.

**인증:** 쿠키

```
Content-Type: multipart/form-data

Fields:
  display_name  string  선택
File:
  avatar        image   선택 (PNG 또는 JPEG, 최대 2 MB)
```

`display_name`의 앞뒤 공백은 제거하며 비어 있으면 닉네임을 삭제합니다. 다른 형식의 아바타는 무시합니다.

**응답 `200`**

```json
{ "ok": true }
```

`display_name`과 `avatar` 중 어느 것도 보내지 않았거나 아바타가 2 MB를 초과하면 `400`을 반환합니다. 릴레이 호스트의 디스크가 너무 차서 아바타를 저장할 수 없으면 `507`을 반환합니다.

### `PATCH /api/v1/me/preferences`

자신의 Flow Capture 설정을 변경합니다.

**인증:** 쿠키

```
Body (JSON):
  flowCapture  boolean  필수
```

**응답 `200`**

```json
{ "flowCapture": false }
```

대시보드의 **Capture my steps**에 해당합니다. 릴레이는 계정마다 이 불리언 값만 저장하며 기본값은 `true`입니다. 값이 `true`이면 릴레이는 캡처가 끝날 때까지 이 계정이 대시보드에서 탭하고 스와이프하고 입력한 내용을 메모리에 캡처합니다([제한 사항](/ko/testing/flow-capture#limits)). `false`로 바꾸면 이미 캡처한 단계도 버립니다. 기록 중 tapflow가 기기에서 읽는 내용과 비밀번호 필드를 처리하는 방법은 Flow Capture의 [tapflow가 기기에서 읽는 내용](/ko/testing/flow-capture#what-tapflow-reads)과 [시크릿](/ko/testing/flow-capture#secrets)을 참고하세요.

`flowCapture`가 불리언이 아니거나 본문이 유효한 JSON이 아니면 `400`을 반환합니다.

## 설정 {#settings}

<a id="설정-settings"></a>

### `GET /api/v1/settings`

팀 설정을 반환합니다.

**인증:** 쿠키

**응답 `200`**

```json
{
  "team_name": "My Team",
  "logo_url": "/uploads/team/logo.png",
  "video_pass_retention_days": 3,
  "video_storage_cap_mb": 20480,
  "video_usage_bytes": 5368709120,
  "video_effective_cap_bytes": 21474836480
}
```

`logo_url`은 로고가 없으면 `null`입니다. `video_*` 필드는 [플로우 실행 영상](#run-videos) 정책을 나타내며 모두 정수입니다. `video_usage_bytes`는 현재 영상이 사용하는 공간입니다. `video_effective_cap_bytes`는 저장 공간 설정값과 디스크의 사용 가능 공간 중 작은 값입니다. 사용 가능 공간은 현재 사용량에 [디스크 여유 공간 하한](#run-videos)을 초과하는 빈 공간을 더한 값입니다.

### `PATCH /api/v1/settings`

팀 설정을 변경합니다.

**인증:** 쿠키 · **역할:** Admin

```
Content-Type: multipart/form-data

Fields:
  team_name                  string   선택
  video_pass_retention_days  integer  선택 (0–365; 통과한 플로우의 영상 보관 일수)
  video_storage_cap_mb       integer  선택 (100–10485760; 영상 저장 용량, MB)
File:
  logo                       image    선택 (PNG 또는 JPEG, 최대 2 MB)
```

`team_name`의 앞뒤 공백은 제거하며 비어 있으면 무시합니다. 다른 형식의 로고도 무시합니다.

**응답 `200`**

```json
{ "ok": true }
```

`video_*` 필드가 범위 안의 정수가 아니거나 로고가 2 MB를 초과하면 `400`을 반환합니다. 릴레이 호스트의 디스크가 너무 차서 로고를 저장할 수 없으면 `507`을 반환합니다.

## 녹화 {#녹화-recordings}

### `POST /api/v1/recordings/upload`

화면 녹화를 업로드합니다.

**인증:** 쿠키

```
Content-Type: multipart/form-data
Query:
  sessionId  string   선택
  buildId    integer  선택  (0 이상)
File:
  file       file     필수 (필드 이름 무관, 파일 이름과 함께 전송. WebM이나 MP4 같은 영상)
```

**응답 `200`**

```json
{ "url": "/api/v1/recordings/abc123.webm" }
```

릴레이는 요청마다 파일 하나를 받습니다. 녹화는 업로드 후 **72시간** 동안 목록에서 조회하고 다운로드할 수 있습니다. 릴레이는 시작할 때와 이후 하루에 한 번 만료된 녹화를 삭제하므로 파일은 업로드 후 72~96시간 사이에 삭제됩니다.

오류는 다음과 같습니다.

- `buildId`가 0 이상의 정수가 아니면(`-1`, `1.5`) `400`을, 그 id의 빌드가 없으면 `404`를 반환합니다. 둘 다 릴레이가 아무것도 저장하기 전에 반환합니다. 빈 `buildId=`는 생략한 것으로 처리합니다.
- 파일이 없으면 `400`을 일반 텍스트로 반환합니다.
- 파일이 제한을 초과하면 `413`을 반환합니다. 기본값은 2 GB이며 `TAPFLOW_MAX_RECORDING_BYTES`로 바꿀 수 있습니다.
- 릴레이 호스트의 디스크가 너무 차서 파일을 저장할 수 없으면 `507`을 반환합니다.
- 릴레이가 업로드를 읽거나 저장하지 못하면 `500`을 일반 텍스트로 반환합니다.

### `GET /api/v1/recordings`

만료되지 않은 녹화를 최신순으로 반환합니다.

**인증:** 쿠키

```
Query:
  buildId  integer  선택
```

**응답 `200`**

```json
[
  {
    "id": 1,
    "url": "/api/v1/recordings/abc123.webm",
    "sessionId": "sess_xxx",
    "fileSize": 1048576,
    "mime": "video/webm",
    "createdAt": "2026-12-06 09:30:00",
    "expiresAt": "2026-12-09 09:30:00"
  }
]
```

목록에는 모든 팀원의 녹화가 담깁니다. 업로드할 때 세션을 지정하지 않았으면 `sessionId`는 `null`입니다. `fileSize`의 단위는 바이트입니다.

### `GET /api/v1/recordings/:filename`

녹화 파일을 다운로드합니다.

**인증:** 쿠키

**응답 `200`**: 업로드한 유형으로 첨부 파일(`Content-Disposition: attachment`)을 보냅니다.

오류는 일반 텍스트로 반환합니다. 파일 이름이 유효하지 않으면 `400`을, 녹화가 없거나 만료되었으면 `404`를 반환합니다. 만료된 녹화를 다운로드하려고 하면 녹화를 삭제합니다.

## 실행 기록 {#runs}

`tapflow flow run`에 소유자가 Viewer가 아닌 API 유형 토큰이 있으면 실행마다 기록을 작성합니다([기록 남기기](/ko/automation/runs#recording)). 대시보드의 [플로우 실행 기록 (Flow Runs)](/ko/automation/runs) 페이지는 이 기록을 읽으며 아래 조회 엔드포인트를 사용하면 기록을 바탕으로 자체 CI 대시보드를 만들 수 있습니다.

실행을 생성한 계정만 실행에 쓸 수 있습니다. PAT로 생성한 실행에는 그 PAT로만 쓸 수 있습니다. 쿠키로 생성한 실행에는 그 계정의 쿠키나 `builds:write`가 있는 그 계정의 PAT로 쓸 수 있습니다. 쓰기 엔드포인트는 다음 오류를 반환합니다.

- 알 수 없는 실행에는 `404` `Run not found`를, `idx`가 실행의 플로우 범위를 벗어나면 `404` `No such flow in this run`을 반환합니다. 플로우 결과 보고와 시작, 영상 쓰기에 적용됩니다.
- 위 규칙에서 허용하지 않는 인증 정보에는 `403` `Only the run that created this record may write to it`을 반환합니다.
- 러너가 `finish`를 보낸 뒤에는 `409` `Run already finished`를 반환합니다. 릴레이가 종료한 실행(`finishedBy: "relay"`)에는 `finish`를 포함해 계속 쓸 수 있습니다.

JSON 본문의 크기는 최대 1 MB이며 JSON 객체가 아닌 본문에는 `400`을 반환합니다. 영상의 `open`과 `end` 본문은 대신 최대 16 KB입니다.

빌드가 있는 실행은 빌드를 삭제할 때 함께 삭제합니다. 빌드 없이 생성한 실행은 생성 후 7일이 지나면 릴레이가 매일 정리할 때 삭제합니다.

### `POST /api/v1/runs`

실행 기록을 생성합니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

```
Body (JSON):
  client          string   필수  (1~200자) 러너의 WebSocket ?client= 값입니다. 이 소켓이 열려 있는 동안 실행이 진행 중인 것으로 봅니다
  flows           array    필수  (최대 500개) 실행할 플로우: [{ name: string 필수, file: string 선택 }]. name과 file은 500자를 넘으면 잘라 냅니다
  buildId         integer  선택  (0 이상) 테스트 대상 빌드입니다. null은 지정하지 않은 것으로 봅니다
  ci              object   선택  { provider?, branch?, commit?, jobUrl? }. 객체가 있으면 CI 실행으로 표시합니다. provider, branch, commit은 각각 50자, 500자, 100자를 넘으면 잘라 냅니다. jobUrl은 http(s) 주소일 때만 저장합니다
  serviceTier     object   선택  실행 시 기기에 부팅을 요청한 설정: { name: "stock" | "lean" | "slim", keep: [feature] }. 두 필드 모두 필수입니다. 기기가 부팅되기 전에 요청한 그대로 기록합니다. 이 형식이 아니면 저장하지 않습니다
  resetRequested  boolean  선택  실행에서 기기 초기화를 요청했는지 여부입니다. 초기화를 요청했지만 결과를 보고하지 않은 실행과 요청하지 않은 실행을 구분하는 데 씁니다
```

**응답 `201`**

```json
{ "id": "3f2b0c7e-8a41-4b5e-9d0f-1c2d3e4f5a6b" }
```

`buildId`가 음이 아닌 정수가 아니거나 빌드를 가리키지 않으면 `400` `buildId does not name a build`를 반환합니다. 플로우 항목에 비어 있지 않은 `name`이 없으면 `400` `every flow needs a name`을 반환합니다.

러너의 소켓이 닫히면 릴레이가 실행을 종료합니다. 릴레이 재시작 때처럼 러너가 소켓을 닫지 않고 사라진 실행은 60초 동안 쓰기가 없고 러너가 연결되어 있지 않으면 종료합니다. 이 확인은 실행을 읽을 때와 매일 정리할 때 수행하며 타이머로 수행하지는 않습니다.

### `POST /api/v1/runs/:id/device`

기기 부팅 결과를 보고합니다. 기기가 이미 켜져 있었는지와 초기화한 항목을 포함합니다. 러너는 부팅 응답을 받는 즉시 보고하므로 이후 설치에 실패하거나 실행이 취소되어도 결과가 남습니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

```
Body (JSON):
  sessionId   string   선택  기기가 속한 세션입니다. 여러 기기에서 실행하면 세션마다 항목 하나를 저장합니다
  deviceId, deviceName  string  선택  sessionId가 있을 때만 저장합니다
  cold        boolean  선택  기기가 이미 켜져 있었다면 false
  runReset    object   선택  { done: [item], failed: [item] }. 알 수 없는 항목은 버립니다. 이 형식이 아니면 저장하지 않습니다
```

**응답 `200`**

```json
{ "ok": true }
```

같은 세션으로 다시 보고하면 그 기기의 항목을 덮어씁니다. 첫 번째 기기이거나 `sessionId` 없이 보고하면 실행의 최상위 `cold`와 `report`도 덮어쓰므로 `cold`를 생략하면 최상위 필드에서도 사라집니다. 유형이 잘못된 필드는 요청을 거부하지 않고 버립니다.

### `POST /api/v1/runs/:id/flows/:idx/start`

기기에서 플로우 `idx`가 시작되었다고 보고합니다. 대시보드는 이렇게 보고한 플로우를 그 기기에서 실행 중으로 표시합니다. 이미 결과를 보고한 플로우는 변경하지 않습니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

```
Body (JSON):
  sessionId   string  필수  플로우를 실행하는 기기의 세션
  deviceId, deviceName  string  선택
```

**응답 `200`**

```json
{ "ok": true }
```

본문에 `sessionId`가 없으면 `400` `sessionId is required`를 반환합니다.

### `POST /api/v1/runs/:id/flows/:idx`

플로우 `idx`의 결과를 보고합니다. 같은 플로우를 다시 보고하면 결과를 덮어씁니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

```
Body (JSON):
  status          string   필수  "passed" | "failed" | "skipped"
  skipReason      string   건너뛴 경우 필수, 그 외에는 생략하거나 null  "app-mismatch" | "tag-filter"
  durationMs      integer  필수  (0 이상)
  steps           array    필수  (최대 1000개) 플로우의 단계이며, 필드는 아래와 같습니다
  failureKind     string   선택  (50자를 넘으면 잘라 냄) 러너가 "product" 또는 "environment"를 보냅니다. 건너뛴 플로우에는 저장하지 않습니다
  failureMessage  string   선택  (4000자를 넘으면 잘라 냄) 건너뛴 플로우의 경우 건너뛴 이유를 글로 설명합니다
  deviceId, deviceName, platform  string  선택
  screenshotMissed  boolean  선택  러너가 스크린샷을 찍으려 했으나 얻지 못한 경우 true
  retries         array    선택  첫 시도가 실패한 뒤의 재시도, 최대 10개: [{ status, durationMs, failureKind?, failureMessage? }]. retries를 보낼 때 플로우의 status에는 마지막 시도의 결과를, 나머지 필드에는 첫 시도의 값을 넣습니다. retries 항목의 status가 "passed"나 "failed"가 아니면 그 항목은 버립니다

Each step (JSON):
  status       string   필수  "passed" | "failed" | "skipped"
  index        integer  선택  (0 이상) 기본값: steps에서 이 단계의 위치
  name         string   선택  기본값: ""
  durationMs   integer  선택  (0 이상) 기본값: 0
  message      string   선택  (2000자를 넘으면 잘라 냄)
  reach        string   선택  "verified" | "delivered" | "unchecked". 다른 값이면 저장하지 않습니다
  reachNote    string   선택  reach가 "unchecked"일 때만 저장합니다
  effect       string   선택  "confirmed" | "failed". 다른 값이면 저장하지 않습니다
  suggestions  array    선택  실패한 단계에만 최대 3개를 저장합니다: [{ yaml, element: { role, label, identifier? } }]. yaml이 "tapOn: ", "turnOn: ", "turnOff: " 중 하나로 시작하고 최대 600자이며, role, label, identifier가 각각 최대 50자, 200자, 200자인 경우에만 제안을 저장합니다
  anchorFailure  object  선택  실패한 단계에만 저장합니다: { reason, missing?, expect }. reason은 "not-shown"(missing에 끝까지 빠진 요소) 또는 "already"(missing 없음)입니다. missing과 expect는 { appear?, gone? } 모양입니다. 각 목록은 id나 text가 있는 요소 { id?, text?, role?, checked?, selected?, ignoreNumbers? } 1~8개입니다. ignoreNumbers는 true이거나 없으며 text가 있는 appear 요소에만 붙습니다. 다른 키가 있거나 id나 text가 200자를 넘거나 missing의 요소가 expect에 없으면 통째로 저장하지 않습니다
  load         object   선택  실패한 단계에만 저장합니다: { screenReads, slowestReadMs?, hostCpuPercent? }. slowestReadMs는 0 이상의 정수이고 screenReads가 0보다 클 때만 저장합니다. hostCpuPercent는 0에서 100까지입니다. 맞지 않는 값은 버리고, 둘 다 남지 않으면 객체 전체를 버립니다
```

**응답 `200`**

```json
{ "ok": true }
```

`retries`와 함께 `passed`로 보고한 플로우는 flaky이며 응답에 `"flaky": true`가 추가됩니다. 재시도를 지원하지 않는 이전 버전의 릴레이는 이 필드 없이 응답하고 플로우를 일반 통과로 저장합니다.

`skipped`는 러너가 실행하지 않은 플로우입니다. 플로우의 `appId`가 빌드의 bundle ID와 다르면 `app-mismatch`, 태그 옵션으로 제외되었으면 `tag-filter`입니다. 건너뛰지 않은 플로우에 `skipReason`을 지정하면 `400`을 반환합니다. 이미 `passed`나 `failed`로 보고한 플로우는 건너뛴 것으로 보고할 수 없습니다(`409`).

### `POST /api/v1/runs/:id/flows/:idx/screenshot`

결과를 보고한 플로우의 스크린샷을 업로드합니다. 실패한 화면이나 통과한 플로우가 끝난 화면입니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

본문은 이미지 바이트 그대로입니다. 릴레이는 본문 앞부분의 바이트를 보고 PNG와 JPEG를 구분합니다.

**응답 `200`**

```json
{ "ok": true }
```

아직 결과를 보고하지 않은 플로우에는 `404` `Report the flow before its screenshot`을, 건너뛴 플로우에는 `409` `A skipped flow has no screenshot`을 반환합니다. 본문이 5 MB를 초과하면 `413`을, PNG나 JPEG가 아니면 `415`를, 릴레이 디스크가 가득 찼으면 `507`을 반환합니다. `413`, `415`, `507`의 경우 플로우에 이미 스크린샷이 있지 않다면 릴레이가 이유를 `screenshotNote`로 기록합니다.

### `POST /api/v1/runs/:id/finish`

실행을 종료합니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

```
Body (JSON):
  status        string   필수  "passed" | "failed" | "aborted"
  exitCode      integer  필수  (0 이상)
  failureKind   string   선택  (50자를 넘으면 잘라 냄) 러너가 "product" 또는 "environment"를 보냅니다
  errorMessage  string   선택  (4000자를 넘으면 잘라 냄) 예를 들어 플로우가 시작되기 전에 실행이 실패한 이유
```

**응답 `200`**

```json
{ "ok": true }
```

`finish`를 두 번째로 보내면 `409` `Run already finished`를 반환합니다.

### `GET /api/v1/runs`

실행 기록을 최신순으로 나열합니다.

**인증:** 쿠키 또는 PAT(`view`)

```
Query:
  ci      "1" | "0"  선택  CI 실행만 / 로컬 실행만. 다른 값은 무시합니다
  status  string     선택  running | passed | failed | aborted
  flow    string     선택  플로우 이름의 일부, ASCII 영문자의 대소문자 구분 없음
  build   integer    선택  (0 이상)
  before  string     선택  이전 응답의 nextCursor: 더 오래된 실행 페이지
  after   string     선택  이전 응답의 prevCursor: 더 최근 실행 페이지
  limit   integer    선택  기본값 50, 최대 100
```

**응답 `200`**

```json
{
  "items": [
    {
      "id": "3f2b0c7e-8a41-4b5e-9d0f-1c2d3e4f5a6b",
      "status": "failed",
      "finishedBy": "client",
      "failureKind": "product",
      "errorMessage": null,
      "exitCode": 1,
      "isCi": true,
      "ci": { "provider": "github", "branch": "main", "commit": "abc1234", "jobUrl": "https://github.com/acme/app/actions/runs/1" },
      "serviceTier": null,
      "deviceReset": null,
      "build": { "id": 7, "appName": "Coffee", "versionName": "1.2.0", "buildNumber": "42", "platform": "ios" },
      "createdBy": "ci-bot",
      "flowsTotal": 2,
      "flowsPassed": 1,
      "flowsFailed": 1,
      "flowsFlaky": 0,
      "flowsSkipped": 0,
      "createdAt": "2026-12-06 09:30:00",
      "finishedAt": "2026-12-06 09:31:05"
    }
  ],
  "nextCursor": "41",
  "prevCursor": null
}
```

`build`, `before`, `after`가 음이 아닌 정수가 아니면 `400`을 반환합니다. `build`, `before`, `after`, `ci`가 비어 있으면 지정하지 않은 것으로 취급하지만 `status`가 비어 있으면 어떤 실행과도 일치하지 않습니다. `limit`이 100을 초과하면 100으로 낮추고 양의 정수가 아니면 50으로 취급합니다.

더 오래된 실행이 없으면 `nextCursor`가 `null`이며 더 새로운 실행이 없으면 `prevCursor`가 `null`입니다. `finishedBy`, `failureKind`, `errorMessage`, `exitCode`, `finishedAt`은 실행이 끝날 때까지 `null`입니다. `failureKind`와 `errorMessage`는 종료 후에도 `null`일 수 있습니다. 로컬 실행의 `ci`는 `null`이며 러너가 보내지 않은 `ci` 필드도 `null`입니다. `serviceTier`, `deviceReset`, `build`, `createdBy`는 `null`일 수 있습니다. `build`의 `appName`, `versionName`, `buildNumber`, `platform`도 `null`일 수 있습니다.

`flowsFlaky`는 `flowsPassed` 중 재시도에서만 통과한 플로우의 수입니다.

`finishedBy: "relay"`는 러너가 `finish`를 보내기 전에 사라져 릴레이가 실행을 종료했음을 뜻합니다. 종료 시점은 [`POST /api/v1/runs`](#post-api-v1-runs)를 참고하세요. 이런 실행은 `status: "aborted"`, `failureKind: "holder-lost"`, `errorMessage: "The flow runner disconnected before the run finished"`를 가집니다. [플로우 실행 기록 (Flow Runs)](/ko/automation/runs#statuses) 페이지는 `aborted`를 **Cancelled**로 표시하고 `failureKind`가 `environment`인 `failed` 실행을 **Environment problem**으로 표시합니다.

### `GET /api/v1/runs/:id`

실행 하나와 각 플로우의 결과를 반환합니다.

**인증:** 쿠키 또는 PAT(`view`)

응답에는 목록 항목에서 `flowsPassed`, `flowsFailed`, `flowsFlaky`, `flowsSkipped`를 뺀 필드와 다음 필드가 있습니다.

- `deviceReset`: 실행에서 요청한 기기 초기화 내용과 러너가 보고한 결과입니다. 초기화 기능이 생기기 전 러너의 실행에서는 `null`입니다. `requested`는 실행에서 초기화를 요청했는지 나타냅니다. 부팅을 보고하면 `booted: true`가 추가되며 러너가 `cold`와 `report`를 보냈다면 그 값도 추가됩니다. 러너가 세션을 지정하면 `devices`에 기기별 `sessionId`, `deviceId`, `deviceName`, `cold`, `report`가 담깁니다. 기기가 여러 대이면 `devices` 옆의 필드는 첫 번째 기기의 값입니다. 목록 항목에도 이 필드가 있습니다.
- `flows`: 계획한 순서의 플로우입니다. 모든 플로우에 `idx`, `name`, `file`, `status`, `video`가 있습니다.
  - 결과를 보고한 플로우에는 `status`(`passed` 또는 `failed`), `steps`, `device`, `durationMs`, `failureKind`, `failureMessage`, `hasScreenshot`, `screenshotNote`가 있습니다. `device`는 `{ id, name, platform }`이며 러너가 `deviceId`를 보내지 않았으면 `null`입니다.
  - `screenshotNote`는 플로우에 스크린샷이 없는 이유입니다. 릴레이가 업로드를 거부했으면 `too-large`, `not-image`, `storage-full` 중 하나이며 러너가 스크린샷 촬영을 시도했지만 얻지 못했으면 `not-taken`입니다. 플로우에 스크린샷이 있거나 알려진 이유가 없으면 `null`입니다.
  - 다시 실행한 플로우에는 `retries`가 있고 재시도에서 통과했다면 `flaky: true`도 있습니다. 플로우의 `status`는 마지막 시도의 결과이고 나머지 필드는 첫 시도의 값입니다.
  - 건너뛴 플로우에는 `status: "skipped"`, `skipReason`과 이유를 설명하는 `failureMessage`가 있습니다.
  - `video`는 `{ ended, endReason, evicted, notRecorded, bytes }`이며 영상이 없으면 `null`입니다. `notRecorded`는 러너가 영상을 보관하지 못한 이유를 나타냅니다(`jpeg`, `no-keyframe`).
  - 아직 결과를 보고하지 않은 플로우는 진행 중인 실행에서 `running`(현재 진행 중) 또는 `pending`이며 종료된 실행에서는 `not-run`입니다. 러너가 시작을 보고한 `running` 플로우에는 `device`(`id`, `name`, `sessionId`)가 있습니다. 시작을 보고하지 않는 러너의 실행에서는 아직 결과를 보고하지 않은 첫 플로우를 `running`으로 표시합니다.
- `watchSessionId`: 러너가 현재 보유한 세션으로 [진행 중인 실행 지켜보기](/ko/automation/runs#watch-a-run) 링크 주소에 사용합니다. 실행 중이 아니면 `null`입니다.
- `watchSessionIds`: 러너가 현재 보유한 모든 세션입니다. 여러 기기에서 실행할 때는 기기마다 하나씩 있습니다. 실행 중이 아니면 비어 있습니다.

알 수 없는 실행에는 `404` `Run not found`를 반환합니다.

### `GET /api/v1/runs/:id/flows/:idx/screenshot`

플로우의 스크린샷을 반환합니다.

**인증:** 쿠키 또는 PAT(`view`)

**응답 `200`**: `image/png` 또는 `image/jpeg` 본문과 `Cache-Control: private, max-age=3600` 헤더를 반환합니다.

스크린샷이 없는 플로우에는 `404`를 반환합니다.

## 플로우 실행 영상 {#run-videos}

러너는 플로우가 실행되는 동안 각 플로우의 영상을 업로드합니다. 러너가 영상을 열고(`open`) 번호가 매겨진 청크를 보낸 뒤(`chunks`) 영상을 종료합니다(`end`). 대시보드는 청크 목록을 읽고(`index`) 파일을 가져옵니다. 파일은 바이트 범위 요청에도 응답합니다.

쓰기에는 두 가지 차이를 제외하면 [실행 엔드포인트](#runs)와 같은 규칙을 적용합니다. 러너가 `finish`를 보낸 뒤에도 마지막 플로우 영상의 끝부분이 도착할 수 있도록 120초 동안 모든 플로우의 영상 쓰기를 받습니다. 릴레이가 실행을 종료하면(`finishedBy: "relay"`) 영상은 종료된 것으로 취급하며(`runner-lost`) 청크에는 `409`를 반환합니다.

릴레이는 다음 두 경우에 영상을 삭제합니다. 두 경우 모두 종료된 실행에서 끝난 영상에만 적용합니다. flaky 플로우의 영상은 실패한 시도를 담고 있으므로 통과한 플로우가 아니라 실패한 플로우의 영상으로 다룹니다.

- 통과한 플로우의 영상이 보관 기간보다 오래되면 삭제합니다. 기본 보관 기간은 3일입니다.
- 저장 공간이 가득 차면 공간을 확보하도록 영상을 삭제합니다. 통과한 플로우의 영상을 오래된 순서로 먼저 삭제하고 나머지 영상도 오래된 순서로 삭제합니다. 청크를 저장하면 영상의 총용량이 저장 공간 상한을 넘거나 릴레이 호스트의 디스크 여유 공간이 1 GB와 디스크 용량의 10% 중 더 큰 값보다 작아질 때 저장 공간이 가득 찬 것으로 봅니다. 저장 공간 상한의 기본값은 20480 MB(20 GB)입니다.

보관 기간과 저장 공간 상한은 [팀 설정](#settings)에서 정합니다. 디스크 여유 공간 하한은 고정되어 있습니다.

### `POST /api/v1/runs/:id/flows/:idx/video/open`

플로우의 영상을 엽니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

본문은 영상 메타데이터를 담은 JSON 객체이며 최대 16 KB입니다. `formatVersion`은 `1`이어야 합니다. 나머지는 러너의 메타데이터로 받은 그대로 저장합니다.

**응답 `201`**

```json
{ "ok": true, "nextSeq": 0 }
```

이미 열린 영상을 열면 다음에 보낼 `nextSeq`와 함께 `200`을 반환합니다. `end`로 종료했거나 더 이상 보관하지 않는 영상에는 `409` `Video already ended`를 반환합니다. 릴레이가 실행을 종료해서 종료된 것으로만 보는 영상(`runner-lost`)은 여기서 `200`을 반환하지만 청크에는 `409`를 반환합니다. 러너가 실행을 끝낸 지 120초가 지나면(`truncated`) 영상 열기와 청크 전송 모두 `409` `Run already finished`를 반환합니다. 본문이 16 KB를 초과하면 `413` `Video metadata too large`를, `formatVersion`이 `1`이 아니면 `400` `Unsupported video format version`을 반환합니다.

### `POST /api/v1/runs/:id/flows/:idx/video/chunks/:seq`

청크 `seq`를 보냅니다. 번호는 0~10000입니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

본문은 청크의 바이트 그대로이며 크기는 1바이트부터 최대 8 MB입니다.

```
Headers:
  X-Start-Ms  integer  필수  (0 이상) 영상 시간 기준 청크의 첫 기록 시점, ms
  X-Keyframe  string   선택  청크가 디코딩을 시작할 수 있는 키프레임으로 시작하면 "1". 다른 값은 키프레임이 없는 것으로 봅니다
```

**응답 `200`**

```json
{ "ok": true, "nextSeq": 1 }
```

`nextSeq`는 `seq` + 1입니다. 현재 `nextSeq`보다 번호가 작은 청크에는 `"duplicate": true`와 현재 `nextSeq`를 담아 `200`을 반환하며 청크를 저장하지 않습니다. 따라서 건너뛴 번호가 나중에 도착해도 `gaps`에 남습니다.

열지 않은 영상에는 `404`를, 더 이상 보관하지 않는 영상에는 `410`을, 종료된 영상에는 `409`를 반환합니다.

다음 세 오류에는 `reason`이 있습니다.

| 상태 | `reason` | 발생 조건 | 영상 종료 여부 |
|---|---|---|---|
| `413` | `chunk-too-large` | 청크가 8 MB를 초과합니다 | 아니요 |
| `413` | `size-limit` | 청크를 추가하면 플로우의 영상이 100 MB를 초과합니다 | 예 |
| `507` | `storage-full` | 릴레이가 청크를 저장할 공간을 확보하지 못했습니다 | 예 |

### `POST /api/v1/runs/:id/flows/:idx/video/end`

영상을 종료합니다. 첫 번째 종료만 기록하므로 다시 보내도 변경되지 않습니다.

**인증:** 쿠키 또는 PAT(`builds:write`) · **역할:** Admin, Developer, QA

```
Body (JSON):
  lastSeq  integer  필수  (-1~10000) 마지막으로 보낸 청크, 보낸 청크가 없으면 -1
  reason   string   필수  done | cancelled | size-limit | storage-full | runner-lost | truncated
```

**응답 `200`**

```json
{ "ok": true }
```

열린 영상이 없는 플로우에는 `404` `No video for this flow`를 반환합니다. 다른 `reason`에는 `400` `Unknown end reason`을 반환합니다. 본문이 16 KB를 초과하면 `413`을 반환합니다.

### `GET /api/v1/runs/:id/flows/:idx/video/index`

영상의 청크 목록을 반환합니다.

**인증:** 쿠키 또는 PAT(`view`)

**응답 `200`**

```json
{
  "meta": { "formatVersion": 1, "codec": "h264", "platform": "ios", "clockBase": 1765013400000, "flowStartMs": 1500 },
  "bytes": 2483201,
  "ended": true,
  "endReason": "done",
  "evicted": false,
  "chunks": [{ "seq": 0, "offset": 0, "length": 412300, "startMs": 0, "keyframe": true }],
  "gaps": []
}
```

`meta`는 러너가 `open`에 보낸 객체입니다. 그 안의 `clockBase`는 Unix epoch 기준 밀리초이며 `startMs`와 `flowStartMs`는 영상의 시계를 기준으로 한 밀리초입니다. 영상이 종료되지 않은 동안 `endReason`은 `null`입니다. `gaps`에는 건너뛴 청크 번호가 나열됩니다. 건너뛴 청크를 나중에 보내도 저장하지 않으므로 번호가 `gaps`에 남습니다.

`end`를 보내지 않아도 실행이 종료된 지 120초가 넘거나(`endReason: "truncated"`) 러너의 연결이 끊겨 릴레이가 실행을 종료하면(`runner-lost`) 영상은 `ended`가 됩니다.

### `GET /api/v1/runs/:id/flows/:idx/video`

영상 파일을 반환합니다.

**인증:** 쿠키 또는 PAT(`view`)

**응답 `200`**: `application/octet-stream` 본문과 `Content-Disposition: attachment`, `Accept-Ranges: bytes` 헤더를 반환합니다.

`Range` 헤더를 보내면 파일의 일부를 반환합니다(`206`). 범위의 형식이 잘못되었거나 파일을 벗어나면 본문 없이 `Content-Range: bytes */<size>` 헤더와 함께 `416`을 반환합니다. 기록 중인 영상에는 `Cache-Control: no-store`를 적용합니다. 종료된 영상에는 `private, max-age=3600`을 적용하고 `ETag`를 반환합니다. 더 이상 보관하지 않는 영상에는 `410`을 반환합니다.

## 에이전트 {#에이전트-agents}

### `GET /api/v1/agents`

리소스 샘플이 기록된 에이전트의 이름을 이름순으로 반환합니다.

**인증:** 쿠키

**응답 `200`**

```json
["mac-mini-lab", "mac-mini-office"]
```

샘플은 30일 동안 보관하므로 현재 연결되지 않은 에이전트도 표시될 수 있습니다.

### `GET /api/v1/agents/:name/resources`

특정 에이전트의 CPU와 RAM 시계열 데이터를 반환합니다.

**인증:** 쿠키

```
Query:
  range  1h|6h|24h|7d  선택 (기본값: 1h)
```

**응답 `200`**

```json
[
  { "cpu_percent": 44.2, "mem_percent": 61.0, "recorded_at": "2026-12-06T09:30:00.000Z" }
]
```

샘플은 오래된 순서로 나열합니다. 각 샘플은 에이전트가 1분 동안 보고한 값의 평균입니다. 샘플은 30일 동안 보관합니다. `range`가 네 값 중 하나가 아니면 `1h`로 취급합니다.

## 기기 설정 {#device-settings}

QA 세션의 기기 목록에 적용하는 설정입니다. 설정은 릴레이에 저장하며 Mac의 기기는 변경하지 않습니다. 기기는 `agent`와 `deviceId`로 지정합니다. `agent`는 기기 목록의 `agentKey`입니다. 대시보드의 `agents:listed` 메시지와 MCP 서버의 `list_devices` 반환값에서 확인할 수 있습니다. `deviceId`는 기기의 `id`로 iOS에서는 UDID, Android에서는 `avd:<AVD name>`입니다. [기기 목록 정리](/ko/testing/qa-session#organize-devices)를 참고하세요.

### `PUT /api/v1/device-prefs`

대시보드에서 모든 팀원의 기기 목록에 기기가 표시되지 않도록 숨기거나 기기에 이름을 지정합니다.

**인증:** 쿠키 · **역할:** Admin

```
Body (JSON):
  agent        string          필수  (1~200자)
  deviceId     string          필수  (1~200자)
  hidden       boolean         선택  생략하면 현재 값을 유지합니다
  displayName  string | null   선택  (앞뒤 공백 제거 후 최대 100자, 넘으면 거부) 생략하면 현재 값을 유지합니다. 빈 문자열 또는 null이면 기기 자체 이름으로 돌아갑니다
```

**응답 `200`**

```json
{ "ok": true, "hidden": true, "displayName": "Release phone" }
```

`displayName`은 별도 이름을 설정하지 않았으면 `null`입니다. `displayName`이 앞뒤 공백을 뺀 뒤 100자를 넘거나 문자열도 `null`도 아니면 `400`을 반환합니다. 기기가 숨김 상태도 아니고 이름도 변경되지 않은 상태가 되면 저장된 설정을 삭제합니다. 숨긴 기기도 기기 목록 데이터에는 `hidden: true`로 남으므로 MCP 클라이언트와 자동화 실행에서 계속 사용할 수 있습니다.

### `PUT /api/v1/device-favourites`

기기를 자신의 즐겨찾기에 추가합니다. 즐겨찾기는 개인마다 따로 있습니다.

**인증:** 쿠키 또는 PAT(`view`)

```
Body (JSON):
  agent     string  필수  (1~200자)
  deviceId  string  필수  (1~200자)
```

**응답 `200`**

```json
{ "ok": true }
```

이미 즐겨찾기에 있는 기기에 다시 호출해도 `200`을 반환합니다.

### `DELETE /api/v1/device-favourites`

기기를 자신의 즐겨찾기에서 제거합니다.

**인증:** 쿠키 또는 PAT(`view`)

본문과 응답은 `PUT`과 같습니다. 즐겨찾기에 없는 기기를 제거해도 `200`을 반환합니다.

## 세션 {#세션-sessions}

MCP 서버의 `list_devices` 결과에서 `sessionId`를 찾으세요. 로그인한 팀원은 누구나 어떤 세션에서든 세 엔드포인트를 모두 호출할 수 있습니다. 공통 오류는 다음과 같습니다.

| 상태 | 발생 조건 |
|---|---|
| `404` | 세션이 없습니다(`Session not found`) |
| `409` | 기기가 종료되어 있습니다(`Device is not booted`) |
| `502` | 에이전트가 오프라인이거나(`Agent offline`) 에이전트가 오류를 반환했습니다. 오류를 반환한 경우 메시지도 함께 반환합니다. `reach`는 아래 설명한 한 경우에 대신 `200`으로 응답합니다 |
| `504` | 에이전트가 제시간에 응답하지 않았습니다. 제한 시간은 각 엔드포인트에 표시합니다 |

### `GET /api/v1/sessions/:sessionId/screenshot`

세션 기기의 현재 화면을 이미지로 반환합니다.

**인증:** 쿠키 또는 PAT(`view`)

```
Query:
  format  png|jpeg  선택 (기본값: png). 다른 값은 png로 봅니다
```

**응답 `200`**: `image/png` 또는 `image/jpeg` 본문을 반환합니다.

제한 시간은 10초입니다.

### `GET /api/v1/sessions/:sessionId/ui-tree`

세션 기기의 현재 화면에 있는 UI 요소를 반환합니다.

**인증:** 쿠키 또는 PAT(`view`)

**응답 `200`**

```json
{
  "elements": [
    {
      "role": "button",
      "label": "Sign in",
      "identifier": "login_button",
      "frame": { "x": 0.1, "y": 0.8, "width": 0.8, "height": 0.06 },
      "enabled": true
    }
  ],
  "interfaceTurn": 90,
  "aspect": 0.46
}
```

제한 시간은 15초입니다.

모든 요소에 `role`, `label`, `frame`, `enabled`가 있습니다. iOS 에이전트가 읽는 트리에는 요소의 활성화 여부가 없으므로 iOS 에이전트는 항상 `enabled: true`로 보고합니다. `identifier`, `placeholder`(텍스트 필드의 플레이스홀더, iOS 전용), `rawRole`(플랫폼 자체의 클래스 이름), `secure`, `focused`, `checked`, `selected`, `rowLabel`은 적용되지 않으면 생략합니다.

`frame`은 화면 크기를 기준으로 한 0~1의 비율이며 앱이 그린 화면에서 측정합니다.

`interfaceTurn`은 기기의 세로 화면을 시계 방향으로 몇 도 돌려야 앱의 인터페이스가 똑바로 서는지 나타냅니다. 값은 `0`, `90`, `180`, `270` 중 하나입니다. 에이전트가 앱의 방향을 읽을 수 있을 때만 포함하며 현재는 iOS에서만 읽을 수 있습니다. 생략되면 회전 정보가 없습니다.

`aspect`는 `frame` 비율을 측정하는 영역의 픽셀 높이를 너비로 나눈 값입니다. 휴대폰을 세로로 들면 약 `2.2`, 가로로 돌리면 `0.46`입니다. 프레임의 높이와 너비를 비교하려면 높이에 이 값을 곱하세요. 이 필드가 생기기 전 에이전트는 값을 생략합니다.

텍스트 필드(`role: "input"`)에는 `secure`가 있습니다. 비밀번호처럼 입력값을 가리는 보안 입력 필드에서는 `true`이며 그 외에는 `false`입니다. 텍스트를 가린다고 보고하는 다른 요소에도 `secure: true`가 있습니다. 텍스트 필드에 `secure`가 없으면 에이전트가 구분하지 못한 것이므로 비밀번호 필드로 취급하세요. 현재 입력을 받는 필드에는 `focused: true`가 있습니다.

스위치나 체크박스에는 `checked`가 있습니다. 켜져 있으면 `true`, 꺼져 있으면 `false`입니다. `checked`가 없는 요소는 켜고 끄는 요소가 아니거나 에이전트가 상태를 읽지 못한 것입니다. 0.37 이하 에이전트는 꺼진 스위치에서도 `checked`를 생략합니다. 선택된 탭, 세그먼트, 행에는 `selected: true`가 있고 그 외에는 생략합니다.

Android에서 `label`이 빈 스위치나 체크박스에는 그 컨트롤이 속한 행의 제목인 `rowLabel`이 있을 수 있습니다. `turnOn`, `turnOff`, 그리고 `checked`를 쓴 `assertVisible`이 이 값으로 컨트롤을 찾고, 다른 단계는 쓰지 않습니다.

### `POST /api/v1/sessions/:sessionId/reach`

`ui-tree`에서 읽은 각 요소에 터치가 도달하는지 확인하고 탭할 지점을 받습니다. 플로우는 요소의 중심 대신 반환된 지점을 탭합니다. 요소의 중심은 탭 바나 떠 있는 버튼, 반투명 막이 가릴 수 있습니다.

**인증:** 쿠키 또는 PAT(`view`)

```
Body (JSON):
  targets  array  필수  (대상 1~64개, 본문 최대 64 KB) ui-tree가 반환한 그대로의 요소: [{ role, label, frame, identifier?, rawRole? }]
```

```json
{ "targets": [{ "role": "cell", "label": "Row 13", "frame": { "x": 0, "y": 0.86, "width": 1, "height": 0.06 } }] }
```

**응답 `200`**

```json
{ "results": [{ "state": "reachable", "point": [0.1, 0.9], "atCentre": false, "frame": { "x": 0, "y": 0.86, "width": 1, "height": 0.03 } }] }
```

대상마다 결과 하나를 순서대로 반환합니다.

| `state` | 의미 |
|---|---|
| `reachable` | `point`를 터치하면 요소에 도달합니다. `atCentre`는 `point`가 요소의 중심인지 나타냅니다. `frame`은 에이전트가 판단한 요소의 영역으로 화면 안쪽으로 잘라낸 값입니다. |
| `occluded` | 터치를 받는 무언가가 요소 전체를 가립니다. Android에서는 `by`에 터치를 가로채는 요소의 이름이 들어갑니다. iOS에서는 `by`를 생략합니다. |
| `offscreen` | 요소가 화면에 없습니다. |
| `missing` | 화면에 충분히 일치하는 요소가 없거나 두 요소가 똑같이 일치합니다. `candidates`는 화면에서 같은 `identifier`를 가진 요소의 수이며 `identifier`가 없으면 같은 `label`을 가진 요소의 수입니다. 트리를 다시 읽으세요. |
| `unknown` | 기기가 판단할 수 없습니다. `reason`에 이유가 있습니다. |

`point`와 `frame`은 0~1의 비율이며 iOS에서는 서로 다른 좌표계를 사용합니다.

- **Android:** 둘 다 `ui-tree` 프레임과 같은 좌표계인 Android가 그린 화면을 사용합니다.
- **iOS:** `point`는 터치를 보내는 좌표계인 기기의 세로 화면을 사용합니다. `frame`은 `ui-tree` 프레임과 같은 좌표계인 앱이 그린 인터페이스를 사용합니다. `interfaceTurn`이 `0`이 아니면 두 값의 좌표계가 다르므로 `point`를 그대로 보내고 `frame`과 비교하지 마세요.

제한 시간은 15초에 대상마다 0.3초를 더한 값입니다. 본문 형식이 잘못되었거나 `targets` 목록이 비어 있으면 `400`을, 본문이 64 KB를 초과하면 `413`을 반환합니다. 세션의 에이전트가 이 엔드포인트가 없는 이전 버전이면 에이전트가 오프라인이어도 `502` 대신 모든 대상이 `unknown`인 `200` 응답을 반환합니다. 에이전트가 요청과 다른 수의 요소에 응답하면 모든 대상이 `unknown`입니다.

## Flow Capture

대시보드는 테스트한 내용을 플로우로 저장할 때 이 엔드포인트를 사용합니다([Flow Capture](/ko/testing/flow-capture)). 대시보드용 엔드포인트이므로 릴리스에 따라 변경될 수 있습니다. 캡처한 단계에는 입력한 내용이 포함되므로 그 단계를 수행한 계정에만 응답합니다. 다른 사람에게는 `404`를 반환합니다.

### `POST /api/v1/sessions/:sessionId/capture/snapshot`

지금까지 캡처한 단계의 스냅샷을 만들어 반환합니다. 그동안 캡처는 계속됩니다. 다시 호출하면 새 스냅샷을 만들어 이전 스냅샷을 덮어씁니다.

**인증:** 쿠키

**응답 `200`**

```json
{ "id": "9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d", "takenAt": 1765013400000, "entries": [], "thinned": false, "thumbnails": [] }
```

`takenAt`은 Unix epoch 기준 밀리초입니다. `entries`에는 대시보드가 읽는 형식으로 단계가 담깁니다. `thumbnails`에는 썸네일이 있는 각 단계의 `requestId`가 나열됩니다. 팀원이 해결할 수 있는 이유로 단계에 썸네일이 없으면 `thumbnailRefusals`가 추가됩니다. [`PUT .../capture/thumbnails/:requestId`](#put-api-v1-sessions-sessionid-capture-thumbnails-requestid)에 정의한 대로 `requestId`를 `keyboard` 또는 `typed`에 대응시키는 객체입니다. 이 필드가 생기기 전 릴레이는 필드를 생략합니다.

릴레이는 스냅샷을 생성하기 전에 진행 중인 필드 읽기를 최대 1초 동안 기다립니다. 현재 계정에 캡처된 단계가 없는 세션에는 `404`를 반환합니다.

### `GET /api/v1/sessions/:sessionId/capture/snapshot`

마지막 스냅샷을 `POST`와 같은 형식으로 반환합니다.

**인증:** 쿠키

스냅샷이 없으면 `404`를 반환합니다.

### `DELETE /api/v1/sessions/:sessionId/capture/snapshot`

스냅샷을 버립니다.

**인증:** 쿠키

**응답 `200`**

```json
{ "ok": true }
```

스냅샷이 없으면 `404`를 반환합니다.

### `PUT /api/v1/sessions/:sessionId/capture/thumbnails/:requestId`

이미 캡처한 단계에 그 단계가 시작될 때의 화면 썸네일을 보관합니다. 대시보드는 단계가 끝난 뒤 썸네일을 한 번 보냅니다.

**인증:** 쿠키

본문은 최대 16 KB의 JPEG입니다.

**응답 `201`**

```json
{ "kept": true }
```

썸네일을 보관하지 않으면 `{ "kept": false, "reason": … }`와 함께 `200`을 반환합니다.

- `exists`: 그 단계에 이미 썸네일이 있습니다.
- `keyboard`: 에이전트가 터치 전후에 화면 키보드를 읽은 결과가 터치 지점이 키보드 밖이었다는 것을 보여 주지 않습니다. 읽은 결과가 전혀 없는 경우도 포함합니다. 썸네일에 입력 중인 내용이 보일 수 있습니다. 문자 키를 누른 뒤 10초 안에 다시 문자 키를 누른 경우에도 `keyboard`로 거부하며 이 경우는 스냅샷의 `thumbnailRefusals`에 나열하지 않습니다.
- `typed`: 타이핑 후 2초 안에 단계가 시작되었습니다. 타이핑에는 문자 키, 입력한 텍스트, 화면 키보드 터치가 포함됩니다. 단, 타이핑 중 읽은 필드 정보가 모두 비밀번호 필드가 아니라고 표시하면 제외합니다.
- `full`: 릴레이에 썸네일을 보관할 공간이 남지 않았습니다. 캡처 자체의 제한을 초과하면 가장 오래된 썸네일부터 버립니다.

그 밖의 오류는 다음과 같습니다. 이 세션에서 현재 계정에 캡처된 단계가 없으면 `404`를 반환합니다. `requestId`가 일치하는 캡처된 단계가 아직 없거나 기다리는 키보드 또는 필드 읽기가 아직 끝나지 않았으면 `409`를 반환하므로 잠시 후 다시 보내세요. 본문이 16 KB를 초과하면 `413`을, JPEG가 아니면 `415`를 반환합니다.

### `GET /api/v1/sessions/:sessionId/capture/snapshot/thumbnails/:requestId`

스냅샷에 있는 단계의 썸네일을 반환합니다.

**인증:** 쿠키

**응답 `200`**: `image/jpeg` 본문과 `Cache-Control: private, no-store` 헤더를 반환합니다.

스냅샷이 없거나 스냅샷에 단계가 없거나 단계에 썸네일이 없으면 `404`를 반환합니다. 스냅샷의 `thumbnails`에는 스냅샷을 생성할 때 썸네일이 있던 단계가 나열되며 `thumbnailRefusals`에는 단계에 썸네일이 없는 이유가 표시됩니다. 목록에 있는 썸네일도 캡처가 자체 썸네일 제한을 초과하면 나중에 버려질 수 있으며 그때는 `404`를 반환합니다.

### `PUT /api/v1/sessions/:sessionId/capture/pause`

캡처를 일시 중지합니다. 대시보드는 캡처한 단계를 기기에서 재생하는 동안 이 엔드포인트를 사용해 재생 내용이 입력으로 캡처되지 않게 합니다.

**인증:** 쿠키

**응답 `200`**

```json
{ "ok": true, "ttlMs": 30000 }
```

일시 중지는 `ttlMs` 밀리초(30초) 후 자동으로 해제되며 다시 호출하면 시간이 연장됩니다. 캡처된 단계가 없으면 `404`를 반환합니다. 재생 중 `404`를 받으면 캡처가 이미 종료된 것이므로 재생을 중지하세요.

### `DELETE /api/v1/sessions/:sessionId/capture/pause`

캡처를 즉시 재개합니다.

**인증:** 쿠키

**응답 `200`**

```json
{ "ok": true }
```

이 세션에서 현재 계정이 일시 중지한 캡처가 없으면 `404`를 반환합니다.

## 릴레이 {#릴레이-relay}

### `GET /api/v1/relay/host`

대시보드가 팀원용 주소를 만들 때 사용하는 릴레이 주소 정보를 반환합니다.

**인증:** 쿠키

**응답 `200`**

```json
{
  "lanHost": null,
  "port": 4000,
  "publicBaseUrl": null,
  "agentRelayUrl": null,
  "publicUrlWarning": "container-without-public-url",
  "agentUrlWarning": "container-without-relay-url"
}
```

`lanHost`, `publicBaseUrl`, `agentRelayUrl`은 값을 확인할 수 없으면 `null`입니다. 설정된 주소가 `localhost`, `127.0.0.1`, `::1`, `0.0.0.0`처럼 팀원이 열 수 없는 주소여도 `publicBaseUrl`과 `agentRelayUrl`은 `null`입니다. 릴레이가 컨테이너에서 실행되면 `lanHost`는 항상 `null`입니다.

`publicUrlWarning`은 릴레이가 컨테이너에서 실행되고 팀원용 링크에 사용할 공개 URL이 없거나 팀원이 열 수 없는 URL이 있을 때만 포함합니다. `agentUrlWarning`은 릴레이가 컨테이너에서 실행되고 에이전트용 `TAPFLOW_RELAY_URL`(`relay.url`)이 없거나 루프백 주소로 설정되어 있을 때만 포함합니다.

## 로그 {#로그-logs}

### `GET /api/v1/logs`

릴레이의 메모리 로그에서 최신 줄을 반환합니다. 기본값은 100줄이며 보관 중인 최대 500줄까지 반환합니다.

**인증:** 릴레이 호스트에서만

```
Query:
  lines  integer  선택 (1~500, 기본값: 100). 숫자가 아니면 100으로 처리하고, 범위를 벗어나면 가장 가까운 경계값으로 조정합니다
```

**응답 `200`**

```json
[
  "[2026-12-06T09:30:00.000Z] ..."
]
```

각 줄은 ISO 8601 형식의 시간으로 시작합니다.

**응답 `403`**

```json
{ "error": "Logs are only available on the relay host. Run `tapflow logs` there." }
```

다른 컴퓨터나 터널 또는 신뢰할 수 있는 프록시 뒤의 원격 클라이언트에서는 로그인 여부와 관계없이 `403`을 반환합니다. 다른 곳에서 로그를 읽으려면 릴레이 호스트 자체의 출력(터미널, `journalctl`, `docker compose logs`)을 확인하세요.

## 관련 문서 {#related}

- [CI에서 빌드 올리기](/ko/operate/ci-distribution): API 유형 토큰으로 CI에서 빌드를 올리는 방법을 안내합니다.
- [팀·역할·토큰](/ko/operate/team-and-roles): 역할과 대시보드에서 역할별로 할 수 있는 일, 토큰 생성 방법을 안내합니다.
- [CLI 레퍼런스](/ko/reference/cli): 모든 `tapflow` 명령과 옵션을 안내합니다.
