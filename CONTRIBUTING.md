# Contributing to tapflow

> Common rules: [AGENTS.md](./AGENTS.md) | Full index: [INDEX.md](./INDEX.md) | Community standards: [Code of Conduct](./CODE_OF_CONDUCT.md)

## Development setup

**Requirements**: Node.js ≥ 22.14, pnpm ≥ 9

**Windows relay tests**: the relay suite shells to `unzip` and `tar` (`packages/relay/src/api/builds.ts`), so both must resolve on `PATH` before `pnpm --filter @tapflowio/relay test` can pass. `tar.exe` ships with Windows in `C:\Windows\System32`; `unzip.exe` came with Git for Windows (`C:\Program Files\Git\usr\bin`, or `%LocalAppData%\Programs\Git\usr\bin` for user installs) but 2.56.1.windows.2 appears to ship none; then put any `unzip.exe` on `PATH`, for example with `choco install unzip` from an elevated shell. If either is missing, the suite fails fast naming the tool instead of reporting a misleading archive assertion.

```sh
git clone https://github.com/jo-duchan/tapflow.git
cd tapflow
pnpm install
pnpm dev
```

`pnpm dev` starts the relay, dashboard, iOS agent, and Android agent concurrently.

### Dev & test commands

All dev/test commands run **from the repo root**. The `playground/` package holds the underlying implementations (relay, agents, seeders) — you do not run them from there directly.

| Command | What it runs |
|---------|--------------|
| `pnpm dev` | relay + dashboard + iOS agent + Android agent |
| `pnpm dev:lean` | `pnpm dev` with Lean mode on, for both agents ([Configuration — Lean mode](./docs/reference/configuration.md#lean-mode-agent)) |
| `pnpm dev:pool` | relay + iOS agent + mock agents (multi-device testing without real simulators) |
| `pnpm dev:relay` / `pnpm dev:ios` / `pnpm dev:android` | a single component |
| `pnpm seed` / `pnpm seed:demo` | seed the local DB with test / demo data |
| `pnpm doctor` / `pnpm reset` | run the CLI `doctor` / `reset` against your local environment |
| `pnpm mcp` | start the MCP server (AI-agent path) |
| `pnpm pre-release` | build the dashboard and serve it from the relay — mirrors the installed-user experience at `http://localhost:4000` |

The dashboard runs on `http://localhost:3001` (Vite dev server) and the relay API on `http://localhost:4000`.

## Project structure

```text
packages/
  agent-core/       ← DeviceAgent interface and AgentRegistry, shared by the agents
  protocol/         ← WebSocket message types between browser, relay and agents
  relay/            ← relay server, REST API and SQLite
  dashboard/        ← React dashboard, built into the relay (not published)
  cli/              ← the tapflow CLI
  ios-agent/        ← iOS simulator agent
  android-agent/    ← Android emulator agent
  audiotap-helper/  ← macOS audio helper (iOS sound capture, Android host mute)
  mcp-server/       ← MCP server for AI agents
  flow-runner/      ← replays YAML flows
  test-utils/       ← helpers shared by tests (not published)
docs/               ← documentation site (VitePress)
playground/         ← local integration test environment
```

## The two READMEs are one document

`packages/cli/README.md` is what npm renders for the published CLI, and it is `README.md` with two URL
prefixes absolutised — npm resolves neither repo-relative paths nor `blob/main` links. **Edit both, and
write the cli copy's links absolute.** `scripts/__tests__/readmeSync.test.mjs` compares them and runs in
CI; a block that genuinely has to differ goes between `<!-- readme-sync:exempt <reason> -->` markers in
both files. Today one does: GitHub renders `<video>` and npm does not.

## Claiming an issue

Issues are not assigned in advance. Open a draft PR or post your findings on the issue to claim it. A comment saying you intend to work on something does not reserve it.

Check the labels before you start. `requires: macOS` means the change must be tested on a real simulator or emulator, which requires a Mac with Xcode or the Android SDK. A `good first issue` without that label only requires Node.js and pnpm.

Issues labeled `maintainers` need a design decision or touch work in progress, so maintainers handle them. To find something to work on, look at `good first issue` and `help wanted`.

## AI-assisted contributions

tapflow is built with coding agents, and AI-assisted contributions are welcome. We hold all contributions to the same standard, regardless of how the code was written.

**Verify your own changes.** Maintainer review is for checking your reasoning, not for running your code for the first time. Before opening a PR, test what you changed. Run the test that reproduces the bug, and use a real simulator or emulator if the behavior depends on one.

**Claim only what you verified.** In your PR description, distinguish between what you tested and what you couldn't test. Don't claim results you haven't measured, whether in the PR summary, changeset, or changelog.

**Take only issues you can verify.** If an issue has the `requires: macOS` label, you need a Mac with Xcode or the Android SDK to verify the fix. PRs submitted without testing on the required simulator or emulator will be closed, even if the code looks correct. If you don't have the required environment, you can still contribute your findings from the code or logs in an issue comment.

**You are responsible for your PR.** Using a coding agent doesn't change that. Answer review questions yourself, in your own words, and be prepared to explain your changes.

**Disclose AI use and follow the PR template.** State that you used a coding agent and start with [`.github/pull_request_template.md`](./.github/pull_request_template.md). Keep the PR description short. Put technical reasoning near the code and release notes in the changeset. The PR description should link to them rather than repeat them.

## Files a pull request from a fork does not change

Prebuilt binaries ship to users exactly as committed, and nobody can review them by reading. A pull request from a fork must not change:

- anything under `packages/ios-agent/bin/`, `packages/android-agent/bin/` or `packages/audiotap-helper/bin/`
- the records the freshness tests compare against: `packages/*/*-shipped.json`, `packages/ios-agent/ios-netfilter/shipped.json` and `*.source-sha256`

Change the source instead, such as `guest-helper.m` or the uidump Java, and say in the PR that the binary needs a rebuild. If a freshness test covers that binary, it will fail on your PR, and that is expected. A maintainer rebuilds and records the binary after review.

The `external-pr-guard` status fails on a pull request from a fork that changes these files. It also fails when a diff adds bidirectional control characters, or is too large for the check to read. The same status adds the `sensitive-paths` label when a PR changes CI workflows, install or build scripts, agent instructions (`AGENTS.md`, `.claude/`) or similar files. It also adds the label when added source code evaluates code (`eval`, `new Function`), carries a long encoded string, or links to a host outside the `allowedHosts` list. The label does not reject the PR. It tells the reviewer to read those files closely. The full list is in [`.github/sensitive-paths.json`](./.github/sensitive-paths.json).

Workflows pin every third-party action to a full commit SHA, with the release tag in a comment beside it (`uses: actions/checkout@<sha> # v4.4.0`). A tag can be moved to other code after review, but a commit cannot. Dependabot updates the SHA and the comment together. The CI `zizmor` job audits the workflows for unpinned actions, template injection, cache poisoning and over-broad tokens, and fails on any finding of medium severity or higher that is not suppressed beside a written reason. The pre-commit hook runs the same audit when `zizmor` or `uv` is installed.

## Branches & releases

- `main` is always deployable. Direct commits are not allowed. Start work on a `feature/{topic}` branch → PR → merge.
- Always create new branches from `origin/main` (`git fetch origin && git checkout -b feature/{topic} origin/main`). Your local `main` may be behind.
- **Backfilling a changeset for an earlier PR?** Name what it covers, on its own line: `Backfills: #413` (quoting it inside a code block does not count, same as the marker below). The release-time audit judges each merge on its own, so without that line it keeps reporting the original merge as a gap for the rest of the cycle — and the only way to tell a real gap from a filled one is to match them up by hand.
- **Every PR that changes published source needs a changeset.** The CI `changeset` job fails otherwise, and it is a required status check on the `protect-main` ruleset, so that failure blocks the merge; `pnpm changeset:check` runs the same check locally against committed work. Skip it only by stating why in the PR body, on a line of its own: `<!-- no-changeset: reason -->` (quoting it inside a code block does not count). A comment-only or test-only change is a fair skip — the point is that it is a decision, not an omission.
- **A dashboard change names `@tapflowio/relay`**, never `@tapflowio/dashboard`. The dashboard is private and `ignore`d in `.changeset/config.json`, so `pnpm changeset` does not offer it in the package list at all. It is built into the relay's `public/` and ships inside that package, which is where its release note belongs. Naming both in one changeset is rejected by `changeset version`.
- Releases are driven by [changesets](https://github.com/changesets/changesets). A tag push triggers GitHub Actions → npm publish + GitHub Release. Merging to main does not auto-publish.
- Never publish with raw `npm publish` — it does not rewrite `workspace:*` dependencies between packages; the changesets → pnpm publish path does.

### Docs follow releases

tapflow.dev deploys from the `docs-production` branch, not from `main`, since v0.28.0. A self-hosted user runs what npm published, and main's docs
describe features that have not been published yet. The last step of `.github/workflows/release.yml`
moves `docs-production` to each new stable release. Prereleases and backports leave it where it is
(`scripts/docs-production.mjs`). The branch cannot be deleted, by anyone: the `protect-docs-production`
ruleset has no bypass. A push to `main` that changes `docs/` still builds a Vercel Preview, so
unreleased docs can be checked there; a push that does not is skipped by the Ignored Build Step.

**A docs fix for something already released can go out before the next release.** Merge it to `main`
first, then cherry-pick that commit onto `docs-production` and push. Read the diff before pushing:
that push deploys tapflow.dev, so it must not carry a page about an unreleased feature. The next
release replaces the branch's files with the tagged commit's, so the fix survives only if it merged
to `main` before that commit. A fix merged later, while a release is being cut, is cherry-picked
again after the release. Do not push `main` itself to `docs-production`, since that publishes every
unreleased page at once. The branch holds no `.github/workflows`, so if the commit touches a workflow,
drop those paths before committing: `git cherry-pick -n <sha>`, then
`git rm -r -f -q --ignore-unmatch .github/workflows`, then `git commit -C <sha>`. A plain cherry-pick
is not enough, because a commit that only adds a workflow file applies without a conflict and is
committed with it. Otherwise the next release's push would remove those files again, and GitHub
refuses that from the release workflow's token.

### Publishing the Docker image from a fork

If you are publishing a fork of tapflow to a custom Docker registry namespace, you need two repository secrets set up in GitHub:

- `DOCKERHUB_USERNAME` — your Docker Hub username.
- `DOCKERHUB_TOKEN` — your Docker Hub personal access token (Read & Write permissions).

The `.github/workflows/docker-publish.yml` workflow detects these secrets and publishes multi-platform images (`linux/amd64`, `linux/arm64`) on every push to `main` and on version tags. Without these secrets, CI only builds and smoke-tests the image for validation, without attempting to publish it.

**The secrets alone are not enough.** That workflow hardcodes `IMAGE: tapflow/tapflow`, so a fork that sets only the two secrets pushes at *this* project's namespace and fails on permissions. Change `IMAGE` to your own namespace in the workflow as well.

**GHCR needs neither.** The same workflow copies each published manifest to `ghcr.io/<owner>/<repo>`, authenticating with the `GITHUB_TOKEN` Actions already provides — so there is no secret to create and none to rotate, and the name is derived from your fork rather than hardcoded. It is gated on the Docker Hub secrets only because it copies what the Docker Hub push produced; a fork that never sets them publishes to neither.

**One click, once, and nothing automates it.** GHCR creates a package *private* on its first push, so a fork's mirror answers no anonymous pull until somebody sets its visibility to Public at `https://github.com/<owner>/<repo>/pkgs/container/<repo>`. A workflow run cannot change that setting, so the last GHCR step logs out and retries the pull unauthenticated: it warns on every publish until the package is public, and reddening the release for it would be the wrong signal. tapflow's own package is already public — this is a fork-only step.

### Versioning (Semver)

Versions follow `MAJOR.MINOR.PATCH`. Determine the bump from the commits since the last release:

| Bump | When |
|------|------|
| `patch` | `fix`, `perf`, `docs`, `chore`, `refactor` — no API change |
| `minor` | `feat` — new functionality, backward-compatible |
| `major` | Any breaking change (see [AGENTS.md](./AGENTS.md) Core Principles for scope) |

**Before `v1.0.0`:** breaking changes may land in `minor` versions. Once `v1.0.0` is tagged, the table above is strictly enforced.

If a single release contains commits of mixed types, the highest bump wins (`major` > `minor` > `patch`).

#### Pre-release tags

Use the following suffixes for staged rollouts:

```
v0.3.0-alpha.1   # unstable, internal testing
v0.3.0-beta.1    # feature-complete, external testing
v0.3.0-rc.1      # release candidate, no new features
```

### CHANGELOG

`CHANGELOG.md` follows the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

**Sections** (use only what applies — omit empty ones):

| Section | When to use |
|---------|-------------|
| `### Breaking Changes` | Any change requiring user action to migrate |
| `### Added` | New features or commands |
| `### Changed` | Changes to existing behaviour |
| `### Deprecated` | Features that will be removed in a future release |
| `### Removed` | Features removed in this release |
| `### Fixed` | Bug fixes |
| `### Security` | Security-related fixes |

**On every PR that touches user-facing behaviour**, add an entry under `## [Unreleased]`. Keep entries concise — one line per item, starting with a backtick-quoted identifier when applicable.

**Not every changeset earns an entry.** Protocol typing and internal refactors would fill the file with noise a self-hoster cannot act on, so a changeset opts out from inside its own body, on a line of its own:

```markdown
<!-- changelog: internal — protocol typing, nothing a user can observe -->
```

The marker goes in the changeset rather than the PR body, because it classifies that one change — a PR carrying two changesets can need it for only one of them. `internal` is matched literally, so `<!-- changelog: docs-only -->` does not opt out. The CI `changeset` job checks only that `CHANGELOG.md` was touched; no check can tell whether the prose matches the diff.

**Breaking Changes** go in `### Breaking Changes` with a one-line description and a `Migrate:` hint. For complex migrations, a separate `MIGRATION.md` may be added, but prefer keeping it inline unless the guide exceeds ~10 lines.

**At release time**, rename `## [Unreleased]` to `## [x.y.z] - YYYY-MM-DD`, add a fresh empty `## [Unreleased]` above it, and append a comparison link at the bottom:

```markdown
[x.y.z]: https://github.com/jo-duchan/tapflow/compare/vPREV...vx.y.z
[Unreleased]: https://github.com/jo-duchan/tapflow/compare/vx.y.z...HEAD
```

## Tests

All packages:

```sh
pnpm test
```

Repository scripts suite (cross-package static checks):

```sh
pnpm test:scripts
```

A specific package:

```sh
pnpm --filter @tapflowio/ios-agent test
pnpm --filter @tapflowio/android-agent test
pnpm --filter @tapflowio/relay test
pnpm --filter @tapflowio/cli test
```

The relay's coverage floors (the CI `coverage` job):

```sh
pnpm test:coverage
```

It runs the whole relay suite under `--coverage` and fails when a floor in `packages/relay/vitest.config.ts` is not met. `pnpm test` does not check them. To see which lines a floor is missing, add `--coverage.reporter=html` and open `packages/relay/coverage/index.html`.

Run the tests for any changed packages before opening a PR. New behavior must be covered by tests written first, passing before the PR is opened.

### Test principles

**No Potemkin tests.** A test must be able to fail. If no production code change could break it, delete it. `expect(result).toBeDefined()` alone is not a test — assert the actual value.

**No flaky tests.** Use `vi.useFakeTimers()` instead of `setTimeout` waits. Fix `Date.now()` with `vi.setSystemTime()`. Clean up global state in `beforeEach`/`afterEach`. Never depend on real network ports or file paths.

**Mock only at system boundaries** — real network, OS calls, external processes. Internal module interactions run against real code.

**Name the mutation.** For every test, know the production change that would make it fail. For a test asserting that something does *not* happen, make that change and watch it fail before you commit — an absence assertion passes when nothing happens at all, so a green run on its own is not evidence it holds anything. [test-and-guard-coverage.md](./contributing/test-and-guard-coverage.md) collects the cases where that went wrong, including a guard bypassed four ways with the whole suite green.

## Technical internals

Platform-specific implementation notes for contributors:

- [Measuring performance](./contributing/measurement.md) — the instrumentation reference: every metric emitter (`TAPFLOW_STREAM_METRICS`, relay drops, `?perf=1` panel, console tags), its exact output, and how to measure on localhost vs cross-machine
- [Android video streaming diagnosis](./contributing/android-video-streaming-diagnosis.md) — scrcpy H.264 encoder investigation notes
- [SimulatorKit internals](./contributing/simkit-internals.md) — iOS touch injection reverse-engineering notes
- [Streaming latency engineering log](./contributing/streaming-latency-log.md) — glass-to-glass low-latency render-path log: pipeline/bottleneck analysis, measurements, and decisions (JPEG vs H.264, MSE vs WebCodecs vs WASM)
- [Wi-Fi relay latency diagnosis (AWDL)](./contributing/awdl-wifi-latency-diagnosis.md) — tracing a periodic ~0.5 s Wi-Fi stream hitch to AWDL with ping-only triangulation; fix tiers, excluded approaches, reusable method

## Commit messages — Conventional Commits

```
<type>(<scope>): <subject>
```

- type: `feat` · `fix` · `test` · `refactor` · `docs` · `chore` · `perf`
- scope: the changed package name (`agent-core` · `protocol` · `ios-agent` · `android-agent` · `audiotap-helper` · `relay` · `dashboard` · `cli` · `mcp-server` · `flow-runner` · `test-utils` · `playground`)

## Language

Write PRs, issues, and commit messages in English (internal `.work/` and `CLAUDE.md` docs may be in any language).

## Reporting bugs

Use the [Bug Report](https://github.com/jo-duchan/tapflow/issues/new?template=bug_report.yml) issue template. Include steps to reproduce, expected vs. actual behavior, and your environment (tapflow version, Node.js version, and Xcode version for iOS issues).
