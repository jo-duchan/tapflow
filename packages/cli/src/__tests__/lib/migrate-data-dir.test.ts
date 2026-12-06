import { describe, it, expect, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { migrateDataDir } from '../../lib/migrate-data-dir.js'

// Real temp dirs so the atomic rename + config/gitignore rewrites are exercised for real.
function makeCwd(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-migrate-'))
}

describe('migrateDataDir', () => {
  const cwds: string[] = []
  const track = (d: string) => {
    cwds.push(d)
    return d
  }

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    for (const d of cwds.splice(0)) fs.rmSync(d, { recursive: true, force: true })
  })

  it('레거시만 존재 → .tapflow/data로 이동, 내용 보존', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data', 'uploads'), { recursive: true })
    fs.writeFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'DB')
    fs.writeFileSync(path.join(cwd, '.tapflow-data', 'uploads', 'a.apk'), 'BIN')

    const result = migrateDataDir(cwd)

    expect(result.status).toBe('migrated')
    expect(fs.existsSync(path.join(cwd, '.tapflow-data'))).toBe(false)
    expect(fs.readFileSync(path.join(cwd, '.tapflow', 'data', 'tapflow.db'), 'utf-8')).toBe('DB')
    expect(fs.readFileSync(path.join(cwd, '.tapflow', 'data', 'uploads', 'a.apk'), 'utf-8')).toBe('BIN')
  })

  it('config.json이 옛 기본값을 고정 → .tapflow/data로 재작성', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(
      path.join(cwd, 'tapflow.config.json'),
      JSON.stringify({ local: { port: 4000, dataDir: '.tapflow-data' }, relay: { url: '' } }, null, 2) + '\n',
    )

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'migrated', configUpdated: true })
    const cfg = JSON.parse(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')) as {
      local: { dataDir: string; port?: number }
    }
    expect(cfg.local.dataDir).toBe('.tapflow/data')
    expect(cfg.local.port).toBe(4000) // other keys preserved
  })

  it('config.json이 커스텀 dataDir → 건드리지 않음', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(
      path.join(cwd, 'tapflow.config.json'),
      JSON.stringify({ local: { dataDir: '/var/lib/custom' } }, null, 2) + '\n',
    )

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'migrated', configUpdated: false })
    if (result.status === 'migrated') expect(result.warnings).toBeUndefined()
    const cfg = JSON.parse(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')) as {
      local: { dataDir: string; port?: number }
    }
    expect(cfg.local.dataDir).toBe('/var/lib/custom')
  })

  it.each([
    ['./.tapflow-data', () => './.tapflow-data'],
    ['.tapflow-data/', () => '.tapflow-data/'],
    ['absolute path', (cwd: string) => path.join(cwd, '.tapflow-data')],
    ['absolute path with trailing separator', (cwd: string) => path.join(cwd, '.tapflow-data') + path.sep],
  ])('repoints local.dataDir written as %s to .tapflow/data (#1354)', (_label, valueFor) => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(
      path.join(cwd, 'tapflow.config.json'),
      JSON.stringify({ local: { port: 4000, dataDir: valueFor(cwd) }, relay: { url: '' } }, null, 2) + '\n',
    )

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'migrated', configUpdated: true })
    if (result.status === 'migrated') expect(result.warnings).toBeUndefined()
    const cfg = JSON.parse(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')) as {
      local: { dataDir: string; port?: number }
    }
    expect(cfg.local.dataDir).toBe('.tapflow/data')
    expect(cfg.local.port).toBe(4000)
  })

  it('leaves non-string or blank local.dataDir untouched without a false warning', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(
      path.join(cwd, 'tapflow.config.json'),
      JSON.stringify({ local: { dataDir: 123 } }, null, 2) + '\n',
    )

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'migrated', configUpdated: false })
    if (result.status === 'migrated') expect(result.warnings).toBeUndefined()
    const cfg = JSON.parse(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')) as {
      local: { dataDir: unknown }
    }
    expect(cfg.local.dataDir).toBe(123)
  })

  it('leaves a custom symlink alias in local.dataDir untouched and warns because it resolved to the moved dir', () => {
    const cwd = track(makeCwd())
    const legacy = path.join(cwd, '.tapflow-data')
    fs.mkdirSync(legacy, { recursive: true })
    fs.symlinkSync(legacy, path.join(cwd, 'custom-alias'), process.platform === 'win32' ? 'junction' : 'dir')
    fs.writeFileSync(
      path.join(cwd, 'tapflow.config.json'),
      JSON.stringify({ local: { dataDir: './custom-alias' } }, null, 2) + '\n',
    )

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'migrated', configUpdated: false })
    if (result.status !== 'migrated') throw new Error('expected migrated result')
    expect(result.warnings).toEqual([
      expect.stringContaining('./custom-alias'),
    ])
    const cfg = JSON.parse(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')) as {
      local: { dataDir: string }
    }
    expect(cfg.local.dataDir).toBe('./custom-alias')
  })

  it('warns when TAPFLOW_DATA_DIR resolves to the moved legacy directory', () => {
    const cwd = track(makeCwd())
    const legacy = path.join(cwd, '.tapflow-data')
    fs.mkdirSync(legacy, { recursive: true })
    vi.stubEnv('TAPFLOW_DATA_DIR', legacy)

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'migrated', configUpdated: false })
    if (result.status !== 'migrated') throw new Error('expected migrated result')
    expect(result.warnings).toEqual([
      expect.stringContaining('TAPFLOW_DATA_DIR'),
    ])
  })

  it('restores alternate local.dataDir spelling when the move fails', () => {
    const cwd = track(makeCwd())
    const original = JSON.stringify({ local: { port: 4000, dataDir: './.tapflow-data' } }, null, 2) + '\n'
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(path.join(cwd, 'tapflow.config.json'), original)
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      const e = new Error('rename failed: EPERM') as NodeJS.ErrnoException
      e.code = 'EPERM'
      throw e
    })

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'rename-failed', configRestored: true })
    expect(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')).toBe(original)
  })

  describe('win32 case-only path comparisons', () => {
    it('leaves a case-only mismatch untouched when statSync shows distinct directories', () => {
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { value: 'win32' })
      try {
        const cwd = track(makeCwd())
        fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
        fs.writeFileSync(
          path.join(cwd, 'tapflow.config.json'),
          JSON.stringify({ local: { dataDir: '.TAPFLOW-DATA' } }, null, 2) + '\n',
        )

        const realStatSync = fs.statSync
        const realRealpathSync = fs.realpathSync
        vi.spyOn(fs, 'statSync').mockImplementation((target, opts) => {
          const text = String(target)
          if (text.endsWith('.TAPFLOW-DATA')) {
            return (opts as { bigint?: boolean } | undefined)?.bigint
              ? ({ dev: 1n, ino: 202n } as fs.BigIntStats)
              : ({ dev: 1, ino: 202 } as fs.Stats)
          }
          if (text.endsWith('.tapflow-data')) {
            return (opts as { bigint?: boolean } | undefined)?.bigint
              ? ({ dev: 1n, ino: 101n } as fs.BigIntStats)
              : ({ dev: 1, ino: 101 } as fs.Stats)
          }
          return realStatSync(target, opts as never) as fs.Stats
        })
        vi.spyOn(fs, 'realpathSync').mockImplementation((target, opts) => {
          const text = String(target)
          if (text.endsWith('.TAPFLOW-DATA')) return path.resolve(text)
          return realRealpathSync(target, opts as never)
        })

        const distinct = migrateDataDir(cwd)
        expect(distinct).toMatchObject({ status: 'migrated', configUpdated: false })
        if (distinct.status === 'migrated') expect(distinct.warnings).toBeUndefined()
        const cfg = JSON.parse(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')) as {
          local: { dataDir: string }
        }
        expect(cfg.local.dataDir).toBe('.TAPFLOW-DATA')
      } finally {
        Object.defineProperty(process, 'platform', platform)
      }
    })

    it('repoints case-only equivalent paths when statSync resolves both to the same dev/ino', () => {
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { value: 'win32' })
      try {
        const cwd = track(makeCwd())
        fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
        fs.writeFileSync(
          path.join(cwd, 'tapflow.config.json'),
          JSON.stringify({ local: { dataDir: './.TAPFLOW-DATA' } }, null, 2) + '\n',
        )

        const realStatSync = fs.statSync
        vi.spyOn(fs, 'statSync').mockImplementation((target, opts) => {
          const text = String(target)
          if (text.endsWith('.TAPFLOW-DATA') || text.endsWith('.tapflow-data')) {
            return (opts as { bigint?: boolean } | undefined)?.bigint
              ? ({ dev: 7n, ino: 999n } as fs.BigIntStats)
              : ({ dev: 7, ino: 999 } as fs.Stats)
          }
          return realStatSync(target, opts as never) as fs.Stats
        })

        const result = migrateDataDir(cwd)
        expect(result).toMatchObject({ status: 'migrated', configUpdated: true })
        const cfg = JSON.parse(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')) as {
          local: { dataDir: string }
        }
        expect(cfg.local.dataDir).toBe('.tapflow/data')
      } finally {
        Object.defineProperty(process, 'platform', platform)
      }
    })

    it('does not treat unresolvable case-only paths as equal on win32', () => {
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { value: 'win32' })
      try {
        const cwd = track(makeCwd())
        fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
        fs.writeFileSync(
          path.join(cwd, 'tapflow.config.json'),
          JSON.stringify({ local: { dataDir: '.TAPFLOW-DATA' } }, null, 2) + '\n',
        )

        const enoent = () => {
          const err = new Error('ENOENT') as NodeJS.ErrnoException
          err.code = 'ENOENT'
          return err
        }
        const realStatSync = fs.statSync
        const realRealpathSync = fs.realpathSync
        vi.spyOn(fs, 'statSync').mockImplementation((target, opts) => {
          if (String(target).endsWith('.TAPFLOW-DATA')) throw enoent()
          return realStatSync(target, opts as never) as fs.Stats
        })
        vi.spyOn(fs, 'realpathSync').mockImplementation((target, opts) => {
          if (String(target).endsWith('.TAPFLOW-DATA')) throw enoent()
          return realRealpathSync(target, opts as never)
        })

        const result = migrateDataDir(cwd)
        expect(result).toMatchObject({ status: 'migrated', configUpdated: false })
        if (result.status === 'migrated') expect(result.warnings).toBeUndefined()
        const cfg = JSON.parse(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')) as {
          local: { dataDir: string }
        }
        expect(cfg.local.dataDir).toBe('.TAPFLOW-DATA')
      } finally {
        Object.defineProperty(process, 'platform', platform)
      }
    })

    it('preserves 64-bit inode precision above Number.MAX_SAFE_INTEGER on win32', () => {
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { value: 'win32' })
      try {
        const cwd = track(makeCwd())
        fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
        fs.writeFileSync(
          path.join(cwd, 'tapflow.config.json'),
          JSON.stringify({ local: { dataDir: '.TAPFLOW-DATA' } }, null, 2) + '\n',
        )

        const realStatSync = fs.statSync
        const realRealpathSync = fs.realpathSync
        vi.spyOn(fs, 'statSync').mockImplementation((target, opts) => {
          const text = String(target)
          if (text.endsWith('.TAPFLOW-DATA')) {
            return (opts as { bigint?: boolean } | undefined)?.bigint
              ? ({ dev: 1n, ino: 9007199254740993n } as fs.BigIntStats)
              : ({ dev: 1, ino: 9007199254740993 } as fs.Stats)
          }
          if (text.endsWith('.tapflow-data')) {
            return (opts as { bigint?: boolean } | undefined)?.bigint
              ? ({ dev: 1n, ino: 9007199254740992n } as fs.BigIntStats)
              : ({ dev: 1, ino: 9007199254740992 } as fs.Stats)
          }
          return realStatSync(target, opts as never) as fs.Stats
        })
        vi.spyOn(fs, 'realpathSync').mockImplementation((target, opts) => {
          const text = String(target)
          if (text.endsWith('.TAPFLOW-DATA')) return path.resolve(text)
          return realRealpathSync(target, opts as never)
        })

        const result = migrateDataDir(cwd)
        expect(result).toMatchObject({ status: 'migrated', configUpdated: false })
        if (result.status === 'migrated') expect(result.warnings).toBeUndefined()
        const cfg = JSON.parse(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')) as {
          local: { dataDir: string }
        }
        expect(cfg.local.dataDir).toBe('.TAPFLOW-DATA')
      } finally {
        Object.defineProperty(process, 'platform', platform)
      }
    })
  })

  it('이동 시 기존 .gitignore에 런타임 경로 추가(secrets 보호)', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(path.join(cwd, '.tapflow-data', '.env'), 'JWT_SECRET=x')
    fs.writeFileSync(path.join(cwd, '.gitignore'), '.tapflow-data/\n')

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'migrated', gitignoreUpdated: true })
    const gi = fs.readFileSync(path.join(cwd, '.gitignore'), 'utf-8')
    expect(gi).toContain('.tapflow/data/')
    expect(gi).toContain('.tapflow/artifacts/')
  })

  it('.gitignore 없고 git repo → 생성해서 secrets 보호', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.git'), { recursive: true })
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(path.join(cwd, '.tapflow-data', '.env'), 'JWT_SECRET=x')

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'migrated', gitignoreUpdated: true })
    const gi = fs.readFileSync(path.join(cwd, '.gitignore'), 'utf-8')
    expect(gi).toContain('.tapflow/data/')
    expect(gi).toContain('.tapflow/artifacts/')
  })

  it('.gitignore 없고 git repo 아님 → 생성 안 함', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    const result = migrateDataDir(cwd)
    expect(result).toMatchObject({ status: 'migrated', gitignoreUpdated: false })
    expect(fs.existsSync(path.join(cwd, '.gitignore'))).toBe(false)
  })

  it('.gitignore가 이미 **/ glob으로 커버 → 중복 추가 안 함', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(path.join(cwd, '.gitignore'), '**/.tapflow/data/\n**/.tapflow/artifacts/\n')

    const result = migrateDataDir(cwd)

    expect(result).toMatchObject({ status: 'migrated', gitignoreUpdated: false })
    const gi = fs.readFileSync(path.join(cwd, '.gitignore'), 'utf-8')
    expect(gi).not.toContain('\n.tapflow/data/') // bare entry not appended
  })

  it('레거시 없음 + 통합 경로 있음 → noop-already (멱등)', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow', 'data'), { recursive: true })
    expect(migrateDataDir(cwd).status).toBe('noop-already')
  })

  it('둘 다 없음 → noop-no-legacy', () => {
    const cwd = track(makeCwd())
    expect(migrateDataDir(cwd).status).toBe('noop-no-legacy')
  })

  it('레거시·통합 둘 다 존재 → conflict, 데이터 무손상', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'LEGACY')
    fs.mkdirSync(path.join(cwd, '.tapflow', 'data'), { recursive: true })
    fs.writeFileSync(path.join(cwd, '.tapflow', 'data', 'tapflow.db'), 'NEW')

    const result = migrateDataDir(cwd)

    expect(result.status).toBe('conflict')
    expect(fs.readFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'utf-8')).toBe('LEGACY')
    expect(fs.readFileSync(path.join(cwd, '.tapflow', 'data', 'tapflow.db'), 'utf-8')).toBe('NEW')
  })

  it('rename가 EXDEV → exdev 상태, 레거시 원위치(수동 이동 안내)', () => {
    const cwd = track(makeCwd())
    fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
    fs.writeFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'DB')
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      const e = new Error('cross-device link not permitted') as NodeJS.ErrnoException
      e.code = 'EXDEV'
      throw e
    })

    const result = migrateDataDir(cwd)

    expect(result.status).toBe('exdev')
    expect(fs.readFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'utf-8')).toBe('DB')
  })

  describe('the config is rewritten before the move (#836)', () => {
    // Each case pins `.tapflow-data`: that is the only config `repointConfig` writes, so without the
    // pin nothing is written and "the config is unchanged" would hold whatever the order.
    const PINNED = JSON.stringify({ local: { port: 4000, dataDir: '.tapflow-data' } }, null, 2) + '\n'
    const setUp = (): string => {
      const cwd = track(makeCwd())
      fs.mkdirSync(path.join(cwd, '.tapflow-data'), { recursive: true })
      fs.writeFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'DB')
      fs.writeFileSync(path.join(cwd, 'tapflow.config.json'), PINNED)
      return cwd
    }
    const failRename = (code: string, before?: () => void) =>
      vi.spyOn(fs, 'renameSync').mockImplementation(() => {
        before?.()
        const e = new Error(`rename failed: ${code}`) as NodeJS.ErrnoException
        e.code = code
        throw e
      })

    // chmod cannot make a file unwritable on Windows, or for root, which ignores mode bits — as it
    // runs in many CI containers. There the write succeeds and the case measures nothing.
    const cannotRevokeWrite = process.platform === 'win32' || process.getuid?.() === 0

    it.skipIf(cannotRevokeWrite)('moves nothing when the config cannot be written', () => {
      const cwd = setUp()
      fs.chmodSync(path.join(cwd, 'tapflow.config.json'), 0o444)

      const result = migrateDataDir(cwd)

      expect(result.status).toBe('config-unwritable')
      expect(fs.readFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'utf-8')).toBe('DB')
      expect(fs.existsSync(path.join(cwd, '.tapflow', 'data'))).toBe(false)
    })

    it('puts the config back when the move fails', () => {
      const cwd = setUp()
      failRename('EPERM')

      const result = migrateDataDir(cwd)

      expect(result).toMatchObject({ status: 'rename-failed', configRestored: true })
      expect(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')).toBe(PINNED)
      expect(fs.readFileSync(path.join(cwd, '.tapflow-data', 'tapflow.db'), 'utf-8')).toBe('DB')
    })

    it('puts the config back on a cross-filesystem move too', () => {
      const cwd = setUp()
      failRename('EXDEV')

      const result = migrateDataDir(cwd)

      expect(result).toMatchObject({ status: 'exdev', configRestored: true })
      expect(fs.readFileSync(path.join(cwd, 'tapflow.config.json'), 'utf-8')).toBe(PINNED)
    })

    it.skipIf(cannotRevokeWrite)('says so when the config cannot be put back', () => {
      const cwd = setUp()
      const configPath = path.join(cwd, 'tapflow.config.json')
      failRename('EPERM', () => fs.chmodSync(configPath, 0o444))

      const result = migrateDataDir(cwd)

      expect(result).toMatchObject({ status: 'rename-failed', configRestored: false, configPath })
    })
  })
})
