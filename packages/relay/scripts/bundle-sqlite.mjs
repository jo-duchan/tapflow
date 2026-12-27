#!/usr/bin/env node
// Copies better-sqlite3 into `dist/vendor/`, so the published relay carries its database module instead of
// depending on the package.
//
// Why not a dependency: 12.x downloads its binary in an install script, which npm 12 and pnpm 10 block by default
// while the install still exits 0. 13.x ships the binaries but also a `binding.gyp`, and yarn 1, pnpm 9 and
// `npm ci` on npm 10 and 11 then compile it themselves, which fails without Python (WiseLibs/better-sqlite3#1516).
// Only what runs is copied, so no installer has a script or a `binding.gyp` to act on.
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const packageDir = join(import.meta.dirname, '..')
const source = dirname(createRequire(import.meta.url).resolve('better-sqlite3/package.json'))
const target = join(packageDir, 'dist', 'vendor', 'better-sqlite3')

// `package.json` stays: it makes Node read `lib/` as CommonJS inside this ESM package, and it names the version.
const PARTS = ['lib', 'prebuilds', 'package.json', 'LICENSE']

const binaries = readdirSync(join(source, 'prebuilds')).filter((name) => name.endsWith('.node'))
if (binaries.length === 0) throw new Error(`no prebuilt binaries in ${source}`)

rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
for (const part of PARTS) cpSync(join(source, part), join(target, part), { recursive: true })
