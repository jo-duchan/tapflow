import { describe, it, expect } from 'vitest'
import { createCli, misplaced, importMisplaced, RUN_ONLY_OPTIONS, IMPORT_ONLY_OPTIONS } from '../program.js'

// What cac hands the `flow` action for an argv, without running it.
function optionsOf(argv: string[]): Record<string, unknown> {
  const cli = createCli()
  return cli.parse(['node', 'tapflow', ...argv], { run: false }).options
}

describe('flow option scope', () => {
  it('sees no misplaced option in a plain run or import', () => {
    expect(misplaced(optionsOf(['flow', 'run', 'a.yaml']), IMPORT_ONLY_OPTIONS)).toEqual([])
    expect(misplaced(optionsOf(['flow', 'run', 'a.yaml']), RUN_ONLY_OPTIONS)).toEqual([])
    expect(misplaced(optionsOf(['flow', 'import', '--from', 'maestro', 'm']), RUN_ONLY_OPTIONS)).toEqual([])
  })

  it('names a run option given to import, the negated ones included', () => {
    expect(misplaced(optionsOf(['flow', 'import', '--from', 'maestro', '--junit', 'x.xml', '--no-record', 'm']), RUN_ONLY_OPTIONS))
      .toEqual(['--junit', '--no-record'])
  })

  it('lets flow import --agent take --device, --build, --relay and --token, and still names the other run options', () => {
    const argv = ['flow', 'import', '--from', 'maestro', '--agent', 'x', '--device', 'd', '--build', '1', '--relay', 'ws://r', '--token', 't', 'm']
    expect(importMisplaced(optionsOf(argv))).toEqual([])
    expect(misplaced(optionsOf(argv), RUN_ONLY_OPTIONS)).toEqual(['--relay', '--token', '--device', '--build'])
    expect(importMisplaced(optionsOf([...argv, '--junit', 'x.xml']))).toEqual(['--junit'])
  })

  it('names an import option given to run', () => {
    expect(misplaced(optionsOf(['flow', 'run', '--env', 'A=1', '--overwrite', 'a.yaml']), IMPORT_ONLY_OPTIONS)).toEqual(['--env', '--overwrite'])
  })

  // cac tells its parser a boolean's camelCase name only, so the dashed one took the next word as its value: the first
  // flow file went unrun.
  it.each([
    [['flow', 'run', '--retries', '2', '--fail-on-flaky', 'a.yaml', 'b.yaml'], 'failOnFlaky', ['a.yaml', 'b.yaml']],
    [['migrate', '--ignore-running-devices', 'net-filter'], 'ignoreRunningDevices', ['net-filter']],
  ])('reads a dashed flag before a file as a flag: %j', (argv, key, rest) => {
    const parsed = createCli().parse(['node', 'tapflow', ...argv], { run: false })
    expect(parsed.options[key]).toBe(true)
    expect(parsed.args.filter((a) => a !== 'run')).toEqual(rest)
  })

  it('lists every option the flow command registers under exactly one subcommand', () => {
    const flow = createCli().commands.find((c) => c.name === 'flow')!
    const keys = flow.options.map((o) => o.names[0]).filter((n) => n !== 'help')
    const scoped = new Set([...Object.keys(RUN_ONLY_OPTIONS), ...Object.keys(IMPORT_ONLY_OPTIONS)])
    expect(keys.filter((k) => !scoped.has(k))).toEqual([])
  })
})
