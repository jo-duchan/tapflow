// The helper programs have to arrive executable without an install script.
//
// pnpm packs every file as `rw-r--r--` unless the manifest's `bin` or `publishConfig.executableFiles` names it, so the
// mode in a checkout is not the mode a user gets. A `postinstall` used to put it back, and npm 12 and pnpm 10 block that by
// default while the install still succeeds: the agent started and its helpers could not run.
//
// So a helper added to `bin/` without being named here ships broken, and nothing in this repository notices, because a
// checkout has the right mode.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..', '..')
const PKGS = join(ROOT, 'packages')

const published = readdirSync(PKGS)
  .filter((dir) => existsSync(join(PKGS, dir, 'package.json')))
  .map((dir) => ({ dir, manifest: JSON.parse(readFileSync(join(PKGS, dir, 'package.json'), 'utf8')) }))
  .filter(({ manifest }) => !manifest.private)

/** How a program starts: Mach-O 64-bit, universal, universal with 64-bit offsets, or a script's `#!`. */
const PROGRAM = /^(cffaedfe|cafebabe|cafebabf|2321)/

/**
 * The programs and libraries under `packages/<dir>/bin`, by what they are rather than by their mode, so a helper added
 * without its executable bit is found too.
 */
function programs({ dir, manifest }) {
  const bin = join(PKGS, dir, 'bin')
  if (!existsSync(bin)) return []
  return readdirSync(bin, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => PROGRAM.test(readFileSync(file).subarray(0, 4).toString('hex')))
    .map((file) => relative(join(PKGS, dir), file).replaceAll('\\', '/'))
    // npm and pnpm make these executable themselves.
    .filter((path) => !Object.values(manifest.bin ?? {}).includes(`./${path}`))
}

const named = (manifest) => (manifest.publishConfig?.executableFiles ?? []).map((path) => posix.normalize(path))

const withHelpers = published.filter(({ manifest }) => named(manifest).length > 0)

describe('helper programs are executable in the published package', () => {
  it.each(published)('$dir names every program under bin/, and nothing else', (pkg) => {
    expect(named(pkg.manifest).sort()).toEqual(programs(pkg).sort())
  })

  it('covers the packages that carry helpers', () => {
    expect(withHelpers.map(({ dir }) => dir).sort()).toEqual(['android-agent', 'audiotap-helper', 'ios-agent'])
  })

  it.each(withHelpers)('$dir packs them as rwxr-xr-x', ({ dir, manifest }) => {
    const out = mkdtempSync(join(tmpdir(), 'tapflow-pack-'))
    try {
      execFileSync('pnpm', ['pack', '--pack-destination', out], { cwd: join(PKGS, dir), stdio: 'ignore' })
      const [tarball] = readdirSync(out)
      const packed = execFileSync('tar', ['-tvzf', join(out, tarball)], { encoding: 'utf8' })
        .split('\n')
        .filter((line) => line.startsWith('-rwxr-xr-x'))
        .map((line) => line.slice(line.indexOf('package/') + 'package/'.length))
      expect(packed.sort()).toEqual(named(manifest).sort())
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  }, 60_000)

  it('leaves no published package with a script that runs at install, which would be blocked', () => {
    const scripts = published.flatMap(({ dir, manifest }) =>
      ['preinstall', 'install', 'postinstall'].filter((name) => manifest.scripts?.[name]).map((name) => `${dir}: ${name}`))
    expect(scripts).toEqual([])
  })
})
