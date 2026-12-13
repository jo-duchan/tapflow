---
"@tapflowio/ios-agent": patch
---

The iOS screen stream sends a changed frame as soon as the simulator draws it, instead of at the next 30 fps tick, still capped at the stream's frame rate. A tap's answer reaches the viewer about 7 ms sooner on average (#195).
