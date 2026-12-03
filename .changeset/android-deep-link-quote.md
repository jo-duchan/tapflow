---
"@tapflowio/android-agent": patch
---

Android deep links are quoted for the device shell, so a `&`, `;` or space in the URL reaches the app whole (#1307).
