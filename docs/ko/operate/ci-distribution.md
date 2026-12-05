---
title: CI에서 빌드 올리기
description: "CI에서 빌드마다 App Center에 업로드하면 팀원이 브라우저에서 테스트할 수 있습니다. 필요한 러너와 API 유형 토큰, 업로드 요청과 필드, 커밋 댓글, GitHub Actions 예제, 리뷰 상태를 설정하는 역할을 안내합니다."
---

# CI에서 빌드 올리기 {#build-distribution}

<a id="빌드-배포"></a>

CI 작업에서 새 빌드마다 릴레이에 업로드하면 [App Center](/ko/testing/app-center)에 표시됩니다. 팀원은 별도 설치 없이 브라우저에서 빌드를 테스트하고 리뷰 상태를 설정합니다. 저장한 플로우도 빌드마다 재생하려면 [CI에서 플로우 실행](/ko/automation/ci)을, AI 에이전트에게 테스트를 맡기려면 [CI에서 탐색적 실행](/ko/ai-agents/exploratory-runs)을 참고하세요.

## 필요한 것 {#prerequisites}

<a id="사전-조건"></a>

<a id="동작-방식"></a>
<a id="어떤-빌드-도구든"></a>

| 항목 | 설명 |
|---|---|
| 릴레이에 접속할 수 있는 러너 | [아래](#how-ci-reaches-the-relay)를 참고하세요. `curl`과 빌드 ID를 읽을 `jq`가 필요합니다. |
| API 유형 토큰 | Admin, Developer, QA가 **Settings → Tokens**에서 만듭니다([1단계](#_1-generate-a-token)). 소유자가 Viewer인 토큰으로는 업로드할 수 없습니다. |
| iOS 빌드 | 시뮬레이터 빌드를 `.app.zip`(`xcodebuild -sdk iphonesimulator`로 만든 `.app` 폴더를 압축한 파일)으로 준비하거나 클라우드 시뮬레이터 빌드를 `.tar.gz` 또는 `.tgz`로 준비합니다. `.ipa`는 실제 기기용 빌드이므로 거부됩니다. |
| Android 빌드 | `.apk`를 준비합니다. |
| 파일 크기 | 운영자가 `TAPFLOW_MAX_BUILD_BYTES`를 변경하지 않았다면 최대 500MB입니다. |

위 파일 중 하나를 만들 수 있으면 Xcode, Gradle부터 React Native, Flutter, 클라우드 빌드 서비스까지 어떤 빌드 도구든 사용할 수 있습니다.

### CI에서 릴레이에 접속하는 방법 {#how-ci-reaches-the-relay}

릴레이는 기기를 실행하는 Mac과 같은 LAN에 두므로([배포 방식 선택](/ko/operate/deployment)) CI에서 릴레이에 접속하는 방법은 러너의 위치에 따라 다릅니다.

| 릴레이 설정 | CI 업로드 방법 |
|---|---|
| **LAN 전용**(기본값) | GitHub 호스팅 러너 같은 클라우드 러너는 접속할 수 없습니다. 같은 네트워크의 자체 호스팅 러너에서 릴레이의 LAN 주소(`ws://192.168.x.x:4000`)를 사용합니다. |
| **VPS + rathole** | 어떤 러너에서든 공개 URL(`wss://your-vps.com`)로 업로드할 수 있습니다([외부 접속](/ko/operate/external-access)). |
| **Tailscale** | 러너가 tailnet에 참여해야 합니다. |

tapflow는 fly.io나 Railway 같은 클라우드 호스트에서 릴레이 자체를 실행하는 방식을 지원하지 않습니다. 공개 주소가 필요하면 릴레이를 LAN에 두고 터널로 외부에 공개합니다.

## 1. 토큰 만들기 {#_1-generate-a-token}

<a id="_1-토큰-생성"></a>

대시보드에서 **Settings → Tokens → New token**으로 이동해 다음을 입력합니다.

- **Name**: `GitHub Actions`처럼 알아볼 수 있는 이름을 입력합니다.
- **Expiration**: 기본값은 30일입니다. **No expiration**을 고르면 CI에는 90일 이하를 권장한다는 안내가 대화상자에 표시됩니다.
- **Type**: 스코프가 `view, builds:write`인 **API**를 고릅니다.

토큰은 한 번만 표시됩니다. 토큰은 CI 시크릿 `TAPFLOW_TOKEN`으로, 릴레이의 `ws://` 또는 `wss://` 주소는 `TAPFLOW_RELAY_URL`로 저장합니다. [CI에서 플로우 실행](/ko/automation/ci)에서도 같은 이름을 사용하므로 저장소 하나에서 두 작업을 모두 할 수 있습니다. 토큰과 만료 기간은 [팀·역할·토큰](/ko/operate/team-and-roles#tokens)을 참고하세요.

## 2. 빌드 업로드 {#_2-upload-the-build}

<a id="_2-빌드-업로드"></a>

2단계와 3단계는 하나의 Bash 스크립트입니다. 같은 CI 단계에서 실행하거나 `BUILD_ID`, `RELAY_HTTP`와 아래 변수를 다음 CI 단계에 전달합니다. CI 변수에서 브랜치, 커밋, 커밋 메시지를 가져와 `GIT_BRANCH`, `GIT_SHA`, `GIT_COMMIT_MSG`에 설정합니다.

빌드가 끝나면 릴레이의 HTTP 주소에서 `POST /api/v1/builds`로 파일을 보냅니다. HTTP 주소는 릴레이 주소의 `ws`를 `http`로 바꾼 주소입니다.

```bash
set -eo pipefail
RELAY_HTTP="${TAPFLOW_RELAY_URL/#ws/http}"
BUILD_ID=$(curl -sSf -X POST "$RELAY_HTTP/api/v1/builds" \
  -H "Authorization: Bearer $TAPFLOW_TOKEN" \
  -F "file=@MyApp.app.zip" \
  --form-string "status=In Progress" \
  --form-string "label=$GIT_BRANCH" | jq -er '.id')
```

Android는 `file`에 `MyApp.apk`를 보냅니다. 응답에는 새 빌드가 JSON으로 담기며 `jq`가 `id`에서 숫자 ID를 가져옵니다. `set -eo pipefail`을 사용하므로 업로드가 실패하면 `BUILD_ID`가 빈 채로 남는 대신 스크립트가 중단됩니다.

| 필드 | 설명 |
|---|---|
| `file` | 빌드 파일입니다(필수). |
| `status` | 빌드에 처음 설정할 [리뷰 상태](/ko/testing/app-center#review-status)입니다. 정확히 `Backlog`, `In Progress`, `Done`, `Rejected` 중 하나를 입력합니다. 생략하거나 다른 값을 입력하면 빌드에 상태가 설정되지 않습니다. `In Progress`는 "리뷰 준비 완료"를 뜻합니다. |
| `label` | 빌드 행에 표시되고 App Center 검색에 사용되는 메모입니다. 브랜치 이름이나 티켓 번호 등을 입력할 수 있습니다. 100자가 넘는 라벨은 100자로 잘립니다. |
| `version_name`, `build_number` | App Center에서 파일에서 읽은 값 대신 표시하고 빌드를 묶는 데 사용할 버전과 빌드 번호입니다. 한 버전의 QA 빌드처럼 여러 빌드에서 파일의 값이 같을 때 사용합니다. 파일 자체는 변경되지 않습니다. 어느 한 값이라도 100자를 넘으면 업로드가 거부됩니다. |

텍스트 필드는 `-F` 대신 `--form-string`으로 전달합니다. `-F`는 `@`나 `<`로 시작하는 값을 파일로 읽는데 브랜치 이름이나 커밋 메시지가 이 문자로 시작할 수 있습니다. `app_id`를 포함한 전체 필드 목록은 [REST API 레퍼런스](/ko/reference/api#빌드-builds)를 참고하세요. 업로드 오류는 [빌드와 업로드](/ko/troubleshooting/builds)를 참고하세요.

## 3. 커밋 세부 정보를 댓글로 추가 (선택) {#_3-post-build-metadata-optional}

<a id="_3-빌드-메타데이터-첨부-선택"></a>

리뷰어에게 변경 내용을 알리려면 2단계의 `BUILD_ID`를 사용해 브랜치, 커밋, 메시지를 빌드에 댓글로 남깁니다.

```bash
curl -sSf -X POST "$RELAY_HTTP/api/v1/comments" \
  -H "Authorization: Bearer $TAPFLOW_TOKEN" \
  --form-string "build_id=$BUILD_ID" \
  --form-string "body=Branch: $GIT_BRANCH
Commit: $GIT_SHA
$GIT_COMMIT_MSG"
```

같은 API 유형 토큰으로 댓글을 추가합니다.

## GitHub Actions 예제 {#github-actions-example}

<a id="github-actions-예시"></a>

이 워크플로는 릴레이의 LAN 주소에 접속할 수 있는 자체 호스팅 macOS 러너에서 iOS 앱을 빌드하고 업로드한 뒤 커밋 세부 정보를 추가합니다. 풀 리퀘스트에서는 커밋 메시지 대신 풀 리퀘스트 제목이 댓글에 들어갑니다. 릴레이에 공개 URL이 있다면([VPS + rathole](#how-ci-reaches-the-relay)) `runs-on`에 `macos-latest` 같은 GitHub 호스팅 러너를 쓸 수 있습니다.

::: warning 자체 호스팅 러너와 풀 리퀘스트
자체 호스팅 러너는 네트워크 안의 Mac에서 워크플로가 체크아웃한 코드를 그대로 실행합니다. 아래 `if:`는 포크에서 온 풀 리퀘스트를 건너뛰므로 자체 저장소의 브랜치만 그 Mac에서 빌드합니다. 이 조건을 유지하고 외부 풀 리퀘스트를 받는 공개 저장소에는 자체 호스팅 러너를 연결하지 마세요.
:::

```yaml
name: Upload to tapflow

on:
  push:
    branches: [main, 'release/**']
  pull_request:

jobs:
  upload:
    if: github.event_name == 'push' || github.event.pull_request.head.repo.full_name == github.repository
    runs-on: [self-hosted, macos]

    steps:
      - uses: actions/checkout@v4

      - name: Build app
        run: |
          xcodebuild -scheme MyApp -sdk iphonesimulator \
            -configuration Debug \
            CONFIGURATION_BUILD_DIR=build/Debug
          cd build/Debug && zip -r MyApp.app.zip MyApp.app

      - name: Upload to tapflow
        shell: bash
        env:
          TAPFLOW_TOKEN: ${{ secrets.TAPFLOW_TOKEN }}
          TAPFLOW_RELAY_URL: ${{ secrets.TAPFLOW_RELAY_URL }}
          BRANCH: ${{ github.head_ref || github.ref_name }}
          COMMIT: ${{ github.sha }}
          COMMIT_MSG: ${{ github.event.head_commit.message || github.event.pull_request.title }}
        run: |
          set -eo pipefail
          RELAY_HTTP="${TAPFLOW_RELAY_URL/#ws/http}"
          BUILD_ID=$(curl -sSf -X POST "$RELAY_HTTP/api/v1/builds" \
            -H "Authorization: Bearer $TAPFLOW_TOKEN" \
            -F "file=@build/Debug/MyApp.app.zip" \
            --form-string "status=In Progress" \
            --form-string "label=$BRANCH" | jq -er '.id')

          COMMENT="Branch: $BRANCH"$'\n'"Commit: $COMMIT"$'\n'"$COMMIT_MSG"

          curl -sSf -X POST "$RELAY_HTTP/api/v1/comments" \
            -H "Authorization: Bearer $TAPFLOW_TOKEN" \
            --form-string "build_id=$BUILD_ID" \
            --form-string "body=$COMMENT"
```

업로드에 실패하면 그 CI 단계가 실패하고 댓글은 추가되지 않습니다.

## 업로드 후 {#build-status-reference}

<a id="빌드-상태-참고"></a>

팀원은 App Center에서 빌드를 테스트하고 빌드 행에서 리뷰 상태를 설정합니다([리뷰 상태](/ko/testing/app-center#review-status)). 업로드 후에는 토큰으로 상태를 변경할 수 없으며 QA, Developer, Admin 역할로 로그인한 팀원만 변경할 수 있습니다. 대시보드에서 빌드를 **Done** 또는 **Rejected**로 바꾸면 릴레이에 등록된 [웹훅](/ko/operate/webhooks)이 전송되므로 CI나 채팅 도구에서 결과에 따라 작업할 수 있습니다. 업로드할 때 함께 보낸 상태로는 웹훅이 전송되지 않습니다.

## 관련 문서 {#related}

- [App Center](/ko/testing/app-center): 빌드를 찾아 테스트하고 리뷰 상태를 설정하는 방법을 안내합니다.
- [리뷰 웹훅](/ko/operate/webhooks): 빌드가 **Done** 또는 **Rejected**로 표시되면 다른 시스템에 알리는 방법을 안내합니다.
- [REST API](/ko/reference/api#빌드-builds): 빌드 API의 모든 필드를 안내합니다.
