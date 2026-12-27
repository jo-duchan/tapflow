import { describe, it, expect, vi, afterEach } from 'vitest'

const cmdFlowRun = vi.hoisted(() => vi.fn(async (_files: string[], _opts: Record<string, unknown>) => {}))
vi.mock('../commands/flow-run.js', async (original) => ({ ...(await original<object>()), cmdFlowRun }))

import { createCli } from '../program.js'

describe('flow run --retries on the command line', () => {
  const argv = process.argv
  afterEach(() => { process.argv = argv; cmdFlowRun.mockClear() })

  // cac turns an empty value into 0, so an unset variable in a CI template would turn retries off unsaid.
  it.each([
    [['--retries', '2'], 2],
    [['--retries=0'], 0],
    [['--retries', ''], NaN],
    [['--retries', '1', '--retries', '2'], NaN],
    [[], undefined],
  ])('hands %j on as %s', async (args, retries) => {
    process.argv = ['node', 'tapflow', 'flow', 'run', 'a.yaml', ...args]
    createCli().parse(process.argv)
    await vi.waitFor(() => expect(cmdFlowRun).toHaveBeenCalledTimes(1))
    expect(cmdFlowRun.mock.calls[0]![0]).toEqual(['a.yaml'])
    expect(cmdFlowRun.mock.calls[0]![1].retries).toEqual(retries)
  })

  // Through the whole of cac: its unknown-option check runs only when the command does.
  it('takes every flag before the file, the negated ones as they were', async () => {
    process.argv = ['node', 'tapflow', 'flow', 'run', '--retries', '1', '--fail-on-flaky', '--no-record', '--no-reset', '--no-install', 'a.yaml']
    createCli().parse(process.argv)
    await vi.waitFor(() => expect(cmdFlowRun).toHaveBeenCalledTimes(1))
    expect(cmdFlowRun.mock.calls[0]![0]).toEqual(['a.yaml'])
    expect(cmdFlowRun.mock.calls[0]![1]).toMatchObject({ failOnFlaky: true, record: false, reset: false, install: false })
  })
})
