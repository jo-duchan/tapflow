import { describe, expect, it, vi } from 'vitest'
import type { UIElement } from '@tapflowio/protocol'
import {
  AppLogBuffer, FailureContextCapture, boundAppLogs, boundUITree,
  FAILURE_LOG_MAX_CHARS, FAILURE_LOG_MAX_LINES, FAILURE_TREE_MAX_ELEMENTS,
} from '../failureContext.js'

const element = (label: string, over: Partial<UIElement> = {}): UIElement => ({
  role: 'button', label, enabled: true, frame: { x: 0, y: 0, width: 1, height: 0.1 }, ...over,
})

describe('boundUITree', () => {
  it('caps the element count and field lengths, and says it truncated', () => {
    const elements = Array.from({ length: FAILURE_TREE_MAX_ELEMENTS + 25 }, (_, i) => element(`Row ${i} ${'x'.repeat(300)}`))
    const tree = boundUITree(elements)
    expect(tree.count).toBe(FAILURE_TREE_MAX_ELEMENTS + 25)
    expect(tree.shown).toBe(FAILURE_TREE_MAX_ELEMENTS)
    expect(tree.truncated).toBe(true)
    expect(tree.elements[0]!.label.endsWith(' [truncated]')).toBe(true)
    expect([...tree.elements[0]!.label].length).toBeLessThanOrEqual(160 + ' [truncated]'.length)
  })

  it('keeps a small tree whole and untruncated', () => {
    const tree = boundUITree([element('Home'), element('Settings')])
    expect(tree).toMatchObject({ count: 2, shown: 2, truncated: false })
    expect(tree.elements.map((e) => e.label)).toEqual(['Home', 'Settings'])
  })

  it('never quotes a secure or unstated input label, and redacts typed values', () => {
    const tree = boundUITree([
      element('hunter2', { role: 'input', secure: true, placeholder: 'Password' }),
      element('hunter2', { role: 'input' }),
      element('Welcome hunter2', { role: 'text' }),
    ], ['hunter2'])
    expect(tree.elements[0]!.label).toBe('[secure field]')
    expect(tree.elements[0]!.placeholder).toBe('Password')
    expect(tree.elements[1]!.label).toBe('[secure field]')
    expect(tree.elements[2]!.label).toBe('Welcome [redacted]')
  })
})

describe('boundAppLogs', () => {
  it('keeps the newest lines within the line and character caps, counting what it dropped', () => {
    const lines = Array.from({ length: FAILURE_LOG_MAX_LINES + 50 }, (_, i) => `line ${i} ${'y'.repeat(400)}`)
    const logs = boundAppLogs({ seen: true, lines, droppedLines: 3 })
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines.length).toBeLessThanOrEqual(FAILURE_LOG_MAX_LINES)
    expect(logs.lines.reduce((sum, line) => sum + line.length, 0)).toBeLessThanOrEqual(FAILURE_LOG_MAX_CHARS)
    expect(logs.lines.at(-1)).toContain(`line ${FAILURE_LOG_MAX_LINES + 49}`)
    expect(logs.truncated).toBe(true)
    expect(logs.droppedLines).toBeGreaterThan(50)
  })

  it('cuts one very long line with a marker', () => {
    const logs = boundAppLogs({ seen: true, lines: ['z'.repeat(5_000)], droppedLines: 0 })
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines[0]!.endsWith(' [truncated]')).toBe(true)
    expect(logs.truncated).toBe(true)
    expect(logs.droppedLines).toBe(0)
  })

  it('says unavailable when no log stream reached this client, and redacts secrets', () => {
    expect(boundAppLogs({ seen: false, lines: [], droppedLines: 0 })).toMatchObject({ unavailable: expect.stringContaining('no app logs') })
    const logs = boundAppLogs({ seen: true, lines: ['token hunter2 accepted'], droppedLines: 0 }, ['hunter2'])
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toEqual(['token [redacted] accepted'])
  })
})

describe('AppLogBuffer', () => {
  it('joins chunks split mid-line, marks runs, and only quotes from the moment asked', () => {
    const buffer = new AppLogBuffer()
    buffer.append('before\npartial ', 100)
    buffer.append('line\n', 200)
    buffer.mark('exited', 42, 300)
    buffer.append('tail without newline', 400)
    expect(buffer.snapshot(150)).toEqual({
      seen: true,
      lines: ['partial line', '[App exited (pid 42)]', 'tail without newline'],
      droppedLines: 0,
    })
    expect(buffer.snapshot(0).lines[0]).toBe('before')
  })

  it('bounds what it holds, dropping the oldest lines', () => {
    const buffer = new AppLogBuffer()
    for (let i = 0; i < 600; i++) buffer.append(`line ${i}\n`, i)
    const snapshot = buffer.snapshot(0)
    expect(snapshot.lines.length).toBe(500)
    expect(snapshot.lines[0]).toBe('line 100')
    expect(snapshot.droppedLines).toBe(100)
    // Drops from before a run are not charged to it.
    expect(buffer.snapshot(200).droppedLines).toBe(0)
  })
})

describe('FailureContextCapture', () => {
  it('reads the tree when begun and the logs when the result is asked for', async () => {
    const order: string[] = []
    const capture = new FailureContextCapture({
      queryUITreeWithTurn: vi.fn(async () => { order.push('tree'); return { elements: [element('Home')] } }),
      appLogsSince: vi.fn(() => { order.push('logs'); return { seen: true, lines: ['boom'], droppedLines: 0 } }),
    }, 's1', 0)
    capture.begin()
    capture.begin()
    const context = await capture.result()
    expect(order).toEqual(['tree', 'logs'])
    expect(context.uiTree).toMatchObject({ count: 1, truncated: false })
    expect(context.appLogs).toMatchObject({ lines: ['boom'], truncated: false })
  })

  it('a capture that fails says unavailable and never throws over the original failure', async () => {
    const capture = new FailureContextCapture({
      queryUITreeWithTurn: vi.fn(async () => { throw new Error('tree read timed out') }),
      appLogsSince: vi.fn(() => { throw new Error('buffer gone') }),
    }, 's1', 0)
    await expect(capture.result()).resolves.toEqual({
      uiTree: { unavailable: 'tree read timed out' },
      appLogs: { unavailable: 'buffer gone' },
    })
  })
})
