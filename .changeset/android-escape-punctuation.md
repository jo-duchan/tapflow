---
"@tapflowio/android-agent": patch
---

Escape punctuation typed from the dashboard keyboard on Android (#1470). `AndroidAgent.typeCharacter` now routes through `AdbWrapper.inputText` instead of calling `adb shell input text` unescaped via `sendInput`, and `encodeAdbInputText` now also escapes `?`, `[`, `]`, `{`, and `}` so `mksh` does not glob or brace-expand them.
