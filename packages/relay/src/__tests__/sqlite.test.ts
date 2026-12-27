import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type BetterSqlite3 from 'better-sqlite3'
import { PlatformError } from '@tapflowio/agent-core'
import { loadDriver, openDatabase } from '../lib/sqlite.js'

type Driver = typeof BetterSqlite3

/** A module whose native half loads, or fails to with `error`. */
function fakeDriver(error?: Error): Driver {
  return class {
    constructor() {
      if (error) throw error
    }
    close() {}
  } as unknown as Driver
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('loadDriver', () => {
  it('refuses an old Node.js before it touches the module, which would crash the process', () => {
    const load = vi.fn(() => fakeDriver())
    expect(() => loadDriver({ napi: '9', load })).toThrow(PlatformError)
    expect(() => loadDriver({ napi: '9', load })).toThrow(/22\.14 or later/)
    expect(load).not.toHaveBeenCalled()
  })

  it('uses the bundled copy when it loads', () => {
    const bundled = fakeDriver()
    const load = vi.fn(() => bundled)
    expect(loadDriver({ napi: '10', load })).toBe(bundled)
    expect(load.mock.calls).toEqual([['../vendor/better-sqlite3/lib/index.js']])
  })

  it('falls back to an installed better-sqlite3 when the bundled binary cannot load', () => {
    const installed = fakeDriver()
    const tooOld = Object.assign(new Error("version `GLIBC_2.34' not found"), { code: 'ERR_DLOPEN_FAILED' })
    const load = (source: string) => (source === 'better-sqlite3' ? installed : fakeDriver(tooOld))
    expect(loadDriver({ napi: '10', load })).toBe(installed)
  })

  it('says what to do, and why both failed, when neither loads', () => {
    const load = (source: string): Driver => {
      if (source === 'better-sqlite3') throw new Error("Cannot find module 'better-sqlite3'\nRequire stack:\n- x")
      return fakeDriver(new Error("version `GLIBC_2.34' not found"))
    }
    let error: unknown
    try {
      loadDriver({ napi: '10', load })
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(PlatformError)
    const { message } = error as Error
    expect(message).toContain(`${process.platform}-${process.arch}`)
    expect(message).toContain('Reinstall tapflow')
    expect(message).toContain('GLIBC_2.34')
    expect(message).toContain("Cannot find module 'better-sqlite3'")
    expect(message).not.toContain('Require stack')
  })
})

describe('openDatabase', () => {
  it("passes on the file's own error, not a message about the module", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-sqlite-'))
    dirs.push(dir)
    // Windows says `SQLITE_CANTOPEN_ISDIR`.
    expect(() => openDatabase(dir)).toThrow(expect.objectContaining({ code: expect.stringMatching(/^SQLITE_CANTOPEN/) }))
  })
})
