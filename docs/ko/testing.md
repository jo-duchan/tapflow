---
title: 수동 QA
description: "팀이 운영하는 iOS 시뮬레이터나 Android 에뮬레이터에서 브라우저로 앱 빌드를 테스트합니다. App Center에서 빌드를 고르고 QA 세션에서 사용한 뒤 발견한 내용을 공유하고 조작한 단계를 플로우로 저장합니다."
---

<a id="대시보드-개요"></a>

# 수동 QA {#test-apps}

<a id="앱-테스트"></a>

수동 QA를 사용하면 개발자뿐 아니라 팀원 누구나 브라우저에서 앱 빌드를 테스트할 수 있습니다. 앱은 팀이 tapflow용으로 설정한 Mac의 iOS 시뮬레이터나 Android 에뮬레이터에서 실행되며 마우스와 키보드로 조작합니다. 개발 도구를 설치하거나 테스트 기기를 따로 준비할 필요가 없습니다.

## 로그인 {#sign-in}

<a id="testing-flow"></a>

대시보드를 사용하려면 계정이 필요합니다. 팀의 Admin이 보내는 초대 링크에서 계정을 설정합니다. [팀원 시작 가이드](/ko/get-started/teammates)에서는 계정 설정 방법과 팀이 Tailscale로 대시보드에 접속할 때 추가로 필요한 단계를 안내합니다.

## 빌드 선택 {#pick-a-build}

로그인하면 가장 먼저 [App Center](/ko/testing/app-center)가 열립니다. App Center에는 팀의 빌드가 앱과 버전별로 나열되어 있습니다. 테스트할 빌드를 찾아 **Start QA**로 세션을 시작합니다. 빌드는 CI에서 올 수 있으며([CI에서 빌드 올리기](/ko/operate/ci-distribution)) 역할이 QA, Developer 또는 Admin인 팀원은 App Center에서 빌드를 업로드할 수도 있습니다.

## 기기에서 테스트 {#test-on-a-device}

**Start QA**를 누르면 [QA 세션](/ko/testing/qa-session)이 열립니다. Mac과 기기를 차례로 선택하면 tapflow가 앱 데이터를 지우고 기기에 빌드를 새로 설치합니다. 설치가 끝나면 앱을 실행하고 마우스와 키보드로 조작합니다([기기 조작](/ko/testing/device-controls)). 기기 화면 옆 툴바에서는 URL로 앱 화면을 열고([딥 링크](/ko/testing/deep-links)) 기기를 오프라인으로 전환할 수 있습니다([네트워크 제어](/ko/testing/network-control)). 기기 소리는 브라우저에서 들을 수 있습니다([오디오](/ko/testing/audio)).

기기는 한 번에 한 사람만 사용할 수 있습니다. 세션을 나가면 기기가 종료되어 다른 팀원이 사용할 수 있습니다.

## 발견한 내용 공유 {#share}

문제를 발견하면 빌드에 [댓글](/ko/testing/comments)을 남길 수 있습니다. 댓글은 빌드를 여는 사람 누구나 볼 수 있고 스크린샷 같은 이미지를 첨부할 수도 있습니다. [화면을 녹화](/ko/testing/screenshots-and-recordings)할 수도 있습니다. 녹화 파일은 빌드에 72시간 동안 보관되며 팀원 누구나 다운로드할 수 있습니다.

테스트를 마치면 [리뷰 상태](/ko/testing/app-center#review-status)를 설정해 빌드가 어디까지 확인됐는지 팀에 알릴 수 있습니다. 리뷰 상태는 역할이 QA, Developer 또는 Admin인 팀원이 바꿀 수 있고 Viewer는 바꿀 수 없습니다.

## 단계를 플로우로 저장 {#save-as-flow}

[Flow Capture](/ko/testing/flow-capture)로 세션에서 진행한 테스트를 플로우로 저장할 수 있습니다. 플로우는 tapflow의 YAML 형식으로 작성한 UI 테스트입니다. tapflow는 플로우를 내보내기 전에 Match와 Verify 두 단계로 검증합니다([재생 시 확인하는 항목](/ko/testing/flow-capture#what-the-replay-checks)). Verify에 실패한 플로우도 내보낼 수 있습니다. CI에서는 AI 모델 없이 빌드마다 플로우를 재생할 수 있습니다. 자세한 내용은 [자동화 QA](/ko/automation)를 참고하세요.

## 관련 문서 {#related}

<a id="pages"></a>

- [App Center](/ko/testing/app-center): 빌드를 찾고 업로드하고 편집하는 방법과 앱 병합 및 분리, 리뷰 상태, 예약 삭제를 안내합니다.
- [QA 세션](/ko/testing/qa-session): Mac과 기기를 선택하고 세션을 나갔다가 돌아오는 방법과 세션의 모든 기능을 안내합니다.
- [Flow Capture](/ko/testing/flow-capture): 세션에서 진행한 테스트를 플로우로 저장하는 방법과 재생 시 확인하는 항목을 안내합니다.
- [팀원 시작 가이드](/ko/get-started/teammates): 초대를 수락하는 방법과 각 역할이 할 수 있는 일을 안내합니다.
- [자동화 QA](/ko/automation): CI에서 플로우를 재생하고 결과를 읽는 방법을 안내합니다.
- [AI 에이전트 QA](/ko/ai-agents): AI 에이전트가 MCP로 기기를 조작해 앱을 테스트하는 방법을 안내합니다.

<!-- Old ids of sections that moved to other pages. Not shown; a visit to one is sent on to its
     data-moved-to (theme/MovedAnchors.vue), and docsMoves checks every target exists. -->
<div class="moved-anchors" hidden>
<a id="moved-sections"></a>
<a id="app-center" data-moved-to="/ko/testing/app-center#app-center"></a>
<a id="qa-세션" data-moved-to="/ko/testing/qa-session#qa-세션"></a>
<a id="mac-resources" data-moved-to="/ko/operate/scaling#mac-resources"></a>
<a id="settings" data-moved-to="/ko/operate/team-and-roles"></a>
<a id="team" data-moved-to="/ko/operate/team-and-roles#team"></a>
<a id="tokens" data-moved-to="/ko/operate/team-and-roles#tokens"></a>
<a id="default" data-moved-to="/ko/get-started/teammates#default"></a>
</div>
