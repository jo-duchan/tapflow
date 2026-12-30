// The supported Node floor is stated in more than one place, and the copies drift.
//
// Before this guard existed the manifests said `>=20.12.0`, the docs said "≥ 20" (meaning 20.0.0),
// and `tapflow doctor` hardcoded `>= 20` — three answers to one question. The doctor copy is the
// dangerous one: it is what a user actually sees, so a stale value there prints a green check on a
// version the package manifest calls unsupported.
//
// Moving the numbers was not enough. The duplication is what produced the drift, so this pins the
// copies to each other: every published package agrees on the floor, and `doctor` enforces that
// same floor rather than a number someone typed next to it. The check itself is in agent-core, because the
// relay asks it too before it opens its database.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PKGS = join(ROOT, 'packages')

const manifests = () =>
  readdirSync(PKGS)
    .filter((d) => existsSync(join(PKGS, d, 'package.json')))
    .map((d) => ({ dir: d, pkg: JSON.parse(readFileSync(join(PKGS, d, 'package.json'), 'utf8')) }))

// Derived, not listed. A hardcoded list describes the day it was written — a package added later
// is exactly the one that would slip through.
const published = () => manifests().filter(({ pkg }) => !pkg.private)

describe('the Node floor is stated once and agreed on everywhere', () => {
  it('every published package declares engines.node', () => {
    const missing = published().filter(({ pkg }) => !pkg.engines?.node).map(({ dir }) => dir)
    // `tapflow` (the CLI) had none for its whole life — the package installed with `npm i -g`
    // announced no Node requirement to the people most likely to need one.
    expect(missing).toEqual([])
  })

  it('every published package declares the SAME floor', () => {
    const floors = [...new Set(published().map(({ pkg }) => pkg.engines.node))]
    expect(floors).toHaveLength(1)
  })

  it('the root declares the same floor as the packages', () => {
    const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    expect(root.engines.node).toBe(published()[0].pkg.engines.node)
  })

  // `^22.14.0 || >=23.6.0`: the two versions where Node-API 10 arrived, which is what the check compares.
  const floors = () => published()[0].pkg.engines.node.match(/\d+\.\d+/g)

  it('the message about an unsupported Node names every version the manifests declare', () => {
    const source = readFileSync(join(PKGS, 'agent-core', 'src', 'utils', 'nodeSupport.ts'), 'utf8')
    const message = source.match(/NODE_REQUIREMENT = '([^']+)'/)[1]
    expect(floors()).toHaveLength(2)
    expect(message.match(/\d+\.\d+/g)).toEqual(floors())
  })

  it('tapflow doctor uses that check and that message rather than numbers of its own', () => {
    const doctor = readFileSync(join(PKGS, 'cli', 'src', 'lib', 'doctor.ts'), 'utf8')
    const check = doctor.slice(doctor.indexOf('function checkNodeVersion'))
    const body = check.slice(0, check.indexOf('\n}'))
    expect(body).toContain('nodeCanOpenDatabase()')
    expect(body).toContain('NODE_REQUIREMENT')
    expect(body).not.toMatch(/\d{2}/)
  })

  it('the GitHub Action, which runs before the CLI is there to say it, gives the same message', () => {
    const source = readFileSync(join(PKGS, 'agent-core', 'src', 'utils', 'nodeSupport.ts'), 'utf8')
    const message = source.match(/NODE_REQUIREMENT = '([^']+)\.'/)[1]
    const action = readFileSync(join(ROOT, 'action.yml'), 'utf8')
    expect(action).toContain(message)
    expect(action.match(/napi\) >= (\d+)/)[1]).toBe(source.match(/MIN_NODE_API = (\d+)/)[1])
  })

  it('no README states a lower one', () => {
    const readmes = [join(ROOT, 'README.md'), join(ROOT, 'CONTRIBUTING.md'),
      ...published().map(({ dir }) => join(PKGS, dir, 'README.md')).filter(existsSync)]
    const stated = readmes.flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/Node\.js ≥ (\d+(?:\.\d+)?)/g)].map(([, version]) => version))
    expect(stated.length).toBeGreaterThan(5)
    expect([...new Set(stated)]).toEqual([floors()[0]])
  })

  it('CI runs the suites on the lowest version declared, not on the newest of its major', () => {
    const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')
    expect(ci).toContain(`node: ['${floors()[0]}.0', `)
  })
})
