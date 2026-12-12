---
'@tapflowio/protocol': minor
'@tapflowio/android-agent': minor
'@tapflowio/ios-agent': patch
'@tapflowio/flow-runner': minor
'@tapflowio/mcp-server': patch
'@tapflowio/relay': patch
---

`pressKey` with modifiers on Android presses the keys it was given, or fails as the device's limit (#1126). Android 13 and later hold any key combination; below 13 a combination is refused with the new input error reason `device-lacks`, which flow-runner reads as a `DeviceLacksError` (environment, device kept), instead of being pressed without its modifiers. `@tapflowio/protocol/keys` exports `KEY_NAMES`, the key names both agents know: a name off it is `unsupported` on either platform. Android now presses the keypad (its digits and point type the character, as on a Mac and iOS, since Android's Num Lock is off) and the modifier keys, and Lang1 switches the keyboard's language as Caps Lock does.
