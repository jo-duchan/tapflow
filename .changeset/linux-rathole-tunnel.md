---
"tapflow": patch
---

Allow the rathole tunnel client to run on Linux (x64 and arm64) relay hosts instead of hardcoding the macOS client binary, while preserving macOS x86_64/Rosetta 2 support and reporting a clear error on unsupported platforms or architectures (#1318).
