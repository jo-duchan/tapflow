---
"@tapflowio/android-agent": minor
---

On Android, repeated reads of a screen that has not changed share one UiAutomation connection, so a flow step that waits polls in a few milliseconds instead of about 0.33 s. A read soon after an action, or of a screen not yet read twice the same, still connects anew and waits for the screen to go quiet. A Flow Capture recording on Android 9 no longer goes without what each touch hit when its connection got no windows. A tap whose target position cannot be read yet, on a screen just coming up, is checked again before it is sent; it could be lost. The UI tree XML no longer goes through the platform's dumper, which failed on some screens.
