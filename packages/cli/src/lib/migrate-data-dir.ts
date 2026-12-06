import fs from 'fs'
import path from 'path'

// Local (not imported from @tapflowio/relay, whose import runs a config-load side effect) so this stays a pure fs op; mirrors relay's lib/dataDir.ts.
const LEGACY_DATA_DIR = '.tapflow-data'
const UNIFIED_DATA_DIR = path.join('.tapflow', 'data')
// config.json stores dataDir with a forward slash regardless of platform (it is a portable config value).
const UNIFIED_CONFIG_VALUE = '.tapflow/data'

export type MigrateDataDirResult =
  | { status: 'migrated'; from: string; to: string; configUpdated: boolean; gitignoreUpdated: boolean; warnings?: string[] }
  | { status: 'noop-no-legacy' } // nothing to migrate
  | { status: 'noop-already' } // legacy gone, unified dir present
  | { status: 'conflict'; legacy: string; target: string } // both exist — needs manual reconciliation
  | { status: 'exdev'; from: string; to: string; configPath: string; configRestored: boolean; previousDataDir?: string } // cross-filesystem — needs a manual move
  // The config pins the old path and could not be rewritten. Checked first, so nothing has moved.
  | { status: 'config-unwritable'; configPath: string; detail: string }
  // The move itself failed for another reason (Windows' open handles, permissions). Nothing moved.
  | { status: 'rename-failed'; from: string; to: string; detail: string; configPath: string; configRestored: boolean; previousDataDir?: string }

// One-shot atomic-rename move of legacy .tapflow-data/ → .tapflow/data/, also repointing config.json and .gitignore. Idempotent; never destroys data.
export function migrateDataDir(cwd: string): MigrateDataDirResult {
  const legacy = path.join(cwd, LEGACY_DATA_DIR)
  const target = path.join(cwd, UNIFIED_DATA_DIR)
  const legacyExists = fs.existsSync(legacy)
  const targetExists = fs.existsSync(target)

  if (!legacyExists) return { status: targetExists ? 'noop-already' : 'noop-no-legacy' }
  if (targetExists) return { status: 'conflict', legacy, target }

  // **The config is rewritten before the move, and put back if the move fails.** It used to be the
  // other way round, with the write unguarded: a config that could not be written left the data moved
  // and the config still naming the old path, with a stack trace as the only report — and the next
  // start created an empty `.tapflow-data/` there. Written first, a config that cannot be written stops
  // the command before anything has moved.
  const configPath = path.join(cwd, 'tapflow.config.json')
  let repointed: { original: string; previousDataDir: string } | null
  let warnings: string[]
  try {
    const check = repointConfig(configPath, legacy)
    repointed = check.repointed
    warnings = collectEnvDataDirWarnings(legacy)
    if (check.warning) warnings.unshift(check.warning)
  } catch (err) {
    return { status: 'config-unwritable', configPath, detail: err instanceof Error ? err.message : String(err) }
  }

  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.renameSync(legacy, target) // atomic within a filesystem
  } catch (err) {
    const configRestored = repointed === null || restoreConfig(configPath, repointed.original)
    const previousDataDir = repointed?.previousDataDir
    if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
      return { status: 'exdev', from: legacy, to: target, configPath, configRestored, ...(previousDataDir ? { previousDataDir } : {}) }
    }
    return {
      status: 'rename-failed', from: legacy, to: target, configPath, configRestored,
      ...(previousDataDir ? { previousDataDir } : {}),
      detail: err instanceof Error ? err.message : String(err),
    }
  }

  const gitignoreUpdated = ensureGitignore(cwd)
  return {
    status: 'migrated',
    from: legacy,
    to: target,
    configUpdated: repointed !== null,
    gitignoreUpdated,
    ...(warnings.length > 0 ? { warnings } : {}),
  }
}

// Mirrors resolveFromConfig in @tapflowio/relay (lib/config.ts): relative values resolve from the config file's directory.
function resolveFromConfig(raw: string, configPath: string): string {
  return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(path.dirname(configPath), raw)
}

function sameResolvedPath(a: string, b: string): boolean {
  const normA = path.resolve(a)
  const normB = path.resolve(b)
  if (normA === normB) return true
  if (process.platform !== 'win32' || normA.toLowerCase() !== normB.toLowerCase()) return false
  // Windows can enable per-directory case sensitivity, so case-only mismatches are equal
  // only when both resolve to the exact same filesystem entry (device + inode).
  try {
    const statA = fs.statSync(normA, { bigint: true })
    const statB = fs.statSync(normB, { bigint: true })
    return statA.ino !== 0n && statA.dev === statB.dev && statA.ino === statB.ino
  } catch {
    return false
  }
}

function realpathOrNull(target: string): string | null {
  try {
    return fs.realpathSync(target)
  } catch {
    return null
  }
}

function pointsToLegacyTarget(resolved: string, legacyPath: string): { lexicalOrParent: boolean; samePhysicalTarget: boolean } {
  const legacyResolved = path.resolve(legacyPath)
  if (sameResolvedPath(resolved, legacyResolved)) {
    return { lexicalOrParent: true, samePhysicalTarget: true }
  }

  // Handle alternate symlinked spellings of the install dir (e.g. /var vs /private/var on macOS)
  // only when the final path segment still names `.tapflow-data` itself rather than a custom alias.
  const configuredDirReal = realpathOrNull(path.dirname(resolved))
  const legacyDirReal = realpathOrNull(path.dirname(legacyResolved))
  if (
    configuredDirReal !== null
    && legacyDirReal !== null
    && sameResolvedPath(configuredDirReal, legacyDirReal)
    && sameResolvedPath(path.join(configuredDirReal, path.basename(resolved)), path.join(legacyDirReal, LEGACY_DATA_DIR))
  ) {
    return { lexicalOrParent: true, samePhysicalTarget: true }
  }

  const resolvedReal = realpathOrNull(resolved)
  const legacyReal = realpathOrNull(legacyResolved)
  if (resolvedReal !== null && legacyReal !== null && sameResolvedPath(resolvedReal, legacyReal)) {
    return { lexicalOrParent: false, samePhysicalTarget: true }
  }

  return { lexicalOrParent: false, samePhysicalTarget: false }
}

function collectEnvDataDirWarnings(legacyPath: string): string[] {
  const raw = process.env.TAPFLOW_DATA_DIR?.trim()
  if (!raw) return []
  const resolved = path.resolve(raw)
  const match = pointsToLegacyTarget(resolved, legacyPath)
  if (!match.samePhysicalTarget) return []
  return [`TAPFLOW_DATA_DIR (${raw}) still resolves to the moved ${LEGACY_DATA_DIR}/ directory; update or unset it before starting the relay.`]
}

// Rewrite config.json local.dataDir when it resolves directly to the legacy default (.tapflow-data);
// values that cannot be resolved or point elsewhere stay untouched, while indirect aliases to the moved dir trigger a warning.
// Returns the bytes it replaced, so a failed move can put them back; null when nothing was rewritten.
// A write that fails throws — the caller stops before anything moves.
function repointConfig(
  configPath: string,
  legacyPath: string,
): { repointed: { original: string; previousDataDir: string } | null; warning?: string } {
  let raw: string
  try {
    raw = fs.readFileSync(configPath, 'utf-8')
  } catch {
    return { repointed: null }
  }
  let cfg: { local?: { dataDir?: unknown } }
  try {
    cfg = JSON.parse(raw)
  } catch {
    return { repointed: null }
  }
  const rawDataDir = cfg.local?.dataDir
  if (typeof rawDataDir !== 'string' || rawDataDir.trim() === '') return { repointed: null }

  const resolved = resolveFromConfig(rawDataDir, configPath)
  const match = pointsToLegacyTarget(resolved, legacyPath)
  if (!match.lexicalOrParent) {
    if (match.samePhysicalTarget) {
      return {
        repointed: null,
        warning: `local.dataDir (${rawDataDir}) in tapflow.config.json resolves to the moved ${LEGACY_DATA_DIR}/ directory; update it to ${UNIFIED_CONFIG_VALUE}.`,
      }
    }
    return { repointed: null }
  }

  cfg.local!.dataDir = UNIFIED_CONFIG_VALUE
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2) + '\n', 'utf-8')
  return { repointed: { original: raw, previousDataDir: rawDataDir } }
}

function restoreConfig(configPath: string, original: string): boolean {
  try {
    fs.writeFileSync(configPath, original, 'utf-8')
    return true
  } catch {
    return false
  }
}

// Best-effort: keep moved secrets (.env, jwt-secret) out of git — append the runtime paths to an existing .gitignore, or create one inside a git repo.
function ensureGitignore(cwd: string): boolean {
  const gitignorePath = path.join(cwd, '.gitignore')
  const entries = ['.tapflow/data/', '.tapflow/artifacts/']
  let content: string
  try {
    content = fs.readFileSync(gitignorePath, 'utf-8')
  } catch {
    if (!isInsideGitRepo(cwd)) return false // not a git repo → nothing tracked here to protect
    try {
      fs.writeFileSync(gitignorePath, `# tapflow runtime data\n${entries.join('\n')}\n`, 'utf-8')
      return true
    } catch {
      return false
    }
  }
  const present = new Set(content.split('\n').map((l) => l.trim()))
  // Treat a `**/`-prefixed glob (how the monorepo root ignores these) as already covering the entry.
  const needed = entries.filter((e) => !present.has(e) && !present.has(`**/${e}`))
  if (needed.length === 0) return false
  try {
    const separator = content.endsWith('\n') || content === '' ? '' : '\n'
    fs.appendFileSync(gitignorePath, `${separator}${needed.join('\n')}\n`, 'utf-8')
    return true
  } catch {
    return false
  }
}

function isInsideGitRepo(dir: string): boolean {
  let current = dir
  while (true) {
    if (fs.existsSync(path.join(current, '.git'))) return true
    const parent = path.dirname(current)
    if (parent === current) return false
    current = parent
  }
}
