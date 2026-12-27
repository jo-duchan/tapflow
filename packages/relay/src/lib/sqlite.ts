import { createRequire } from 'node:module'
import type BetterSqlite3 from 'better-sqlite3'
import { PlatformError } from '@tapflowio/agent-core'
import { NODE_REQUIREMENT, nodeCanOpenDatabase } from '@tapflowio/agent-core/utils'

type Driver = typeof BetterSqlite3

/**
 * Where the module can come from, in order. `dist/vendor` is the copy `scripts/bundle-sqlite.mjs` makes, which is
 * the one a published relay uses. The package name finds the dev dependency when this runs from source. In an
 * install it finds a `better-sqlite3` someone added themselves, the way out on a system the copy does not
 * cover (32-bit ARM, or a Linux with glibc older than 2.34).
 */
const SOURCES = ['../vendor/better-sqlite3/lib/index.js', 'better-sqlite3']

export interface SqliteDeps {
  napi?: string
  load?: (source: string) => Driver
}

/** The first module that can really open a database here. */
export function loadDriver(deps: SqliteDeps = {}): Driver {
  const { napi = process.versions.napi, load = createRequire(import.meta.url) as (source: string) => Driver } = deps
  if (!nodeCanOpenDatabase(napi)) {
    throw new PlatformError(`${NODE_REQUIREMENT} This is ${process.version}. Update it from https://nodejs.org/`)
  }

  const failures: unknown[] = []
  for (const source of SOURCES) {
    try {
      const driver = load(source)
      // Requiring it loads no native code; the first database does. An in-memory one keeps a module that cannot
      // load apart from a file that cannot be opened, whose own error has to reach the operator unchanged.
      new driver(':memory:').close()
      return driver
    } catch (err) {
      failures.push(err)
    }
  }

  const reason = failures
    .map((err) => (err instanceof Error ? err.message : String(err)).split('\n')[0])
    .join('; ')
  throw new PlatformError(
    `Could not load the database module on ${process.platform}-${process.arch} with Node.js ${process.version}. ` +
      'Reinstall tapflow. If that does not help, see ' +
      'https://www.tapflow.dev/troubleshooting/install-and-agents#database-module ' +
      `(${reason})`,
    { cause: failures[0] },
  )
}

let driver: Driver | null = null

export function openDatabase(file: string): BetterSqlite3.Database {
  driver ??= loadDriver()
  return new driver(file)
}
