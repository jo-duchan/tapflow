---
"tapflow": patch
---

`flow import --agent` run again after a unit stopped only for a secret or the device replays the staged flows it left, without running the agent again, so the secret's name the run printed is the one the next run reads. A gate failure, a timeout, a changed source or build, or `--overwrite` still runs the agent.
