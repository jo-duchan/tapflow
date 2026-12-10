---
"@tapflowio/relay": patch
---

Invitation and password-reset tokens are stored as their SHA-256 from this release, so the value in the database is no longer the one that accepts an invitation or resets a password (#1378). The raw token exists only in the link that is mailed or copied, and a link already sent keeps working, because a lookup hashes the token the link carries. A copy of the database file may still contain a usable token from a link issued before the upgrade, until that link expires: at most seven days for an invitation and two hours for a password reset.
