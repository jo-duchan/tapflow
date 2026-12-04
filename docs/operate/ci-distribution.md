---
title: Build Distribution
description: "Upload every build from CI to App Center so teammates can test it in the browser: the runner and API-type token it needs, the upload request and its fields, a commit comment, a GitHub Actions example, and who sets the review status."
---

# Build Distribution {#build-distribution}

A CI job can upload each new build to the relay, where it appears in [App Center](/testing/app-center). Teammates test it in a browser, with nothing to install, and set its review status. To replay your saved flows on every build as well, see [Run flows in CI](/automation/ci), and to have an AI agent test it, [Exploratory runs](/ai-agents/exploratory-runs).

## What you need {#prerequisites}

<a id="how-it-works"></a>
<a id="any-build-tool"></a>

| What | Details |
|---|---|
| A runner that reaches the relay | See [below](#how-ci-reaches-the-relay). It needs `curl`, and `jq` to read the build's ID. |
| An API-type token | Created in **Settings → Tokens** by an Admin, Developer or QA ([step 1](#_1-generate-a-token)). A token whose owner is a Viewer cannot upload. |
| An iOS build | A simulator build, as `.app.zip` (the `.app` folder from `xcodebuild -sdk iphonesimulator`, zipped) or a cloud simulator build's `.tar.gz` or `.tgz`. An `.ipa` is refused, because it is built for real devices. |
| An Android build | An `.apk`. |
| File size | Up to 500 MB, unless the operator changed `TAPFLOW_MAX_BUILD_BYTES`. |

Any build tool works, from Xcode and Gradle to React Native, Flutter or a cloud build service, as long as it produces one of these files.

### How CI reaches the relay {#how-ci-reaches-the-relay}

The relay stays on the same LAN as the Macs that run the devices ([Deployment options](/operate/deployment)), so how CI reaches it depends on where the runner is:

| Relay setup | How CI uploads |
|---|---|
| **LAN only** (default) | A cloud runner, such as a GitHub-hosted one, cannot reach it. Use a self-hosted runner on the same network, with the relay's LAN address (`ws://192.168.x.x:4000`). |
| **VPS + rathole** | Any runner can upload to the public URL (`wss://your-vps.com`) ([External access](/operate/external-access)). |
| **Tailscale** | The runner has to join the tailnet. |

tapflow does not support running the relay itself on a cloud host such as fly.io or Railway. For a public address, keep the relay on the LAN and open it through a tunnel.

## 1. Create a token {#_1-generate-a-token}

In the dashboard, go to **Settings → Tokens → New token**:

- **Name**: a name you will recognise, such as `GitHub Actions`.
- **Expiration**: 30 days by default. If you pick **No expiration**, the dialog recommends 90 days or less for CI.
- **Type**: **API**, which carries the scope `view, builds:write`.

The token is shown once. Store it as a CI secret, `TAPFLOW_TOKEN`, and the relay's `ws://` or `wss://` address as `TAPFLOW_RELAY_URL`. These are the names [Run flows in CI](/automation/ci) uses too, so one repository can do both. Tokens and expiration are covered in [Team, roles & tokens](/operate/team-and-roles#tokens).

## 2. Upload the build {#_2-upload-the-build}

Steps 2 and 3 are one Bash script: run them in the same CI step, or pass `BUILD_ID`, `RELAY_HTTP` and the variables below on to the next. Set `GIT_BRANCH`, `GIT_SHA` and `GIT_COMMIT_MSG` from your CI's variables for the branch, commit and commit message.

After the build, send the file to `POST /api/v1/builds` on the relay's HTTP address, which is the same address with `http` in place of `ws`:

```bash
set -eo pipefail
RELAY_HTTP="${TAPFLOW_RELAY_URL/#ws/http}"
BUILD_ID=$(curl -sSf -X POST "$RELAY_HTTP/api/v1/builds" \
  -H "Authorization: Bearer $TAPFLOW_TOKEN" \
  -F "file=@MyApp.app.zip" \
  --form-string "status=In Progress" \
  --form-string "label=$GIT_BRANCH" | jq -er '.id')
```

For Android, send `MyApp.apk` in `file`. The response is the new build as JSON, and `jq` takes its numeric ID from `id`. With `set -eo pipefail`, a failed upload stops the script instead of leaving `BUILD_ID` empty.

| Field | Description |
|---|---|
| `file` | The build file (required). |
| `status` | The [review status](/testing/app-center#review-status) the build starts with: exactly `Backlog`, `In Progress`, `Done` or `Rejected`. Without it, or with any other value, the build has no status. `In Progress` means ready for review. |
| `label` | A note shown on the build's row and matched by App Center's search, such as a branch name or ticket number. A longer label is cut to 100 characters. |
| `version_name`, `build_number` | The version and build number App Center shows and groups the build by, instead of the ones read from the file. Use them when the file's values are the same for several builds, such as QA builds of one version. The file itself is not changed. An upload with either value over 100 characters is refused. |

Pass text fields with `--form-string` rather than `-F`: `-F` reads a value that starts with `@` or `<` as a file, and a branch name or commit message can start with either. The full list of fields, including `app_id`, is in the [REST API reference](/reference/api#builds). Upload errors are in [Builds & uploads](/troubleshooting/builds).

## 3. Add commit details as a comment (optional) {#_3-post-build-metadata-optional}

To tell reviewers what changed, post the branch, commit and message as a comment on the build, with the `BUILD_ID` from step 2:

```bash
curl -sSf -X POST "$RELAY_HTTP/api/v1/comments" \
  -H "Authorization: Bearer $TAPFLOW_TOKEN" \
  --form-string "build_id=$BUILD_ID" \
  --form-string "body=Branch: $GIT_BRANCH
Commit: $GIT_SHA
$GIT_COMMIT_MSG"
```

The same API-type token adds the comment.

## GitHub Actions example {#github-actions-example}

This workflow builds an iOS app on a self-hosted macOS runner that can reach the relay's LAN address, uploads it and adds the commit details. On a pull request, the comment carries the pull request's title in place of a commit message. If the relay has a public URL ([VPS + rathole](#how-ci-reaches-the-relay)), `runs-on` can be a GitHub-hosted runner such as `macos-latest`.

::: warning Self-hosted runners and pull requests
A self-hosted runner runs whatever code the workflow checks out, on a Mac inside your network. The `if:` below skips pull requests from forks, so only branches in your own repository build there. Keep it, and do not attach a self-hosted runner to a public repository that accepts outside pull requests.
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

If the upload fails, the step fails there and adds no comment.

## After the upload {#build-status-reference}

Teammates test the build from App Center and set its review status from the build's row there ([Review status](/testing/app-center#review-status)). A token cannot change the status after the upload: only a signed-in teammate with the QA, Developer or Admin role can. Moving a build to **Done** or **Rejected** in the dashboard sends the [webhooks](/operate/webhooks) registered on the relay, so CI or a chat tool can act on the result. A status sent with the upload sends none.

## Related {#related}

- [App Center](/testing/app-center): finding a build, testing it and setting its review status
- [Webhooks](/operate/webhooks): notifying another system when a build is marked **Done** or **Rejected**
- [REST API](/reference/api#builds): every field of the builds API
