---
"tapflow": minor
---

`tapflow build upload` uploads a build to the relay and prints its ID, and `tapflow build latest` prints the ID of the newest build that matches `--platform`, `--app`, `--label` and `--status`. `tapflow flow run --result <path>` writes the exit code, the run ID and the flow counts as JSON. An unknown option or a missing value on `tapflow flow` exits with `2` instead of `1`.
