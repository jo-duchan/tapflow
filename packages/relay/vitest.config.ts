import { mergeConfig, defineConfig } from 'vitest/config'
import { sourceFirst } from '../../vitest.shared'

// `sourceFirst`: this package's tests import a sibling, and must see its source rather than the
// last thing built of it. See vitest.shared.ts.
export default mergeConfig(sourceFirst, defineConfig({
  test: {
    // Some tests read what the relay prints, and a logger takes its level from the environment when it is made.
    env: { LOG_LEVEL: 'info' },
    // **Read only under `--coverage`**: `pnpm test:coverage` from the root, and the `coverage` job
    // in ci.yml. A plain `pnpm test` collects nothing and is held to nothing, so running one file
    // never fails on a floor that only the whole suite can meet.
    coverage: {
      // Every source file, whether a test loads it or not, so a module nothing imports counts as
      // 0 % instead of being missing from the total. `src/__tests__/helpers` is not `*.test.ts`,
      // so it is excluded by name; otherwise the fixtures count as covered source.
      include: ['src/**/*.ts'],
      exclude: ['src/__tests__/**'],
      // The table goes to the log, where a red run is read. Nothing is left on disk.
      reporter: ['text'],
      // **Floors, not targets.** The figure beside each line is what the suite measured (#262),
      // on Node 22 and on Node 24.
      //
      // The first four are the whole relay, a point or more under the measurement. A total over
      // 7,000 statements moves with work that has nothing to do with testing, and not every run
      // reaches the same lines: `RelayServer.ts` and `api/runs.ts`, whose tests wait on sockets,
      // came out one statement, one function or one branch apart from run to run. Neither file
      // has a floor of its own for that reason.
      //
      // The rest are the files that decide who a request is and what an upload may write, each
      // rounded down to a whole percent. They are small enough that one untested branch is a
      // visible drop, and the only run that moved one was a run that left its tests out.
      //
      // A file with its own floor still counts toward the relay-wide one. Raise a floor when the
      // suite earns it; lowering one is a decision, so the PR that does it says why.
      thresholds: {
        statements: 90, // 91.36
        branches: 85, // 86.91
        functions: 91, // 92.35
        lines: 94, // 95.00

        // auth: the session cookie and PAT checks, the login routes, the WebSocket handshake
        'src/middleware/auth.ts': { statements: 94, branches: 94, functions: 100, lines: 96 },
        'src/api/auth.ts': { statements: 84, branches: 80, functions: 77, lines: 93 },
        'src/lib/connectionAuth.ts': { statements: 100, branches: 100, functions: 100, lines: 100 },

        // upload: the build upload route, and the disk writes under it
        'src/api/builds.ts': { statements: 90, branches: 84, functions: 90, lines: 94 },
        'src/lib/uploads.ts': { statements: 96, branches: 88, functions: 100, lines: 97 },
      },
    },
  },
}))
