---
"tapflow": minor
"@tapflowio/flow-runner": minor
---

`tapflow flow import --from maestro` converts Maestro flows into tapflow flows (#1094). Every flow gets a report in `.tapflow/import/` that lists each converted step, each removed command and each gap, with its file, line and source text, in a format that names no source tool. A flow is written only when its report has no gap. `runFlow` subflows and fixed-count `repeat`s are inlined, `${NAME}` is filled from the flow's `env` or `--env`, and typed `${NAME}` becomes a secret. `@tapflowio/flow-runner` exports `convertMaestroFlow`, `isMaestroFlowFile`, `isEnvName`, the report types and `flowToYaml`.
