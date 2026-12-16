---
"@tapflowio/android-agent": patch
---

The committed macOS `emulator-encoder` is built by `build-emulator-encoder.sh` and recorded in `emulator-encoder-shipped.json`, and a test fails when its source moves without the binary.

<!-- changelog: internal — contributor build and guard; the rebuilt binary is byte-identical to the shipped one -->
