---
title: AI에게 tapflow 물어보기
description: "문서를 찾아보는 대신 평소 쓰는 AI 도구에 tapflow에 대해 물어보세요. 설치 없이 바로 쓰는 프롬프트와, tapflow를 설치한 곳에서 코딩 에이전트를 열어 설정과 실행 상태까지 물어보는 방법을 안내합니다."
---

# AI에게 tapflow 물어보기

문서를 찾아보는 대신 평소 쓰는 AI 도구에 tapflow에 대해 물어볼 수 있습니다. 일반적인 질문은 프롬프트만 있으면 되고 아무것도 설치하지 않습니다. 지금 쓰는 tapflow의 설정이나 실행 상태를 물어보려면 tapflow를 설치한 곳에서 코딩 에이전트를 여세요. 코딩 에이전트가 직접 확인하고 답할 수 있습니다.

이 페이지는 tapflow 자체를 묻는 방법을 다룹니다. AI 에이전트에게 앱 테스트를 맡기려면 [AI 에이전트 QA](/ko/ai-agents)를 참고하세요.

## 설치 없이 질문하기 {#ask-without-installing}

웹 페이지를 열 수 있는 AI 도구에 다음 내용을 붙여 넣고 마지막 줄에 질문을 적으세요.

```text
https://www.tapflow.dev/llms.txt 에서 맞는 페이지를 찾아 읽어 줘.
그 내용을 바탕으로 답하고, 문서에 없는 내용이면 없다고 말해 줘.

질문: 우리 팀은 Mac이 한 대뿐이야. 릴레이용 컴퓨터가 따로 필요해?
```

`llms.txt`는 tapflow 문서의 모든 페이지를 짧은 설명과 함께 정리한 목록입니다.

AI 도구가 웹 페이지를 열 수 없다면 질문과 관련된 페이지를 직접 찾으세요. 주소에 `#`이 있으면 `#`부터 끝까지 지우고, 주소 끝에 `.md`를 붙여 브라우저에서 엽니다. 예를 들면 `https://www.tapflow.dev/ko/operate/configure.md`입니다. 내용을 복사해 질문과 함께 AI 도구에 붙여 넣으세요.

## 설치한 곳에서 질문하기 {#ask-from-your-install}

tapflow 설치 디렉터리에서 코딩 에이전트를 열면 문서뿐 아니라 지금 설정과 실행 상태까지 보고 답할 수 있습니다. `tapflow init`은 이 디렉터리에 `AGENTS.md`를 만듭니다. 학습한 지식에 의존하지 말고 tapflow 문서를 바탕으로 답하라고 코딩 에이전트에게 지시하는 파일입니다. 릴레이가 다른 컴퓨터에서 실행되고 그 릴레이의 상태나 로그를 물어보려면 그 컴퓨터에서 아래 단계를 진행하세요.

::: warning 코딩 에이전트는 읽은 내용을 AI 모델로 보냅니다
tapflow 설정과 실행한 명령의 출력도 전송되므로 `tapflow.config.json`에는 시크릿을 넣지 마세요. 예를 들어 이메일(SMTP) 비밀번호는 [데이터 디렉터리의 `.env`](/ko/operate/configure#the-data-directory-s-env-—-holding-secrets)에 넣습니다.

`AGENTS.md`는 시크릿이 들어 있는 파일을 읽지 말라고 지시하지만, 코딩 에이전트가 그 파일을 읽는 것을 tapflow가 차단하지는 않습니다.
:::

1. 설치 디렉터리(기본값 `~/.tapflow`)에 `AGENTS.md`가 없다면 터미널에서 `tapflow init`을 실행하세요. 이미 설정이 있으면 그대로 두고, 없으면 [설정에 필요한 질문](/ko/operate/configure#run-tapflow-init)을 합니다.

   다른 곳에 설치했다면 그 디렉터리에서 실행하거나, tapflow를 시작할 때 쓰는 `TAPFLOW_HOME`을 똑같이 지정해 실행하세요. 어느 설치 디렉터리를 사용했는지는 출력의 `Install dir` 줄에 나옵니다.
2. 설치 디렉터리에서 코딩 에이전트를 여세요. 기본 디렉터리에서 Claude Code를 쓴다면 다음과 같이 실행합니다.

   ```sh
   cd ~/.tapflow
   claude
   ```
3. 궁금한 것을 물어보세요. 코딩 에이전트는 설정을 읽고 `tapflow doctor`, `tapflow status`, `tapflow logs`를 실행해 답할 수 있습니다.

   - "팀원이 대시보드를 못 열어. 뭘 확인해야 해?"
   - "이 Mac에서 Android 에뮬레이터를 실행하려면 빠진 게 있어?"
   - "지금 설정에서 HTTPS를 켜려면 어떻게 해?"

릴레이가 Docker에서 실행 중이면 `tapflow status`와 `tapflow logs`로 조회할 수 없습니다. Compose 파일이 있는 디렉터리에서 코딩 에이전트를 열고 `docker compose logs relay`로 로그를 확인해 달라고 하세요. 이 디렉터리에는 tapflow가 만든 `AGENTS.md`가 없으므로 [위의 프롬프트](#ask-without-installing)로 질문을 시작하세요.

## 답변대로 하기 전에 {#check-the-answer}

- **사용 중인 버전이 문서보다 오래되었을 수 있습니다.** 문서는 최신 릴리스를 기준으로 합니다. 답변이 실제 화면이나 동작과 다르다면 `tapflow --version`의 버전을 [변경 이력](https://github.com/jo-duchan/tapflow/blob/main/CHANGELOG.md)과 비교하세요. 변경 이력에서 `[Unreleased]` 아래의 내용은 아직 출시되지 않은 것입니다. 새 버전의 동작이 필요하면 [tapflow를 업그레이드](/ko/operate/relay-operations#upgrade)하세요.
- **답변이 틀릴 수도 있습니다.** 어느 페이지를 보고 답했는지 물어보고, 팀이 쓰는 릴레이를 바꾸기 전에 그 페이지를 확인하세요.

## 관련 문서 {#related}

- [빠른 시작](/ko/get-started/quick-start): tapflow를 설치하고 빌드 화면을 처음 탭하기까지의 과정을 안내합니다.
- [tapflow 설정](/ko/operate/configure#asking-a-coding-agent-about-tapflow): `init`이 코딩 에이전트용으로 작성하는 내용과 직접 편집한 파일을 다루는 방식을 안내합니다.
- [문제 해결](/ko/troubleshooting): 겪고 있는 증상으로 문제를 찾을 수 있습니다.
