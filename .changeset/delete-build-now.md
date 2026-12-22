---
"@tapflowio/relay": minor
---

Delete a single build immediately (#435). `DELETE /api/v1/builds/:id` deletes a build with its comments, recordings and run records, and refuses with `409` and a list of reasons while the build is in use; `?force=true` deletes it anyway. The dashboard's build menu gains **Delete build…**, with two extra confirmations for a forced delete. A new migration (`026_build_id_high_water`) makes sure a deleted build's id is never given to a later build.
