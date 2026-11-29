#!/usr/bin/env node
// Screenshots of built docs pages in headless Chromium, so a page is looked at and not only built.
// `pnpm docs:build` passing said nothing about a mermaid label cut off at the bottom of its box, or an
// aside sitting apart from its list item; both shipped to review and were caught by eye.
//
//   node .claude/skills/write-docs/scripts/render-check.mjs <out-dir> <path>...
//   e.g. … /tmp/shots get-started/introduction ko/get-started/introduction 'troubleshooting#adb-not-found'
//
// Run after `pnpm docs:build`. It starts its own `vitepress preview` on a free port every run: a preview
// server left running from an earlier build keeps the old file list, and the new hashed chunks 404 —
// diagrams then silently do not render. Each path prints where the browser ended up (a moved fragment is
// forwarded by the theme) and writes <out-dir>/<path>.png, full page, at 1280 px wide.
//
// Chromium: $CHROME_PATH, else Playwright's cache, else an installed Google Chrome.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const [outDir, ...paths] = process.argv.slice(2)
if (!outDir || paths.length === 0) {
  console.error('usage: render-check.mjs <out-dir> <path>...')
  process.exit(2)
}

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  for (const cache of [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!existsSync(cache)) continue
    for (const dir of readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()) {
      for (const app of ['chrome-mac-arm64', 'chrome-mac', 'chrome-mac-x64']) {
        const bin = join(cache, dir, app, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
        if (existsSync(bin)) return bin
      }
      const linux = join(cache, dir, 'chrome-linux/chrome')
      if (existsSync(linux)) return linux
    }
  }
  for (const bin of ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']) {
    if (existsSync(bin)) return bin
  }
  throw new Error('no Chromium found: set CHROME_PATH')
}

const freePort = () => new Promise((res) => {
  const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => res(port)) })
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Rejects after `ms`, so a dead browser fails the run instead of hanging it. */
const within = (what, promise, ms = 20000) => {
  let timer
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out: ${what}`)), ms) })
  // Cleared once settled: a pending timer would keep node alive for up to `ms` after the last screenshot.
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

async function until(what, check, tries = 200, every = 100) {
  for (let i = 0; i < tries; i++) {
    const v = await check().catch(() => undefined)
    if (v) return v
    await sleep(every)
  }
  throw new Error(`timed out waiting for ${what}`)
}

// The checkout this script sits in, not the shell's cwd: run from a worktree, it must shoot that worktree's build.
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', cwd: import.meta.dirname }).trim()
const docs = join(root, 'docs')
if (!existsSync(join(docs, '.vitepress/dist/index.html'))) {
  console.error('docs/.vitepress/dist is missing: run `pnpm docs:build` first')
  process.exit(2)
}
mkdirSync(outDir, { recursive: true })

// Before anything is started, so a missing browser leaves no preview server behind.
const chromePath = findChrome()
const sitePort = await freePort()
const server = spawn(join(docs, 'node_modules/.bin/vitepress'), ['preview', '--port', String(sitePort)], { cwd: docs, stdio: 'ignore' })
const debugPort = await freePort()
const profile = mkdtempSync(join(tmpdir(), 'render-check-'))
const chrome = spawn(chromePath, ['--headless', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })

try {
  const base = `http://localhost:${sitePort}`
  await until('the preview server', async () => (await fetch(base)).ok)
  const pageTarget = await until('Chromium', async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find((t) => t.type === 'page'))
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
  await within('the DevTools socket', new Promise((r) => { ws.onopen = r }))
  let id = 0
  const pending = new Map()
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) pending.get(d.id)?.(d) }
  const send = (method, params = {}) => within(method, new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) }))
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value

  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
  for (const p of paths) {
    await send('Page.navigate', { url: `${base}/${p.replace(/^\//, '')}` })
    // Settled: the app has hydrated (SSR HTML is there before the scripts run), and where the page is and
    // how tall it is read the same five times in a row, so a forward or a late diagram has finished.
    let last = ''
    let same = 0
    await until(`${p} to settle`, async () => {
      const now = await evaluate(`document.querySelector('#app')?.__vue_app__ ? location.pathname + decodeURIComponent(location.hash) + '|' + document.body.scrollHeight : ''`)
      same = now && now === last ? same + 1 : 0
      last = now
      return same >= 5
    })
    const height = await evaluate('document.body.scrollHeight')
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1280, height, scale: 1 } })
    const file = join(outDir, `${p.replace(/^\//, '').replace(/[/#]/g, '_')}.png`)
    writeFileSync(file, Buffer.from(shot.result.data, 'base64'))
    console.log(`${p} → ${last.split('|')[0]}  ${file}`)
  }
  ws.close()
} finally {
  chrome.kill()
  server.kill()
  rmSync(profile, { recursive: true, force: true })
}
