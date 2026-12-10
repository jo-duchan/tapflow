// `::: aside` is a container tapflow adds (docs/.vitepress/config.ts), not one VitePress ships. Without the
// plugin, or with a misspelt name, markdown-it prints the `:::` lines as text and the build stays green, so the
// docs would show literal colons with nothing to say why. Both halves are checked here: the configured
// renderer turns `::: aside` into the styled div, and every container a page opens is one something renders.
//
// Mutations run by hand before commit: registering the container as 'asidex' in config.ts → the first test red;
// `::: aside` → `::: note` in docs/ko/get-started/introduction.md (indented under a list item) → the second red,
// naming the file. An opener may be indented (under a list item it is) or quoted (`> ::: tip`). The name is
// the whole first word, as markdown-it-container compares it, so `::: aside!` is unknown rather than `aside`.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import config from '../../docs/.vitepress/config.ts'

const docs = join(import.meta.dirname, '../../docs')
// vitepress is a dependency of docs/, not of the root, so resolve it from there.
const { createMarkdownRenderer } = await import(pathToFileURL(createRequire(join(docs, 'package.json')).resolve('vitepress')).href)
// VitePress's own containers (tip … details, code-group, raw, v-pre), plus ours.
const KNOWN = new Set(['tip', 'info', 'warning', 'danger', 'details', 'code-group', 'raw', 'v-pre', 'aside'])

function pages(dir) {
  return readdirSync(dir).flatMap((e) => {
    if (e === 'node_modules' || e === 'dist' || e === 'cache') return []
    const p = join(dir, e)
    return statSync(p).isDirectory() ? pages(p) : p.endsWith('.md') ? [p] : []
  })
}

describe('docs containers', () => {
  it('renders ::: aside as the styled div with the site config', async () => {
    const md = await createMarkdownRenderer(docs, config.markdown, '/')
    const html = md.render('::: aside\nA **side** note.\n:::\n')
    expect(html).toContain('<div class="aside">')
    expect(html).not.toContain(':::')
  })

  it('opens only containers that something renders', () => {
    const files = pages(docs)
    expect(files.length).toBeGreaterThanOrEqual(100)
    const unknown = files.flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/^[ \t>]*:{3,}[ \t]*(\S+)/gm)]
        .filter((m) => !KNOWN.has(m[1]))
        .map((m) => `${relative(docs, f)}: ::: ${m[1]}`))
    expect(unknown).toEqual([])
  })
})
