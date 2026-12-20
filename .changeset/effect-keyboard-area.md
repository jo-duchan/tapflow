---
"@tapflowio/flow-runner": patch
"@tapflowio/relay": patch
"@tapflowio/mcp-server": patch
---

Flow Capture on iOS no longer writes the soft keyboard into a tap's `expect`. Only the letter keys are marked as keys in the iOS 26 UI tree, so shift, return, emoji, dictation and the prediction bar became anchors; every element on or under the keyboard, the app's elements it covers entirely included, is now left out of what a touch brought and of the expected elements offered in the dashboard and to an AI agent.
