---
"@tapflowio/relay": patch
---

Team invitations and role changes check the caller's Admin role again once the request body has arrived, so a demoted or removed Admin who held the body back can no longer create an invitation or change a role (#1251).
