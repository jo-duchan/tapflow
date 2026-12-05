---
title: 댓글
description: "QA 세션에서 빌드에 메모와 이미지를 남깁니다. 댓글은 날짜별로 하나의 목록에 모이며 각각 복사해 전달할 수 있는 링크가 있습니다."
---

# 댓글

댓글은 빌드에 남기는 메모입니다. 테스트하면서 발견한 내용을 적고 필요하면 스크린샷을 첨부할 수 있습니다. 같은 빌드를 여는 팀원은 역할에 관계없이 모두 댓글을 읽고 쓸 수 있습니다.

## 사용 방법 {#how-to-use}

1. [QA 세션](/ko/testing/qa-session) 화면 오른쪽 패널에서 **Comments** 탭을 엽니다. 기본으로 열리는 탭입니다.
2. <strong>Leave a comment…</strong> 입력란에 내용을 적습니다.
3. 이미지를 추가하려면 **Attach image**를 누르고 파일을 선택합니다. 댓글에는 이미지 하나를 첨부할 수 있으며 다른 이미지를 선택하면 기존 이미지가 교체됩니다.
4. **Post comment**를 누릅니다.

댓글은 답글 없이 하나의 목록에 오래된 순서로 표시되며 **Today**, **Yesterday**와 그 이전 날짜별로 묶입니다. 각 댓글에는 작성자와 시간이 표시되며 첨부 이미지를 클릭하면 새 탭에서 열립니다.

### 댓글 링크 공유 {#comment-links}

댓글에 마우스를 올리고 링크 버튼(**Copy link to comment**)을 누르면 그 댓글로 바로 가는 링크가 복사되고 **Link copied**가 표시됩니다. 링크는 `#comment-<number>`로 끝납니다. 이 링크를 열면 해당 댓글까지 스크롤되고 댓글이 잠시 강조됩니다.

## 플랫폼 지원 {#platform-support}

댓글은 기기가 아닌 빌드에 속하므로 iOS와 Android 빌드에서 동일하게 동작합니다.

## 제한 사항 {#limits}

- 첨부 이미지는 PNG, JPG 또는 WebP 형식이어야 하며 최대 5MB까지 허용됩니다. 다른 형식의 파일을 선택하면 **Only png, jpg, webp allowed**가 표시되고 더 큰 파일을 선택하면 **Max 5MB**가 표시됩니다.
- 대시보드에서는 댓글을 수정하거나 삭제할 수 없습니다. 댓글 작성자나 Admin은 [REST API](/ko/reference/api#delete-api-v1-comments-id)로 댓글을 삭제할 수 있습니다.
- 댓글 링크 복사는 대시보드를 HTTPS나 `localhost` 같은 루프백 주소로 열었을 때만 동작합니다. 그 밖의 주소를 HTTP로 열면 브라우저가 클립보드 쓰기를 막아 **Could not copy link**가 표시됩니다.

## 설정(운영자) {#setup-operator}

CI에서 빌드를 업로드할 때 브랜치나 커밋을 댓글로 남길 수 있습니다. CI에서 빌드 올리기 페이지의 [커밋 세부 정보를 댓글로 추가](/ko/operate/ci-distribution#_3-post-build-metadata-optional)를 참고하세요. REST API로 게시하는 댓글(CI 포함)의 첨부 파일 크기 제한은 릴레이의 `TAPFLOW_MAX_COMMENT_BYTES`로 정합니다. 이 값과 관계없이 대시보드에서는 5MB를 넘는 파일을 거부합니다.

## 문제 해결 {#troubleshooting}

- <strong>Could not post the comment:</strong> 뒤에 사유가 붙어 나오면 릴레이가 댓글을 거부한 것이며 사유에 그 이유가 나옵니다. <strong>Could not post the comment. Try again.</strong>이 나오면 게시가 전달되지 않았거나 릴레이가 저장하지 못한 것이니 다시 게시하세요. 어느 경우든 작성한 내용은 입력란에 남아 있습니다.
- <strong>Couldn't load comments.</strong>가 표시되면 목록을 가져오지 못한 것입니다. 페이지를 새로고침하세요.
- **Could not copy link**가 나타나고 대시보드를 `localhost` 같은 루프백 주소가 아닌 `http://` 주소로 열었다면 운영자에게 HTTPS 설정을 요청하세요.

## 관련 문서 {#related}

- [스크린샷과 녹화](/ko/testing/screenshots-and-recordings): 댓글에 첨부할 화면을 캡처하는 방법을 안내합니다.
- [App Center](/ko/testing/app-center#review-status): 빌드를 확인한 뒤 리뷰 상태를 변경하는 방법을 안내합니다.
- [CI에서 빌드 올리기](/ko/operate/ci-distribution#_3-빌드-메타데이터-첨부-선택): CI에서 브랜치나 커밋 정보를 빌드 댓글로 남기는 방법을 안내합니다.
