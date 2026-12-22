import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CAC, Command } from 'cac'
import { createCli } from '../program.js'

function captureHelp(cli: CAC, argv: string[]): string {
  const lines: string[] = []
  const log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(' '))
  })
  try {
    cli.parse(['node', 'tapflow', ...argv], { run: false })
  } finally {
    log.mockRestore()
  }
  return lines.join('\n')
}

function captureCommandHelp(command: Command): string {
  const lines: string[] = []
  const log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(' '))
  })
  try {
    command.outputHelp()
  } finally {
    log.mockRestore()
  }
  return lines.join('\n')
}

function optionsLines(helpText: string): string[] {
  const match = helpText.match(/(?:^|\n)Options:\n([\s\S]*?)(?:\n\n|$)/)
  return match ? match[1].split('\n') : []
}

function requireOptionLine(helpText: string, flag: string): string {
  const line = optionsLines(helpText).find((l) => l.trimStart().startsWith(flag))
  expect(line, `expected option line starting with ${JSON.stringify(flag)}`).toBeDefined()
  return line!
}

describe('CLI help output and defaults', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('omits cac synthetic (default: true) on flow --no-* flags while keeping their descriptions', () => {
    const help = captureHelp(createCli(), ['flow', '--help'])

    const noInstall = requireOptionLine(help, '--no-install ')
    expect(noInstall).toContain('Skip installing --build before the run')
    expect(noInstall).not.toContain('(default: true)')

    const noRecord = requireOptionLine(help, '--no-record ')
    expect(noRecord).toContain('Do not record this run on the relay')
    expect(noRecord).not.toContain('(default: true)')

    const noReset = requireOptionLine(help, '--no-reset ')
    expect(noReset).toContain(
      'Keep what earlier runs left on the device (by default the run resets app data, keychain, privacy grants, pasteboard and location)',
    )
    expect(noReset).not.toContain('(default: true)')

    // Non-negated options with documented defaults remain intact.
    expect(requireOptionLine(help, '--artifacts <dir>')).toContain('(default: .tapflow/artifacts)')
    expect(requireOptionLine(help, '--timeout <seconds>')).toContain('(default: 10)')
    expect(requireOptionLine(help, '--admission-timeout <seconds>')).toContain('(default: 600)')
    expect(requireOptionLine(help, '--out <dir>')).toContain('(default: .tapflow/flows)')
  })

  it('prints (default: 100) exactly once for logs --lines', () => {
    const help = captureHelp(createCli(), ['logs', '--help'])
    const linesOpt = requireOptionLine(help, '--lines <n>')
    expect(linesOpt).toContain('Number of lines to show (default: 100)')
    expect(linesOpt.match(/\(default: 100\)/g)).toHaveLength(1)
  })

  it('has no misleading (default: true) on any --no-* flag or duplicate (default: ...) across all commands', () => {
    const cli = createCli()
    // Anti-vacuity floors so an empty command walk cannot pass silently.
    expect(cli.commands.length).toBeGreaterThanOrEqual(15)
    const negatedFlags = cli.commands.flatMap((c) => c.options.filter((o) => o.negated).map((o) => `${c.name} ${o.rawName}`))
    expect(negatedFlags).toEqual(['flow --no-install', 'flow --no-record', 'flow --no-reset'])

    const allHelpOutputs: Array<{ label: string; text: string }> = [
      { label: 'global --help', text: captureHelp(createCli(), ['--help']) },
      ...cli.commands.flatMap((cmd) => [
        { label: `${cmd.name} --help (parse)`, text: captureHelp(createCli(), [cmd.name, '--help']) },
        { label: `${cmd.name} --help (outputHelp)`, text: captureCommandHelp(cmd) },
      ]),
    ]

    for (const { label, text } of allHelpOutputs) {
      const optLines = optionsLines(text)
      expect(optLines.length, `${label} should render an Options section`).toBeGreaterThan(0)
      for (const line of optLines) {
        const flags = line.trimStart().split(/\s{2,}/, 1)[0] ?? ''
        const isNegated = flags.split(',').some((token) => /^--no-\S/.test(token.trim()))
        if (isNegated) {
          expect(line, `${label}: negated flag must not display (default: true)`).not.toContain('(default: true)')
        }
        expect(line, `${label}: option must not duplicate (default: ...)`).not.toMatch(/\(default:[^)]+\).*?\(default:[^)]+\)/)
      }
    }
  })

  it('handles edge cases: aliased --no-* flags, global --no-* flags, non-negated (default: true), and non-Options sections', () => {
    const cli = createCli()
    cli.option('--no-telemetry', 'Disable telemetry')
    const edge = cli
      .command('_edge', 'Synthetic edge-case command')
      .option('--no-cache', 'Bypass cache')
      .option('-N, --no-color', 'Disable color output')
      .option('-S,--no-strict', 'Disable strict mode')
      .option('--no-verbose, -V', 'Disable verbose output')
      .option('--no-empty', '')
      .option('--no-custom', 'Explicit non-true default', { default: false })
      .option('--color', 'Colorize output', { default: true })
      .option('--notify', 'Send notification', { default: true })
      .option('--install', 'Install build unless --no-install is passed', { default: true })
      .example('  --no-example  Keep example text verbatim (default: true)')

    for (const help of [captureHelp(cli, ['_edge', '--help']), captureCommandHelp(edge)]) {
      expect(requireOptionLine(help, '--no-cache ')).not.toContain('(default: true)')
      expect(requireOptionLine(help, '-N, --no-color ')).not.toContain('(default: true)')
      expect(requireOptionLine(help, '-S,--no-strict ')).not.toContain('(default: true)')
      expect(requireOptionLine(help, '--no-verbose, -V ')).not.toContain('(default: true)')
      expect(requireOptionLine(help, '--no-empty ')).not.toContain('(default: true)')
      expect(requireOptionLine(help, '--no-telemetry ')).not.toContain('(default: true)')
      // Explicit non-true default on a negated option is not cac's synthetic (default: true).
      expect(requireOptionLine(help, '--no-custom ')).toContain('(default: false)')
      // Non-negated options with explicit `{ default: true }` keep `(default: true)`, even if name starts with `--no` or description mentions `--no-*`.
      expect(requireOptionLine(help, '--color ')).toContain('(default: true)')
      expect(requireOptionLine(help, '--notify ')).toContain('(default: true)')
      expect(requireOptionLine(help, '--install ')).toContain('(default: true)')
      // Non-Options sections are untouched.
      expect(help).toContain('  --no-example  Keep example text verbatim (default: true)')
    }

    const globalHelp = captureHelp(cli, ['--help'])
    const telemetry = requireOptionLine(globalHelp, '--no-telemetry ')
    expect(telemetry).not.toContain('(default: true)')
  })

  it('preserves runtime option defaults and --no-* negation parsing', () => {
    const flowDefault = createCli().parse(['node', 'tapflow', 'flow', 'run', 'a.yaml'], { run: false }).options
    expect(flowDefault.install).toBe(true)
    expect(flowDefault.record).toBe(true)
    expect(flowDefault.reset).toBe(true)

    const flowAllNegated = createCli().parse(
      ['node', 'tapflow', 'flow', 'run', '--no-install', '--no-record', '--no-reset', 'a.yaml'],
      { run: false },
    ).options
    expect(flowAllNegated.install).toBe(false)
    expect(flowAllNegated.record).toBe(false)
    expect(flowAllNegated.reset).toBe(false)

    const flowSingleNegated = createCli().parse(['node', 'tapflow', 'flow', 'run', '--no-install', 'a.yaml'], { run: false }).options
    expect(flowSingleNegated.install).toBe(false)
    expect(flowSingleNegated.record).toBe(true)
    expect(flowSingleNegated.reset).toBe(true)

    const logsDefault = createCli().parse(['node', 'tapflow', 'logs'], { run: false }).options
    expect(logsDefault.lines).toBe(100)

    const logsCustom = createCli().parse(['node', 'tapflow', 'logs', '--lines', '25'], { run: false }).options
    expect(logsCustom.lines).toBe(25)
  })
})
