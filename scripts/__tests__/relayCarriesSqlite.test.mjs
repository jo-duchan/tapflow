// The published relay has to carry its database module (`packages/relay/scripts/bundle-sqlite.mjs`).
//
// The relay falls back to an installed `better-sqlite3`, and in this repository the dev dependency is always there.
// So a build that stopped copying the module would pass every other test and fail only for a user. These read what
// `npm pack` would publish, and open a database with the bundled copy alone.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const RELAY = join(import.meta.dirname, '..', '..', 'packages', 'relay')
const VENDOR = 'dist/vendor/better-sqlite3'
const manifest = JSON.parse(readFileSync(join(RELAY, 'package.json'), 'utf8'))

const PLATFORMS = ['darwin', 'linux', 'linuxmusl', 'win32'].flatMap((os) => [`${os}-arm64`, `${os}-x64`])

describe('the published relay carries its database module', () => {
  it('packs a binary for every supported platform, and nothing an installer would compile', () => {
    // `shell` on Windows only, where npm is a `.cmd`.
    const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: RELAY, encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'ignore'],
    })
    // npm 12 answers with an object keyed by package name, earlier versions with an array.
    const [pack] = Object.values(JSON.parse(out))
    const files = pack.files.map(({ path }) => path)

    expect(files.filter((path) => path.endsWith('.node')).sort())
      .toEqual(PLATFORMS.map((name) => `${VENDOR}/prebuilds/${name}.node`))
    expect(files).toContain(`${VENDOR}/LICENSE`)
    expect(files.filter((path) => /\.gyp$|\.c$|\.cpp$/.test(path))).toEqual([])
  }, 30_000)

  it('is not also a dependency, whose install would be blocked or compiled', () => {
    expect(manifest.dependencies['better-sqlite3']).toBeUndefined()
    expect(manifest.scripts.install ?? manifest.scripts.postinstall).toBeUndefined()
  })

  it('is the version the manifest pins, and opens a database by itself', () => {
    const require = createRequire(join(RELAY, 'dist', 'index.js'))
    const entry = require.resolve('./vendor/better-sqlite3/lib/index.js')
    expect(require(join(dirname(entry), '..', 'package.json')).version).toBe(manifest.devDependencies['better-sqlite3'])

    const Database = require(entry)
    const db = new Database(':memory:')
    expect(db.prepare('SELECT 1 AS one').get()).toEqual({ one: 1 })
    db.close()
  })

  it('is what the built loader uses, not the dev dependency it could fall back to', async () => {
    const { loadDriver } = await import(pathToFileURL(join(RELAY, 'dist', 'lib', 'sqlite.js')).href)
    const require = createRequire(join(RELAY, 'dist', 'index.js'))
    expect(loadDriver()).toBe(require('./vendor/better-sqlite3/lib/index.js'))
  })
})
