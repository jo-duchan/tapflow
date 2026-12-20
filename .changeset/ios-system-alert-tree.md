---
"@tapflowio/ios-agent": minor
---

A system alert iOS draws over the app (a permission prompt, a sign-in) is now part of the UI tree, listed after the app's own elements, so a flow can tap its buttons by label. While one is up, an app element whose touch point it covers is reported as covered instead of reached.
