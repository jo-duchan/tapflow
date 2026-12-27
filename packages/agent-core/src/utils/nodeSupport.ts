/** The oldest Node-API version the bundled SQLite module runs on. */
const MIN_NODE_API = 10

export const NODE_REQUIREMENT = 'Node.js 22.14 or later is required (on Node.js 23, 23.6 or later).'

/**
 * Whether this Node.js can open the relay's database.
 *
 * Asked before the module is used, because on an older one opening a database is a segmentation fault: the
 * process dies with no message (WiseLibs/better-sqlite3#1514). It compares the Node-API version, which is what
 * the crash depends on. A runtime that reports none is let through and answers for itself.
 */
export function nodeCanOpenDatabase(napi: string | undefined = process.versions.napi): boolean {
  const version = Number(napi)
  return !Number.isFinite(version) || version >= MIN_NODE_API
}
