---
"tapflow": patch
---

`tapflow flow --help` no longer displays `(default: true)` on `--no-install`, `--no-record`, and `--no-reset`, and `tapflow logs --help` no longer duplicates `(default: 100)` on `--lines` (#1481). Runtime option defaults (`install: true`, `record: true`, `reset: true`, `lines: 100`) and `--no-*` parsing are unchanged.
