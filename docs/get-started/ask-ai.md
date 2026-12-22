---
title: Ask an AI about tapflow
description: "Ask your own AI tool about tapflow instead of searching the docs. Use a ready-made prompt without installing anything, or open a coding agent in your install so it can check your settings and state."
---

# Ask an AI about tapflow

You can ask your own AI tool about tapflow instead of searching these docs. For a general question, a prompt is enough and you install nothing. For a question about your own setup, open a coding agent where tapflow is installed, and it can check your settings and what is running.

This page covers questions about tapflow itself. To have an AI agent test your app, see [AI Agent QA](/ai-agents).

## Ask without installing anything {#ask-without-installing}

Paste this into an AI tool that can open web pages, with your own question on the last line:

```text
Find the right page in https://www.tapflow.dev/llms.txt and read it.
Answer from what it says. If the docs do not cover it, say so.

Question: We have one Mac. Do we need another machine for the relay?
```

`llms.txt` lists every page of the tapflow docs with a short description.

If your tool cannot open web pages, find the page about your question yourself. Remove any `#` part from its address, add `.md`, and open it in your browser, for example `https://www.tapflow.dev/operate/configure.md`. Then copy the text into the tool with your question.

## Ask from your install {#ask-from-your-install}

A coding agent opened in tapflow's install directory can answer from your settings and state as well as the docs. `tapflow init` writes an `AGENTS.md` there that tells it to answer from the tapflow docs rather than from memory. If the relay runs on another machine and you want to ask about its state or logs, follow these steps on that machine.

::: warning Your coding agent sends what it reads to its AI model
This includes your tapflow configuration and the output of the commands it runs, so keep secrets out of `tapflow.config.json`. An email (SMTP) password, for example, goes in [the data directory's `.env`](/operate/configure#the-data-directory-s-env-—-holding-secrets).

`AGENTS.md` tells the coding agent not to read the files that hold secrets, but tapflow does not block it from reading them.
:::

1. If the install directory, `~/.tapflow` by default, has no `AGENTS.md`, run `tapflow init` in your terminal. It keeps a configuration you already have, and asks the [setup questions](/operate/configure#run-tapflow-init) if you have none.

   If your install is somewhere else, run it in that directory, or with the `TAPFLOW_HOME` you start tapflow with. The `Install dir` line shows which install it used.
2. Open your coding agent in the install directory. With Claude Code and the default directory:

   ```sh
   cd ~/.tapflow
   claude
   ```
3. Ask about your setup. The coding agent can read your configuration and run `tapflow doctor`, `tapflow status` and `tapflow logs` to answer:

   - "A teammate cannot open the dashboard. What should I check?"
   - "Is anything missing for running Android emulators on this Mac?"
   - "How do I turn on HTTPS with the settings I have now?"

If the relay runs in Docker, `tapflow status` and `tapflow logs` cannot query it. Open your coding agent in the directory with your Compose file and ask it to read `docker compose logs relay`. That directory has no `AGENTS.md` from tapflow, so start with the [prompt above](#ask-without-installing).

## Before you act on an answer {#check-the-answer}

- **Your version may be older than the docs.** The docs describe the latest release. If something in the answer does not match what you see, compare `tapflow --version` with the [changelog](https://github.com/jo-duchan/tapflow/blob/main/CHANGELOG.md), where changes under `[Unreleased]` are not out yet. If you need the newer behavior, [upgrade tapflow](/operate/relay-operations#upgrade).
- **The answer can still be wrong.** Ask which page it came from, and check that page before you change a relay your team is using.

## Related {#related}

- [Quick Start](/get-started/quick-start): install tapflow and follow it through to the first tap on your build.
- [Configure tapflow](/operate/configure#asking-a-coding-agent-about-tapflow): what `init` writes for coding agents, and how it treats files you edited.
- [Troubleshooting](/troubleshooting): find a problem by its symptom.
