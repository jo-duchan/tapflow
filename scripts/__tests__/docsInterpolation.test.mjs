// VitePress hands a page to Vue, which evaluates `{{ }}` anywhere but a fenced block, inline code included. A GitHub
// Actions expression in a sentence then throws while the page renders: `docs:build` passes and the page is blank.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const DOCS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs')

/** Lines with a `{{` that Vue would evaluate: outside a fence, and not in an element marked `v-pre`. */
function evaluated(source) {
  let fence = null
  return source.split('\n').flatMap((line, i) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (mark?.startsWith(fence)) fence = null
      return []
    }
    if (mark) { fence = mark; return [] }
    return line.replace(/<code v-pre>.*?<\/code>/g, '').includes('{{') ? [i + 1] : []
  })
}

describe('docs text holds no {{ }} that Vue would evaluate', () => {
  it('tells one from a fenced block and from v-pre', () => {
    expect(evaluated('```yaml\n${{ a }}\n```\n`${{ b }}`\n<code v-pre>${{ c }}</code>\n   ```\n   {{ d }}\n   ```\n{{ e }}')).toEqual([4, 9])
  })

  it('every page', () => {
    const pages = readdirSync(DOCS, { recursive: true }).filter((f) => f.endsWith('.md') && !/(^|\/)(\.vitepress|node_modules)\//.test(f) && !/(^|\/)(AGENTS|CLAUDE)\.md$/.test(f))
    expect(pages.length).toBeGreaterThan(80)
    expect(pages.flatMap((f) => evaluated(readFileSync(join(DOCS, f), 'utf8')).map((n) => `${f}:${n}`))).toEqual([])
  })
})
