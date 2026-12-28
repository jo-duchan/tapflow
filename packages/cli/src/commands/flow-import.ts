import fs from 'fs'
import path from 'path'
import {
  convertMaestroFlow,
  isMaestroFlowFile,
  isEnvName,
  flowToYaml,
  type MaestroImport,
} from '@tapflowio/flow-runner'
import { BOLD, DIM, GREEN, R, RED, YELLOW } from '../lib/print.js'
import { CODE_FORMATS, agentUsage, collectSpecUnits, runAgentUnits, sourceHash, unitFlowName, type AgentDeps, type AgentUnit } from './flow-import-agent.js'

export interface FlowImportOptions {
  /** The source format. Only `maestro` today. cac hands an option given twice as a list. */
  from?: string | string[]
  /** Where converted flows go. Defaults to `.tapflow/flows`, where `flow run`'s examples read them from. cac reads a
   *  value that looks like a number (`007`, or an empty one) as one, so the CLI passes the raw text when it can. */
  out?: string | string[] | number
  /** `KEY=VALUE`, repeatable. cac hands one occurrence as a string and several as an array. */
  env?: string | string[]
  overwrite?: boolean
  /** `--agent '<command>'`: the person's own AI agent CLI, run once per unit the conversion could not finish. */
  agent?: string | string[] | number | boolean
  /** With `--agent`, the device and the build each unit is captured and gated on, as `flow run` reads them. */
  device?: string | string[] | number
  build?: string | string[] | number
  /** With `--agent`, the relay and token the device wait and the gates use, as `flow run` takes them. */
  relay?: string | string[] | number
  token?: string | string[] | number
  /** Minutes one agent run may take (default 20). */
  agentTimeout?: string | string[] | number
  /** At most this many units run. */
  limit?: string | string[] | number
  /** Runs without asking first; CI passes it. */
  yes?: boolean
}

const FORMATS = ['maestro'] as const
export const DEFAULT_IMPORT_OUT = '.tapflow/flows'
/**
 * Where reports go: beside the flows but not among them, so `flow run .tapflow/flows` never reads one. A team decides
 * whether to commit them; a committed report is the checklist for filling its gaps, reviewed in a PR.
 */
export const IMPORT_REPORT_DIR = '.tapflow/import'
// The first line `flowToYaml` writes above an imported flow, or the one `--agent` writes above a flow it gated. A file
// that starts with either is this command's output, not a Maestro source, even when an input directory holds it
// (`flow import .`).
const IMPORTED_MARK = /^# (?:Converted from .* by `tapflow flow import |Finished from .* by tapflow flow import --agent$)/
/** The first line of a flow an agent finished and tapflow's own replay passed. */
export const finishedHeader = (source: string): string => `# Finished from ${source} by tapflow flow import --agent`

// 0 = every report is complete · 1 = at least one has a gap · 2 = a usage error, or the import stopped before or while
// writing (an input missing, an output that collides or would replace a source, a failed write).
const EXIT_INCOMPLETE = 1
const EXIT_USAGE = 2

/**
 * `tapflow flow import --from maestro` (#1094). Every entry flow gets a report, and a flow file only when its report has
 * no gap: a partial flow could pass without the assertions it lost. The report names no tool, so a later source, or
 * an AI agent filling the gaps over MCP, reads the same thing.
 */
export async function cmdFlowImport(inputs: string[], opts: FlowImportOptions, cwd = process.cwd(), deps: Partial<AgentDeps> = {}): Promise<number> {
  // cac hands an option given twice over as a list, which would read as one value joined with a comma.
  const repeated = (['from', 'out', 'agent', 'device', 'build', 'relay', 'token', 'agentTimeout', 'limit'] as const).filter((k) => Array.isArray(opts[k]))
  if (repeated.length > 0) {
    console.error(`flow import takes ${repeated.map((k) => `--${k === 'agentTimeout' ? 'agent-timeout' : k}`).join(' and ')} once`)
    return EXIT_USAGE
  }
  const codeFormat = typeof opts.from === 'string' && (CODE_FORMATS as readonly string[]).includes(opts.from)
  if (codeFormat && opts.agent === undefined) {
    console.error(`flow import --from ${String(opts.from)} has nothing to convert without an agent; pass --agent '<command>' with --device and --build`)
    return EXIT_USAGE
  }
  if (!codeFormat && (typeof opts.from !== 'string' || !(FORMATS as readonly string[]).includes(opts.from))) {
    console.error(`flow import needs --from <format> (supported: ${FORMATS.join(', ')})`)
    return EXIT_USAGE
  }
  const agent = agentUsage(opts, deps.platform ?? process.platform)
  if (typeof agent === 'string') {
    console.error(agent)
    return EXIT_USAGE
  }
  if (inputs.length === 0) {
    console.error(codeFormat ? `flow import needs at least one ${String(opts.from)} test file or directory` : 'flow import needs at least one Maestro flow file or directory')
    return EXIT_USAGE
  }

  // Always relative, `../` included, so a report a team commits names no one's home directory.
  // With `/` on every platform, so a report reads the same wherever it was written.
  const display = (p: string): string => {
    const rel = path.relative(cwd, p)
    return (rel === '' || path.isAbsolute(rel) ? p : rel).split(path.sep).join('/')
  }

  if (codeFormat && agent !== undefined) {
    // Nothing is converted, so there is no `${KEY}` to fill in.
    if (opts.env !== undefined) {
      console.error('--env applies to --from maestro only')
      return EXIT_USAGE
    }
    const out = resolveOut(opts, cwd)
    if (typeof out === 'number') return out
    let units: AgentUnit[]
    try {
      units = collectSpecUnits(inputs, String(opts.from), out, cwd, display)
    } catch (e) {
      console.error(`✗ ${(e as Error).message}`)
      return EXIT_USAGE
    }
    // `--out e2e` and `--out .tapflow/flows/e2e` share their unit paths, as they share report paths for Maestro: a flow
    // an earlier import finished under the other one is refused, before any unit is resumed or run.
    for (const u of units) {
      const rel = path.relative(out.outDir, u.outDir)
      const twin = within(out.flowsDir, out.outDir) ? path.join(cwd, out.reportKey, rel) : path.join(out.flowsDir, out.reportKey, rel)
      if (twin === u.outDir || !fs.existsSync(twin)) continue
      const named = unitFlowName(u)
      const taken = fs.readdirSync(twin).find((n) => named.test(n) && importedFrom(path.join(twin, n), u.source))
      if (taken !== undefined) {
        console.error(`✗ ${display(path.join(twin, taken))} was finished from ${u.source} with the same unit, ${u.id}; import to the same --out as before, or move it`)
        return EXIT_USAGE
      }
    }
    return runAgentUnits(units, { ...agent, cwd, overwrite: opts.overwrite === true, display }, deps)
  }

  let env: Record<string, string>
  let files: string[]
  let base: string
  try {
    env = parseEnvPairs(opts.env)
    ;({ files, base } = collectFlowFiles(inputs.map((i) => path.resolve(cwd, i)), inputs))
  } catch (e) {
    console.error(`✗ ${(e as Error).message}`)
    return EXIT_USAGE
  }
  if (files.length === 0) {
    console.error('✗ no Maestro flow files found (a directory contributes the .yaml files directly in it, not config.yaml)')
    return EXIT_USAGE
  }

  const out = resolveOut(opts, cwd)
  if (typeof out === 'number') return out
  const { outDir, reportDir, flowsDir, reportKey } = out
  // Every Maestro file the import reads, subflows included, and every one under an input directory: a subflow a
  // refused `runFlow` never opened is still a source. By identity rather than by path, since on a case-insensitive
  // disk or through a symlink two different paths name one file.
  const sources = new Set<string>()
  for (const input of inputs) addTree(path.resolve(cwd, input), sources)
  const readFile = (file: string): string => {
    const abs = path.resolve(cwd, file)
    const id = identity(abs)
    if (id !== undefined) sources.add(id)
    try {
      return fs.readFileSync(abs, 'utf-8')
    } catch (e) {
      // Node's message carries the absolute path; a report that may be committed names the file as the import does.
      throw new Error(`${(e as NodeJS.ErrnoException).code ?? 'cannot read'}: ${display(abs)}`)
    }
  }

  // A flow on another drive has no path relative to the working directory, and a report must not name it absolutely.
  if (files.some((f) => path.isAbsolute(path.relative(cwd, f)))) {
    console.error('✗ a flow on another drive than the working directory cannot be imported; run the import from that drive')
    return EXIT_USAGE
  }

  const planned: Planned[] = files.map((file) => {
    const rel = path.relative(base, file)
    return {
      source: file,
      result: convertMaestroFlow(display(file), { env, readFile, root: cwd }),
      output: path.join(outDir, rel),
      report: path.join(reportDir, reportKey, `${rel.replace(/\.ya?ml$/i, '')}.report.json`),
    }
  })

  // `--out e2e` and `--out .tapflow/flows/e2e` share their report paths. A flow an import wrote under the other one
  // would be left without its report, so that is refused, as is a flow written among the reports.
  for (const p of planned) {
    const rel = path.relative(outDir, p.output)
    const twin = within(flowsDir, outDir) ? path.join(cwd, reportKey, rel) : path.join(flowsDir, reportKey, rel)
    if (twin !== p.output && fs.existsSync(twin) && isImported(twin)) {
      console.error(`✗ ${display(twin)} was imported with the same report path, ${display(p.report)}; import to the same --out as before, or move it`)
      return EXIT_USAGE
    }
    if (within(fold(reportDir), fold(p.output))) {
      console.error(`✗ ${display(p.output)} would be written among the reports in ${IMPORT_REPORT_DIR}; pass another --out`)
      return EXIT_USAGE
    }
    // Each file, not only the two directories: a link below them (`.tapflow/import/e2e`), or the file itself as a
    // link, would carry the write out of the working directory.
    const astray = [p.report, p.output].find((f) => !insideReally(cwd, f))
    if (astray !== undefined) {
      console.error(`✗ ${display(astray)} leads outside the working directory, or nowhere, through a link; move the link, or pass another --out`)
      return EXIT_USAGE
    }
  }

  // `a.yaml` and `a.yml` side by side would write one report over the other, and so would `A.yaml` and `a.yaml` on a
  // disk that does not tell case apart.
  const reportPaths = new Map<string, string>()
  for (const p of planned) {
    const key = p.report.toLowerCase()
    const other = reportPaths.get(key)
    if (other !== undefined) {
      console.error(`✗ ${display(other)} and ${display(p.source)} would both be reported in ${display(p.report)}; import them separately`)
      return EXIT_USAGE
    }
    reportPaths.set(key, p.source)
  }

  // `--overwrite` exists for re-importing, which an output landing on a source would turn into deleting it.
  const isSource = (p: string): boolean => { const id = identity(p); return id !== undefined && sources.has(id) }
  const onSource = planned.flatMap((p) => [p.output, p.report]).filter(isSource)
  if (onSource.length > 0) {
    console.error(`✗ this import would replace the Maestro flows it reads (${onSource.map(display).join(', ')}); pass another --out`)
    return EXIT_USAGE
  }

  // Every flow is serialized and read back before the first file is written.
  for (const p of planned) {
    if (p.result.flow === undefined) continue
    try {
      p.yaml = flowToYaml(p.result.flow, { comment: `Converted from ${display(p.source)} by \`tapflow flow import --from ${opts.from}\`.` })
    } catch (e) {
      console.error(`✗ ${display(p.source)}: the converted flow does not read back as the same steps; this is a bug in flow import (${(e as Error).message})`)
      return EXIT_USAGE
    }
  }

  // A report another source's import wrote is that import's checklist. Two --out directories can map to one report
  // path (`e2e` and `.tapflow/flows/e2e`), so this is refused even with --overwrite, which is for re-importing.
  const foreign = planned.flatMap((p) => {
    const owner = reportOwner(p.report)
    return owner === undefined || owner === display(p.source) ? [] : [`${display(p.report)} (${owner === null ? 'not a report flow import wrote' : `written for ${owner}`})`]
  })
  if (foreign.length > 0) {
    console.error(`✗ ${foreign.length === 1 ? 'this report belongs' : 'these reports belong'} to another import; move or delete ${foreign.length === 1 ? 'it' : 'them'}, or pass another --out:`)
    for (const f of foreign) console.error(`    ${f}`)
    return EXIT_USAGE
  }

  // A flow file at an output path that an import of this same source did not write is someone's own flow (written by
  // hand, captured, or imported from another source), and --overwrite, which is for re-importing, does not replace it.
  const notOurs = planned.flatMap((p) => (p.yaml !== undefined && fs.existsSync(p.output) && !importedFrom(p.output, display(p.source)) ? [display(p.output)] : []))
  if (notOurs.length > 0) {
    console.error(`✗ ${notOurs.length === 1 ? 'this flow was' : 'these flows were'} not written by an import of the same Maestro flow; move ${notOurs.length === 1 ? 'it' : 'them'}, or pass another --out:`)
    for (const f of notOurs) console.error(`    ${f}`)
    return EXIT_USAGE
  }

  // With --agent the same command is run again to resume, so what an earlier run of it wrote for this same source is
  // not a collision: its own report (the check above already refused anyone else's) is rewritten, and a converted
  // flow that would be written byte for byte as it is stays as it is.
  const resumable = (p: Planned, file: string): boolean => agent !== undefined && fs.existsSync(file) &&
    (file === p.report || (p.yaml !== undefined && fs.readFileSync(file, 'utf-8') === p.yaml))
  // Every collision is named before anything is written: a converted flow is likely to have been edited since.
  if (!opts.overwrite) {
    const taken = planned.flatMap((p) => [...(p.yaml !== undefined ? [p.output] : []), p.report].filter((f) => !resumable(p, f))).filter((f) => fs.existsSync(f))
    if (taken.length > 0) {
      console.error(`✗ ${taken.length === 1 ? 'this file exists' : 'these files exist'} from an earlier import; pass --overwrite to replace ${taken.length === 1 ? 'it' : 'them'}:`)
      for (const t of taken) console.error(`    ${display(t)}`)
      // Another version of tapflow can convert the same source differently, and --overwrite runs the finished units again.
      if (agent !== undefined) {
        console.error('  --overwrite also runs the AI agent again on flows it finished. To keep those, move the files above and run again.')
        const finished = planned.filter((p) => taken.includes(p.output) && firstLine(p.output) === finishedHeader(display(p.source)))
        if (finished.length > 0) console.error(`  The AI agent finished ${finished.map((p) => display(p.output)).join(', ')}, which tapflow now converts by itself: keep your copy if you want the agent's version.`)
      }
      return EXIT_USAGE
    }
  }

  // Each report is written before its flow, so a write that fails part way never leaves a flow without its report.
  // Without --overwrite every file is created new, so one that appeared since the checks above is not replaced.
  // A write that fails part way leaves the files before it; the error names the one that failed.
  const done: string[] = []
  try {
    for (const p of planned) {
      write(p.report, `${JSON.stringify(p.result.report, null, 2)}\n`, !opts.overwrite && !resumable(p, p.report))
      done.push(display(p.report))
      if (p.yaml !== undefined && !(agent !== undefined && resumable(p, p.output))) {
        write(p.output, p.yaml, !opts.overwrite)
        done.push(display(p.output))
      }
    }
  } catch (e) {
    console.error(`✗ ${(e as Error).message}${done.length > 0 ? ` (already written: ${done.join(', ')})` : ''}`)
    return EXIT_USAGE
  }

  printResults(planned, display, cwd)
  if (agent === undefined) return planned.some((p) => !p.result.report.complete) ? EXIT_INCOMPLETE : 0

  // Each entry flow with a gap is one unit for the agent, which reads its report; a complete one is done already.
  const units: AgentUnit[] = planned.filter((p) => !p.result.report.complete).map((p) => {
    const rel = path.relative(outDir, p.output).replace(/\.ya?ml$/i, '')
    return {
      id: path.join(reportKey, rel).split(path.sep).join('/'),
      source: display(p.source),
      report: display(p.report),
      hash: sourceHash(p.result.report.source.files.map((f) => path.resolve(cwd, f))),
      outDir: path.dirname(p.output),
    }
  })
  return runAgentUnits(units, { ...agent, cwd, overwrite: opts.overwrite === true, display }, deps)
}

interface Planned {
  source: string
  result: MaestroImport
  output: string
  report: string
  yaml?: string
}

export interface ImportOut {
  outDir: string
  reportDir: string
  flowsDir: string
  /** Where under the report directory this --out's reports, and an agent's units, are kept. */
  reportKey: string
}

/** `--out`, and the report directory beside it, checked to stay inside the working directory; an exit code if not. */
function resolveOut(opts: FlowImportOptions, cwd: string): ImportOut | number {
  // An empty --out (an unset variable in a script) is not the default; cac reads it as 0.
  if (opts.out === '' || opts.out === 0) {
    console.error('flow import needs a directory after --out')
    return EXIT_USAGE
  }
  const outDir = path.resolve(cwd, String(opts.out ?? DEFAULT_IMPORT_OUT))
  const reportDir = path.resolve(cwd, IMPORT_REPORT_DIR)
  const flowsDir = path.resolve(cwd, DEFAULT_IMPORT_OUT)
  // A report sits at its flow's path under the report directory, so imports to two --out directories keep two reports:
  // `.tapflow/flows/ios/login.yaml` is reported in `.tapflow/import/ios/login.report.json`, `e2e/login.yaml` in
  // `.tapflow/import/e2e/login.report.json`. A flow written outside the working directory has no such path.
  const reportKey = within(flowsDir, outDir) ? path.relative(flowsDir, outDir) : within(cwd, outDir) ? path.relative(cwd, outDir) : undefined
  if (reportKey === undefined) {
    console.error(`✗ --out ${String(opts.out)} is outside the working directory, where reports are kept in ${IMPORT_REPORT_DIR}; run the import from a directory that holds it`)
    return EXIT_USAGE
  }
  // On the case-insensitive disks macOS and Windows default to, `.Tapflow/Import` is the report directory too.
  if (within(fold(reportDir), fold(outDir))) {
    console.error(`✗ --out ${String(opts.out)} is inside ${IMPORT_REPORT_DIR}, where the reports go; write the flows elsewhere`)
    return EXIT_USAGE
  }
  // The same, for where a directory really is: a link inside the working directory can point out of it.
  for (const [dir, what] of [[outDir, `--out ${String(opts.out ?? DEFAULT_IMPORT_OUT)}`], [reportDir, IMPORT_REPORT_DIR]] as const) {
    if (!insideReally(cwd, dir)) {
      console.error(`✗ ${what} leads outside the working directory, or nowhere, through a link; pass a directory inside it`)
      return EXIT_USAGE
    }
  }
  return { outDir, reportDir, flowsDir, reportKey }
}

function write(file: string, text: string, createOnly: boolean): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { flag: createOnly ? 'wx' : 'w' })
}

/** Whether `p` is really inside `cwd`, after every link on the way to it, its own included. */
export function insideReally(cwd: string, p: string): boolean {
  const r = real(p)
  return r !== undefined && within(fs.realpathSync(cwd), r)
}

/**
 * Where `p` really is: the real path of its nearest ancestor that is there, with the rest of it on top. A link counts
 * as there even when it points nowhere, since a write would follow it; such a link has no real path, so `undefined`.
 */
function real(p: string): string | undefined {
  let existing = p
  while (!isThere(existing)) {
    const parent = path.dirname(existing)
    if (parent === existing) return p
    existing = parent
  }
  try {
    return path.join(fs.realpathSync(existing), path.relative(existing, p))
  } catch {
    // A link that points nowhere, or a loop of links.
    return undefined
  }
}

function isThere(p: string): boolean {
  try {
    fs.lstatSync(p)
    return true
  } catch {
    return false
  }
}

function printResults(planned: Planned[], display: (p: string) => string, cwd: string): void {
  for (const { source, result, output, report, yaml } of planned) {
    const r = result.report
    if (yaml !== undefined) {
      console.log(`${GREEN}✓${R} ${display(source)} ${DIM}→${R} ${display(output)}`)
    } else {
      console.log(`${RED}✗${R} ${display(source)} ${DIM}— has gaps, no flow written${R}`)
      // No tapflow command deletes a file a person may have edited, but an old one would keep being replayed.
      // A flow `--agent` finished replayed after its gaps were filled, so it is not stale while the source is still the
      // one it was finished from, which the unit's result file records.
      const current = firstLine(output) === finishedHeader(display(source)) &&
        finishedHash(report) === sourceHash(r.source.files.map((f) => path.resolve(cwd, f)))
      if (fs.existsSync(output) && importedFrom(output, display(source)) && !current) {
        console.log(`    ${YELLOW}stale${R} ${display(output)} is from an earlier import and does not reflect this source; \`flow run\` still replays it`)
      }
    }
    for (const item of r.items) {
      if (item.kind === 'step') continue
      const where = `${item.origin.file}${item.origin.line !== undefined ? `:${item.origin.line}` : ''}`
      const color = item.kind === 'gap' ? RED : YELLOW
      const label = item.kind === 'gap' ? `gap ${item.reason}` : 'removed'
      console.log(`    ${color}${label}${R} ${where} ${BOLD}${item.command}${R} ${DIM}${item.detail}${R}`)
    }
    if (r.assertions.converted < r.assertions.source) {
      console.log(`    ${YELLOW}assertions${R} ${r.assertions.converted} of ${r.assertions.source} converted`)
    }
    console.log(`    ${DIM}report: ${display(report)}${R}`)
  }
  const complete = planned.filter((p) => p.result.report.complete).length
  console.log()
  console.log(`${complete} converted, ${planned.length - complete} with gaps`)
  const cleared = planned.filter((p) => p.result.report.clearState === 'added').length
  if (cleared > 0) console.log(`${cleared} given a clearState the source does not have, so ${cleared === 1 ? 'it does' : 'they do'} not depend on the flow before; remove it from a flow that builds on what another left`)
  const kept = planned.filter((p) => p.result.report.clearState === 'none')
  if (kept.length > 0) console.log(`${kept.length} not starting with clearState, so what an earlier flow left can change the result: ${kept.map((p) => display(p.output)).join(', ')}`)
}

function identity(file: string): string | undefined {
  try {
    // bigint keeps a 64-bit NTFS file id whole; a filesystem that reports no inode (0) cannot tell files apart.
    const st = fs.statSync(file, { bigint: true })
    return st.ino === 0n ? undefined : `${st.dev}:${st.ino}`
  } catch {
    return undefined
  }
}

/** An option's text as it was typed (the last one, `--out x` or `--out=x`), before cac reads it as a number. */
export function rawOption(argv: readonly string[], flag: string): string | undefined {
  let value: string | undefined
  argv.forEach((a, i) => {
    if (a === flag) value = argv[i + 1] ?? ''
    else if (a.startsWith(`${flag}=`)) value = a.slice(flag.length + 1)
  })
  return value
}

function fold(p: string): string {
  return process.platform === 'darwin' || process.platform === 'win32' ? p.toLowerCase() : p
}

export function within(dir: string, p: string): boolean {
  const rel = path.relative(dir, p)
  // `..cache` is a name inside `dir`; only `..` itself, or `../` and what follows it, leaves it.
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

/**
 * The source a report at `file` was written for: its first file. `null` when a file is there but is no report this
 * command wrote, which is no one's to replace either.
 */
function reportOwner(file: string): string | null | undefined {
  if (!fs.existsSync(file)) return undefined
  try {
    const report = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
      version?: unknown
      source?: { format?: unknown; files?: unknown }
      complete?: unknown
      assertions?: { source?: unknown; converted?: unknown }
      items?: unknown
    } | null
    // Only a report this command writes has an owner, with every field it writes; anything else at that path is no
    // one's to replace.
    const files = report?.source?.files
    if (report?.version !== 1 || report.source?.format !== 'maestro' || typeof report.complete !== 'boolean') return null
    if (typeof report.assertions?.source !== 'number' || typeof report.assertions.converted !== 'number' || !Array.isArray(report.items)) return null
    return Array.isArray(files) && files.length > 0 && files.every((f) => typeof f === 'string') ? (files[0] as string) : null
  } catch {
    return null
  }
}

function isImported(file: string): boolean {
  return firstLine(file) !== undefined && IMPORTED_MARK.test(firstLine(file)!)
}

/** The source hash an `--agent` run recorded beside the report at `report`, if it ran. */
function finishedHash(report: string): string | undefined {
  try {
    const state = (JSON.parse(fs.readFileSync(report.replace(/\.report\.json$/, '.agent.json'), 'utf-8')) as { tapflow?: { sourceHash?: unknown } } | null)?.tapflow
    return typeof state?.sourceHash === 'string' ? state.sourceHash : undefined
  } catch {
    return undefined
  }
}

/** Whether `file` is what an import of `source` wrote: its first line names that source. */
export function importedFrom(file: string, source: string): boolean {
  const line = firstLine(file)
  return line !== undefined && (line.startsWith(`# Converted from ${source} by \`tapflow flow import `) || line === finishedHeader(source))
}

export function firstLine(file: string): string | undefined {
  try {
    const fd = fs.openSync(file, 'r')
    try {
      // To the end of the first line, however long the source path in it is (up to 64 KiB).
      const chunks: Buffer[] = []
      for (let at = 0; at < 65536;) {
        const chunk = Buffer.alloc(4096)
        const n = fs.readSync(fd, chunk, 0, chunk.length, at)
        if (n === 0) break
        chunks.push(chunk.subarray(0, n))
        at += n
        if (chunk.subarray(0, n).includes(0x0a)) break
      }
      return Buffer.concat(chunks).toString('utf-8').split('\n')[0]
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return undefined
  }
}

function addTree(abs: string, ids: Set<string>): void {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true })
  } catch {
    const id = /\.ya?ml$/i.test(abs) && !isImported(abs) ? identity(abs) : undefined
    if (id !== undefined) ids.add(id)
    return
  }
  for (const e of entries) {
    const p = path.join(abs, e.name)
    if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') addTree(p, ids)
    else if (/\.ya?ml$/i.test(e.name) && !isImported(p)) { const id = identity(p); if (id !== undefined) ids.add(id) }
  }
}

function parseEnvPairs(env: string | string[] | undefined): Record<string, string> {
  const pairs = env === undefined ? [] : Array.isArray(env) ? env : [env]
  const out: Record<string, string> = {}
  for (const pair of pairs) {
    const eq = String(pair).indexOf('=')
    const key = eq > 0 ? String(pair).slice(0, eq) : ''
    // The pair is not quoted back: its value may be a secret, and this line lands in a CI log.
    if (!isEnvName(key)) throw new Error('--env takes KEY=VALUE, with a KEY of letters, digits and _ (the value is not shown)')
    out[key] = String(pair).slice(eq + 1)
  }
  return out
}

/**
 * The files a list of inputs names, and the directory their output paths are kept relative to. A directory
 * contributes the flows directly in it: subfolders are where subflows usually live, and `runFlow` inlines those.
 * `config.yaml` is not read, so its `flows` patterns do not narrow the set.
 */
function collectFlowFiles(abs: string[], given: string[]): { files: string[]; base: string } {
  const files: string[] = []
  const dirs: string[] = []
  abs.forEach((input, i) => {
    let stat: fs.Stats
    try {
      stat = fs.statSync(input)
    } catch {
      throw new Error(`${given[i]}: no such file or directory`)
    }
    if (stat.isDirectory()) {
      dirs.push(input)
      for (const name of fs.readdirSync(input).sort()) {
        // A flow this command wrote is not a Maestro flow, even when the directory holds one.
        const file = path.join(input, name)
        if (!isMaestroFlowFile(name)) continue
        let isFile: boolean
        try {
          isFile = fs.statSync(file).isFile()
        } catch {
          // A broken link: listed, so its report says it could not be read, rather than stopping every other flow.
          files.push(file)
          continue
        }
        if (isFile && !isImported(file)) files.push(file)
      }
    } else {
      // A file named on its own is converted only if a directory would have contributed it.
      if (!isMaestroFlowFile(path.basename(input))) throw new Error(`${given[i]}: not a Maestro flow (a .yaml or .yml file other than config.yaml)`)
      if (isImported(input)) throw new Error(`${given[i]}: a flow tapflow flow import wrote, not a Maestro flow`)
      dirs.push(path.dirname(input))
      files.push(input)
    }
  })
  return { files: [...new Set(files)], base: commonDir(dirs) }
}

export function commonDir(dirs: string[]): string {
  return dirs.reduce((acc, d) => {
    let cur = acc
    while (cur !== d && !d.startsWith(cur.endsWith(path.sep) ? cur : cur + path.sep)) {
      const parent = path.dirname(cur)
      // A root is its own parent: inputs on two Windows drives share no directory to keep paths relative to.
      if (parent === cur) throw new Error(`the inputs share no directory (${acc} and ${d}); import them separately`)
      cur = parent
    }
    return cur
  })
}
