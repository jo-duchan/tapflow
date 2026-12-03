import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'url'
import { dirname, resolve } from 'path'
import { availableParallelism } from 'os'

// Deliberately NOT at the repo root. A config file there is inherited by every package that has
// none of its own — all of them do — and they then run with this `include` and find no tests.
// Invoked explicitly: `pnpm test:scripts`.
//
// `root` is resolved from this file, not from the cwd: vitest resolves a relative `root` against
// the working directory, so '..' pointed one level above the repo.
// Two files touch another package's `dist` and must not overlap: dashboardFirstLoadBudget builds flow-runner, and
// testsReadSource plants a marker in flow-runner's `dist` to prove a probe does not load it. A build between the two
// can wipe the marker and let a `dist`-resolved import pass, or be put back over by a stale copy (CodeRabbit on #1175).
// Each runs in a group of its own, one after the other; the rest stay parallel (serialising the whole suite measured
// 88 s against 48 s).
const DIST_WRITERS = ['scripts/__tests__/dashboardFirstLoadBudget.test.mjs', 'scripts/__tests__/testsReadSource.test.mjs']

// Workers are capped at a third of the cores. Most of this suite spawns git, node and bash, so a
// test's cost is processes waiting for a CPU, and vitest's default of cores − 1 workers makes the
// suite compete with itself. Measured on 12 cores with a simulator running: the default took 114 s
// and timed out 7–8 tests per run (#1277, #1288); 4 workers took 71–76 s. Fewer workers finished
// sooner — that is the sign the bottleneck was contention, not the tests.
//
// Not fixed here, and why: on macOS a process descended from a shebang-launched node — `pnpm` is one
// — pays ~5 ms for every PATH entry a bare-name spawn misses. Measured at 15–20% of this suite's time.
// Reordering PATH in a setup file would claw it back at the risk of `/usr/bin` shadowing a tool in
// `node_modules/.bin`, so only the heaviest file resolves `git` once instead (auditIntegration).
//
// Never above vitest's own default, and never below 3 unless that default is: the cap was measured on
// 12 cores only, so a 4-core CI runner keeps the 3 workers it had rather than taking an untested 2.
const CORES = availableParallelism()
const MAX_WORKERS = Math.min(Math.max(CORES - 1, 1), Math.max(3, Math.floor(CORES / 3)))

export default defineConfig({
  root: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  test: {
    maxWorkers: MAX_WORKERS,
    projects: [
      ...DIST_WRITERS.map((file, i) => ({ extends: true, test: { name: `dist-${i}`, include: [file], sequence: { groupOrder: i } } })),
      { extends: true, test: { name: 'scripts', include: ['scripts/__tests__/**/*.test.mjs'], exclude: DIST_WRITERS, sequence: { groupOrder: DIST_WRITERS.length } } },
    ],
  },
})
