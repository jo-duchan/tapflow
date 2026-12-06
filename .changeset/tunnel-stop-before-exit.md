---
"tapflow": patch
---

Ctrl+C and SIGTERM wait for the tunnel to stop (5 s at most) before `tapflow start` and `tapflow relay start` exit, so the VPS-side rathole server is killed too; a second signal exits at once.
