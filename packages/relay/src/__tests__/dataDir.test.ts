import { describe, it, expect, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { ensureDataDir, holdsInstallData, resolveDefaultDataDir } from '../lib/dataDir.js'
import { initDb, closeDb } from '../db.js'
import { loadOrCreatePersistedSecret } from '../lib/config.js'

// Real temp dirs — verify the read-only resolution never moves or creates anything.
function makeCwd(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-datadir-'))
}

describe('resolveDefaultDataDir (read-only)', () => {
  const cwds: string[] = []
  const track = (d: string) => {
    cwds.push(d)
    return d
  }

  afterEach(() => {
    for (const d of cwds.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })

  it('신규(둘 다 없음) → 통합 경로, usingLegacy=false, 아무것도 안 만듦', () => {
    const cwd = track(makeCwd())
    const result = resolveDefaultDataDir(cwd)
    expect(result).toEqual({ dataDir: path.join(cwd, '.tapflow', 'data'), usingLegacy: false, existing: false })
    expect(fs.existsSync(path.join(cwd, '.tapflow'))).toBe(false)
    expect(fs.existsSync(path.join(cwd, '.tapflow-data'))).toBe(false)
  })

  it('통합 경로 존재 → 통합 경로, usingLegacy=false', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow', 'data'), { recursive: true })
    const result = resolveDefaultDataDir(cwd)
    expect(result).toEqual({ dataDir: path.join(cwd, '.tapflow', 'data'), usingLegacy: false, existing: true })
  })

  it('레거시만 존재(미마이그레이션) → 레거시 계속 읽음, usingLegacy=true, 이동 없음', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'DB')
    const result = resolveDefaultDataDir(cwd)
    expect(result).toEqual({ dataDir: path.join(cwd, '.tapflow-data'), usingLegacy: true, existing: true })
    // read-only: legacy untouched, unified path not created
    expect(fs.readFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'utf-8')).toBe('DB')
    expect(fs.existsSync(path.join(cwd, '.tapflow', 'data'))).toBe(false)
  })

  it('둘 다 존재 → 통합 경로 우선, usingLegacy=false', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.mkdirSync(path.join(cwd, '.tapflow', 'data'), { recursive: true })
    const result = resolveDefaultDataDir(cwd)
    expect(result).toEqual({ dataDir: path.join(cwd, '.tapflow', 'data'), usingLegacy: false, existing: true })
  })
})

// #1415 committed a relay's db and jwt-secret from a data dir inside the repository.
describe('ensureDataDir', () => {
  it('creates a missing dir with a .gitignore of everything', () => {
    const dir = path.join(makeCwd(), 'data')
    ensureDataDir(dir)
    expect(fs.readFileSync(path.join(dir, '.gitignore'), 'utf-8')).toBe('*\n')
  })

  it('leaves a dir that exists alone, since it may be tracked on purpose', () => {
    const dir = makeCwd()
    ensureDataDir(dir)
    expect(fs.existsSync(path.join(dir, '.gitignore'))).toBe(false)
  })

  it('still creates the dir when the .gitignore cannot be written', () => {
    const dir = path.join(makeCwd(), 'data')
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw new Error('EROFS') })
    try {
      expect(() => ensureDataDir(dir)).not.toThrow()
    } finally {
      write.mockRestore()
    }
    expect(fs.existsSync(dir)).toBe(true)
  })

  it('is what the relay creates its data dir with, whichever of the db and the secret comes first', () => {
    const forDb = path.join(makeCwd(), 'data')
    initDb(path.join(forDb, 'tapflow.db'))
    closeDb()
    expect(fs.existsSync(path.join(forDb, '.gitignore'))).toBe(true)
    const forSecret = path.join(makeCwd(), 'data')
    loadOrCreatePersistedSecret(forSecret)
    expect(fs.existsSync(path.join(forSecret, '.gitignore'))).toBe(true)
  })

  it('does not count its .gitignore as install data', () => {
    const dir = makeCwd()
    fs.writeFileSync(path.join(dir, '.gitignore'), '*\n')
    fs.writeFileSync(path.join(dir, 'jwt-secret'), 'x')
    expect(holdsInstallData(dir)).toBe(false)
  })
})
