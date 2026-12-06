---
"tapflow": patch
---

Resolve `local.dataDir` against `tapflow.config.json` in `tapflow migrate data-dir` so equivalent paths such as `./.tapflow-data`, `.tapflow-data/` and an absolute path are repointed to `.tapflow/data`, and warn if a remaining reference still resolves to the moved directory.
