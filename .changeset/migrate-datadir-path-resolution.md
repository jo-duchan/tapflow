---
"tapflow": patch
---

Resolve `local.dataDir` against `tapflow.config.json` using `fs.realpathSync.native` in `tapflow migrate data-dir` so equivalent spellings (`./.tapflow-data`, `.tapflow-data/`, absolute paths, and symlink aliases) are repointed to `.tapflow/data`, and warn if `TAPFLOW_DATA_DIR` still resolves to the moved directory.
