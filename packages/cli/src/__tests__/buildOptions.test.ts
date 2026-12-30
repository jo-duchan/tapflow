import { describe, it, expect, vi, afterEach } from 'vitest'

const cmds = vi.hoisted(() => ({
  cmdBuildUpload: vi.fn(async (_files: string[], _opts: Record<string, unknown>) => 0),
  cmdBuildLatest: vi.fn(async (_files: string[], _opts: Record<string, unknown>) => 2),
  cmdFlowRun: vi.fn(async (_files: string[], _opts: Record<string, unknown>) => {}),
}))
vi.mock('../commands/build.js', () => ({ cmdBuildUpload: cmds.cmdBuildUpload, cmdBuildLatest: cmds.cmdBuildLatest }))
vi.mock('../commands/flow-run.js', async (original) => ({ ...(await original<object>()), cmdFlowRun: cmds.cmdFlowRun }))

import { createCli } from '../program.js'

describe('tapflow build on the command line', () => {
  const argv = process.argv
  afterEach(() => { process.argv = argv; process.exitCode = undefined; vi.restoreAllMocks(); for (const c of Object.values(cmds)) c.mockClear() })
  const parse = (...args: string[]) => { process.argv = ['node', 'tapflow', ...args]; createCli().parse(process.argv) }

  // A branch can be called any of these, and cac would hand them on as 7, 1000 and 0.
  it.each(['007', '1e3', ''])('hands on the label %j as typed', async (label) => {
    parse('build', 'upload', 'a.apk', '--label', label)
    await vi.waitFor(() => expect(cmds.cmdBuildUpload).toHaveBeenCalledWith(['a.apk'], { label }))
  })

  it('takes options before the subcommand\'s file, and passes the exit code on', async () => {
    parse('build', 'latest', '--platform', 'ios', '--app=com.shop', '--status', 'In Progress', '--relay', 'ws://r', '--token', 't')
    await vi.waitFor(() => expect(process.exitCode).toBe(2))
    expect(cmds.cmdBuildLatest).toHaveBeenCalledWith([], { platform: 'ios', app: 'com.shop', status: 'In Progress', relay: 'ws://r', token: 't' })
  })

  it.each([
    [['build', 'upload', 'a.apk', '--app', 'x', '--platform', 'ios'], '--platform, --app apply to `build latest` only'],
    [['build', 'list'], 'unknown build subcommand: list (expected: upload | latest)'],
    [['flow', 'import', '--result', 'r.json', 'a.yaml'], '--result applies to `flow run` only'],
  ])('refuses %j', async (args, message) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => { throw new Error('exited') }) as never)
    process.argv = ['node', 'tapflow', ...args]
    const cli = createCli()
    cli.parse(process.argv, { run: false })
    await expect((async () => cli.runMatchedCommand())()).rejects.toThrow('exited')
    expect(exit).toHaveBeenCalledWith(2)
    expect(error).toHaveBeenCalledWith(message)
    expect(cmds.cmdBuildUpload).not.toHaveBeenCalled()
  })

  // cac reads an empty value as 0, and writing to 0 is writing to a file descriptor.
  it.each((['result', 'summary', 'dashboard-url'] as const).flatMap((o) => ['', '2026', 'out/r.json'].map((v) => [o, v] as const)))('hands flow run --%s %j on as text', async (option, typed) => {
    parse('flow', 'run', 'a.yaml', `--${option}`, typed)
    await vi.waitFor(() => expect(cmds.cmdFlowRun).toHaveBeenCalledTimes(1))
    expect(cmds.cmdFlowRun.mock.calls[0]![1][option === 'dashboard-url' ? 'dashboardUrl' : option]).toBe(typed)
  })
})
