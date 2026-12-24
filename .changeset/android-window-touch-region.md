---
"@tapflowio/android-agent": patch
---

On Android 11 and later, an element beside Gboard's floating toolbar is no longer reported as covered. The toolbar's window spans most of the screen with nothing in it, so a tap on a button next to it failed with `is covered by FrameLayout 'Show emoji keyboard'`, and Flow Capture recorded a touch there as one on the keyboard. Only the part of a window that takes touches (`AccessibilityWindowInfo.getRegionInScreen`) counts now.
