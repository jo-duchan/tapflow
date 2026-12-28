/**
 * What a converter from another tool's flows reports (#1094). The shape names no source tool: Maestro is the first
 * source, and a suite written for another tool (#1095) reports through the same fields. An AI agent fills the gaps
 * over MCP later, so the report is read by people, by CI and by that agent alike.
 *
 * A converter always writes a report. A report with a `gap` gets no new flow file, because a flow missing a command
 * can pass without the assertion that command made; one an earlier import wrote is left as it was, and says so.
 */

/** Why a source command could not be converted. A closed set, so a reader can act on it without parsing prose. */
export type GapReason =
  | 'no-step'
  | 'unsupported-option'
  | 'selector'
  | 'script'
  | 'conditional'
  | 'unresolved-variable'
  | 'unreadable'

export interface ImportCallSite {
  file: string
  line?: number
}

/** Where an item came from. `via` is the chain of calls that inlined it, outermost first. */
export interface ImportOrigin extends ImportCallSite {
  via?: ImportCallSite[]
}

export type ImportItem =
  /** A converted step, written in the flow file's own form. It is data inside the report, not a runnable flow. */
  | { kind: 'step'; step: unknown; detail?: string; origin: ImportOrigin }
  /** A command or option left out because tapflow already does what it did, so nothing is silently dropped. */
  | { kind: 'removed'; command: string; reason: 'implicit'; detail: string; origin: ImportOrigin }
  /** A command that could not be converted. `text` is its source as written. */
  | { kind: 'gap'; command: string; reason: GapReason; text: string; detail: string; origin: ImportOrigin }

export interface ImportReport {
  version: 1
  source: {
    /** The source tool, e.g. `maestro`. */
    format: string
    /** Every file read, the entry flow first. */
    files: string[]
  }
  /** True when no item is a `gap`; only then is a flow file written. */
  complete: boolean
  /**
   * Where a complete flow's clear of the app's data at its start came from: the source, or the converter, which adds one.
   * `none` when it has none, so it starts with what the flow before it left.
   */
  clearState?: 'source' | 'added' | 'none'
  /**
   * Assertions in the source and in the converted steps, so lost ones show even when `complete` is true. Both count
   * what runs: an assertion in a subflow called twice, or in a `repeat` written out three times, counts each time.
   * Inside a gap `source` counts the commands as they would run too: a fixed-count repeat once per pass, a subflow
   * once per call, and a conditional body once. `converted` counts only steps written, so a conditional body's
   * assertions are in `source` and not in `converted`.
   */
  assertions: { source: number; converted: number }
  items: ImportItem[]
}
