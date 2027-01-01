---
"@tapflowio/ios-agent": patch
---

An iPhone Duo simulator keeps taking input after a fold, a turn or a button press. The agent did not note that the input helper inside the simulator had answered, so it stopped the working helper about 10 seconds after a turn or a key and 31 seconds after a fold, and input sent before the next one was ready was lost.
