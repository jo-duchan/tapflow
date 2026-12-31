import { spawn } from 'child_process'
import { randomUUID } from 'crypto'
import fs from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { createLogger, downloadBuild, ValidationError } from '@tapflowio/agent-core'
import type { SimctlWrapper } from './SimctlWrapper.js'

const logger = createLogger('ios-agent')

/** What the relay sends with a build it can hand over itself: a download ticket, the upload's filename and its size. */
export interface RemoteBuild {
  buildTicket?: string
  buildName?: string
  buildBytes?: number
}

export interface BuildInstallerDeps {
  simctl: Pick<SimctlWrapper, 'uninstallApp' | 'installApp'>
  /** The relay a ticket is redeemed at, or null when the agent has none. Asked at each install. */
  relayUrl(): string | null
}

/** Puts a build on a simulator: fetches it from the relay when that is offered, extracts an archive, and replaces the app
 *  that is there. It keeps nothing between installs. */
export class BuildInstaller {
  constructor(private readonly deps: BuildInstallerDeps) {}

  /**
   * An archive (`.app.zip`, `.tar.gz`, `.tgz`) is extracted into a temporary directory and the `.app` in it installed;
   * anything else is given to `simctl` as it is. tar keeps the executable bits and symlinks, and macOS tar (libarchive)
   * refuses path traversal and writing through a symlink by default. The directory is cleaned up however this ends,
   * and a cleanup that fails does not change how it ended.
   */
  async install(
    udid: string,
    filePath: string,
    bundleId?: string | null,
    remote?: RemoteBuild,
  ): Promise<void> {
    const tmpDir = path.join(tmpdir(), `tapflow-install-${randomUUID()}`)
    fs.mkdirSync(tmpDir, { recursive: true })
    try {
      // **The relay's `filePath` is only usable when we share its filesystem**, which is false for a
      // relay in a container or on another host — and that is exactly what it looks like when it
      // fails: `unzip` answers `cannot find or open`, which this used to report as a bad archive.
      // A ticket means the relay can hand us the bytes instead, so take that whenever it is offered
      // and fall back only for a relay that predates it.
      //
      // The download keeps the upload's filename, because **the extension decides the branch
      // below** — a random temp name would send a zip straight to `simctl` unopened.
      let source = filePath
      const relayUrl = this.deps.relayUrl()
      if (remote?.buildTicket && relayUrl) {
        source = path.join(tmpDir, path.basename(remote.buildName ?? path.basename(filePath)))
        await downloadBuild({
          relayUrl,
          ticket: remote.buildTicket,
          destPath: source,
          expectedBytes: remote.buildBytes ?? 0,
        })
      }
      // **The uninstall waits until there is an app to put back.** It used to run first, and a network
      // transfer then sat in the gap: an expired ticket, a dropped link, a timeout or a short transfer
      // left the simulator with the old app gone and no new one, so a tester lost the build they were
      // using to an install that never had a chance of finishing. The extraction is in the gap's place
      // for the same reason: an archive that does not extract, or holds no usable `.app`, is refused
      // with the old app still there.
      const appPath = await this.appToInstall(source, tmpDir)
      if (bundleId) {
        await this.deps.simctl.uninstallApp(udid, bundleId).catch(() => { /* not installed: nothing to remove */ })
      }
      await this.deps.simctl.installApp(udid, appPath)
    } finally {
      // Async for the same reason as the extraction: a large .app is a lot of files to unlink.
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch((e: unknown) => {
        logger.warn(`could not delete ${tmpDir}: ${e instanceof Error ? e.message : String(e)}`)
      })
    }
  }

  /** What `simctl install` is given for a file this machine can open: the `.app` extracted from an archive into
   *  `tmpDir`, or the file itself. */
  private async appToInstall(filePath: string, tmpDir: string): Promise<string> {
    const lower = filePath.toLowerCase()
    const isTar = lower.endsWith('.tar.gz') || lower.endsWith('.tgz')
    const isZip = lower.endsWith('.zip')
    if (!isTar && !isZip) return filePath

    // A subdirectory of the caller's, which owns the cleanup: a downloaded archive already sits in
    // `tmpDir`, and extracting beside it would put the two in one listing.
    const outDir = path.join(tmpDir, 'x')
    fs.mkdirSync(outDir, { recursive: true })
    // **Not `spawnSync`.** It held the event loop for as long as the extraction ran, which on a large build
    // or a busy Mac was long enough for the relay's heartbeat to end this agent's connection — and every
    // other session on the Mac froze with it.
    const result = isTar
      ? await runExtractor('tar', ['-xzf', filePath, '-C', outDir])
      : await runExtractor('unzip', ['-q', '-o', filePath, '-d', outDir])
    // Before the result is judged: a refused archive can leave such folders too, and they have to be deleted.
    // A failure here is only logged, so that it does not replace what the tool or `simctl` says about the build.
    await makeFoldersWritable(outDir).catch((e: unknown) => {
      logger.warn(`could not make the folders of ${path.basename(filePath)} writable: ${e instanceof Error ? e.message : String(e)}`)
    })
    // The tool failing to run (missing: ENOENT) is told apart from an archive it refused.
    if (result.error) {
      const code = (result.error as NodeJS.ErrnoException).code ?? result.error.message
      throw new Error(`archive extraction failed to run (${isTar ? 'tar' : 'unzip'}: ${code})`)
    }
    if (result.status !== 0) {
      // **The tool's own words go in the message.** This used to name a likely cause and throw the
      // evidence away, so a build that was fine read as corrupt — `unzip` had said
      // `cannot find or open`, which names a missing file rather than a bad archive, and nobody
      // could see it. Trimmed because the whole thing reaches a browser toast.
      const detail = result.stderr.trim().split('\n')[0]?.slice(0, 300)
      throw new ValidationError(
        (isTar
          ? 'Could not extract the .tar.gz. Upload a simulator .tar.gz with no path escapes or symlinks.'
          : 'Could not extract the .app.zip. Upload a simulator .app.zip.')
        + (detail ? ` (${isTar ? 'tar' : 'unzip'}: ${detail})` : ''),
      )
    }

    // `lstat`, not `stat`: a top-level `Foo.app` that is a symlink would hand `simctl` a folder outside the extraction.
    // The relay refuses links in uploads, and this holds for builds stored before it did (GHSA-qf34).
    const entries = fs.readdirSync(outDir)
    const appDir = entries.find(e => e.endsWith('.app') && fs.lstatSync(path.join(outDir, e)).isDirectory())
    if (!appDir) {
      throw new ValidationError('No .app directory found in the archive. Upload a .app.zip or .tar.gz that contains a .app directory.')
    }

    return path.join(outDir, appDir)
  }
}

/**
 * Gives the owner back full access to every folder in `dir`. An archive keeps the permissions its app was built with, and
 * a folder without write permission that holds anything makes `simctl install` fail with `Permission denied` (iOS 26.5),
 * and the deletion afterwards with EACCES. Links are not followed: what they point to is not part of the build.
 */
async function makeFoldersWritable(dir: string): Promise<void> {
  const { mode } = await fs.promises.stat(dir)
  if ((mode & 0o700) !== 0o700) await fs.promises.chmod(dir, (mode & 0o777) | 0o700)
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await makeFoldersWritable(path.join(dir, entry.name))
  }
}

/**
 * Runs an archive tool without blocking, in the shape `spawnSync` returned: a spawn failure (the tool is
 * missing) in `error`, otherwise the exit `status` and what it wrote to stderr. stdout is discarded — the
 * tools run quiet, and nothing reads it.
 */
function runExtractor(cmd: string, args: string[]): Promise<{ error?: Error; status: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    // Decoded by the stream, not per chunk: a chunk boundary inside a multibyte character (a Korean file
    // name in unzip's message) would otherwise turn into replacement characters.
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => { if (stderr.length < 64 * 1024) stderr += chunk })
    child.once('error', (error) => resolve({ error, status: null, stderr }))
    child.once('close', (status) => resolve({ status, stderr }))
  })
}
