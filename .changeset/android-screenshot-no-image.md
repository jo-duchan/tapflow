---
"@tapflowio/android-agent": patch
---

A screenshot the device could not produce is refused with an explicit error, instead of being written out as a broken image. A device with several displays writes a warning ahead of the PNG, and when it writes the warning with no picture behind it, the bytes are not an image at all.
