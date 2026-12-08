---
"@tapflowio/relay": patch
---

The Team page shows the relay's error when removing a member or changing a role fails. Both actions ignored the response and reloaded the list, so a refusal such as `Cannot remove yourself` (400) or a server error looked like nothing had happened. The page now shows the relay's message in a toast, or the HTTP status when the response has no message, and still reloads the list.
