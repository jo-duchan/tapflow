---
"tapflow": patch
---

`tapflow admin init` prints the relay's own 403 message. Every 403 from `POST /api/v1/auth/init` read as an admin account already existing, so a relay refusing initialization from another host told the operator an admin existed when none did, and threw away the relay's own instruction. Only the relay's exact `Already initialized` answer keeps that banner; every other 403 prints what the relay said, a 403 without a JSON body (a proxy, say) reads `The relay refused initialization (HTTP 403).`, and the Docker hint points at `TAPFLOW_ADMIN_EMAIL` and `TAPFLOW_ADMIN_PASSWORD`, which the containerised relay reads to create the first admin — the Docker image ships only the relay, without the CLI, so the earlier advice to run the command inside the container could not be followed.
