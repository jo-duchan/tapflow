# Maestro's Wikipedia suite

These flow files are copied unchanged from Maestro's own end-to-end workspace,
[`e2e/workspaces/wikipedia`](https://github.com/mobile-dev-inc/maestro/tree/7c7f4bc7affc80020b6fa14389fe23415c7530da/e2e/workspaces/wikipedia)
at commit `7c7f4bc7`, licensed under the Apache License, Version 2.0
(https://www.apache.org/licenses/LICENSE-2.0). Copyright mobile.dev, Inc.

`maestroImport.test.ts` imports them as written, so the converter is checked against a suite a team actually runs:
popups dismissed with `optional: true` and `runFlow` `when`, onboarding paged with `repeat` `while`, and a search
query from `runScript`. `scripts/getSearchQuery.js` is left out, since the import never reads a script.

They are test inputs only and are not published in any package.
