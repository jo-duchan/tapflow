import { spawn } from 'child_process'
import fs from 'fs'
import https from 'https'
import os from 'os'
import path from 'path'

export const RATHOLE_VERSION = 'v0.5.0'

const CACHE_DIR = path.join(os.homedir(), '.tapflow', 'bin')

export type RatholePlatform = 'darwin' | 'linux'
export type RatholeArch = 'x64' | 'arm64'

export function resolveRatholeTarget(platform: string, arch: string): { platform: RatholePlatform; arch: RatholeArch } {
  if (platform !== 'darwin' && platform !== 'linux') {
    throw new Error(`rathole tunnel is only supported on macOS and Linux (got "${platform}")`)
  }
  if (arch === 'arm64' || arch === 'aarch64') {
    return { platform, arch: 'arm64' }
  }
  if (arch === 'x64' || arch === 'x86_64' || arch === 'amd64') {
    return { platform, arch: 'x64' }
  }
  throw new Error(`Unsupported architecture "${arch}" for rathole on ${platform} (supported: x64/x86_64, arm64/aarch64)`)
}

export function cachedBinaryPath(platform: string, arch: string): string {
  const target = resolveRatholeTarget(platform, arch)
  const a = target.platform === 'linux'
    ? (target.arch === 'arm64' ? 'aarch64' : 'x86_64')
    : target.arch
  return path.join(CACHE_DIR, `rathole-${target.platform}-${a}`)
}

export function releaseUrl(platform: string, arch: string): string {
  const target = resolveRatholeTarget(platform, arch)
  const base = `https://github.com/rathole-org/rathole/releases/download/${RATHOLE_VERSION}`
  if (target.platform === 'darwin') {
    // v0.5.0 has no aarch64-apple-darwin build — use x86_64 on Apple silicon via Rosetta 2.
    return `${base}/rathole-x86_64-apple-darwin.zip`
  }
  // rathole v0.5.0 ships gnu for Linux x86_64 and musl for Linux aarch64.
  const a = target.arch === 'arm64' ? 'aarch64' : 'x86_64'
  const suffix = target.arch === 'arm64' ? 'unknown-linux-musl' : 'unknown-linux-gnu'
  return `${base}/rathole-${a}-${suffix}.zip`
}

function fetchZip(url: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const follow = (u: string, redirectCount = 0) => {
      if (redirectCount > 5) { reject(new Error('Too many redirects')); return }
      https.get(u, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume() // 이전 response body 소비 (socket hang 방지)
          follow(res.headers.location, redirectCount + 1)
          return
        }
        if (res.statusCode !== 200) {
          res.resume()
          reject(new Error(`Failed to download rathole: HTTP ${res.statusCode}`))
          return
        }
        const total = parseInt(res.headers['content-length'] ?? '0', 10)
        let downloaded = 0
        process.stdout.write(`  Downloading rathole (0%)`)
        res.on('data', (chunk: Buffer) => {
          downloaded += chunk.length
          if (total > 0) {
            const pct = Math.floor((downloaded / total) * 100)
            process.stdout.write(`\r  Downloading rathole (${pct}%)`)
          }
        })
        const ws = fs.createWriteStream(dest)
        res.pipe(ws)
        ws.on('finish', () => {
          process.stdout.write('\r  Downloading rathole (100%)\n')
          resolve()
        })
        ws.on('error', reject)
        res.on('error', reject)
      }).on('error', reject)
    }
    follow(url)
  })
}

export function extractZip(zipPath: string, outPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const outDir = path.dirname(outPath)
    fs.mkdirSync(outDir, { recursive: true })
    const proc = spawn('unzip', ['-o', '-j', zipPath, 'rathole', '-d', outDir])
    let stderr = ''
    let settled = false
    proc.stderr?.on('data', (d: Buffer) => { stderr += d.toString() })
    proc.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return
      settled = true
      reject(
        err.code === 'ENOENT'
          ? new Error('unzip is required to extract rathole (install unzip and retry)')
          : err,
      )
    })
    proc.on('exit', (code) => {
      if (settled) return
      settled = true
      if (code !== 0) {
        reject(new Error(`unzip failed (code ${code}): ${stderr}`))
        return
      }
      // unzip extracts as 'rathole', rename to target path
      const extracted = path.join(outDir, 'rathole')
      if (extracted !== outPath) {
        fs.renameSync(extracted, outPath)
      }
      fs.chmodSync(outPath, 0o755)
      resolve(outPath)
    })
  })
}

export async function downloadBinary(platform: string, arch: string): Promise<string> {
  const dest = cachedBinaryPath(platform, arch)
  if (fs.existsSync(dest)) return dest

  fs.mkdirSync(path.dirname(dest), { recursive: true })

  const url = releaseUrl(platform, arch)
  const zipPath = `${dest}.zip`

  try {
    await fetchZip(url, zipPath)
    await extractZip(zipPath, dest)
  } finally {
    try { fs.unlinkSync(zipPath) } catch { /* already gone */ }
  }

  return dest
}
