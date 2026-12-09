---
"@tapflowio/relay": patch
---

Invitation and password-reset tokens are stored as their SHA-256, so a copied database file holds nothing that can accept a pending invitation or reset a member's password (#1378). The raw token exists only in the link that is mailed or copied, and a link already sent keeps working, because a lookup hashes the token the link carries. A database written by an earlier version has its stored tokens hashed in place once, on the first start after the upgrade, and the rewrite is checkpointed into the database file before the relay serves a request: a checkpoint that cannot complete stops startup rather than leave the raw values in a file someone may copy.
