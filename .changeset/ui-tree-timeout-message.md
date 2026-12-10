---
"@tapflowio/relay": patch
---

A UI tree read that gets no answer within the relay's deadline now says to read again, not to update the agent (#1399). Right after an app launched, the first read could wait past 15 s while the iOS tree reader was still starting, and the error suggested the agent might not support tree reads. Every agent supports them, so the error now says the reader may still be starting, or the app has not settled, and to read again in a few seconds.
