---
"@tapflowio/ios-agent": patch
---

The iOS screen stream on LAN HTTP and external connections, which is downscaled, scales each frame on VideoToolbox's pixel transfer instead of the CPU (#1444). While scrolling, the capture helper used about a quarter of a CPU core per device at 1280 and now uses about 6%, close to a native-size stream. The CPU scaler stays as the fallback. A frame that cannot be scaled is now dropped instead of sent at the wrong size.
