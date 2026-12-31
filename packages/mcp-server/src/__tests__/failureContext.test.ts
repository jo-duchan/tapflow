import { describe, expect, it, vi } from 'vitest'
import type { UIElement } from '@tapflowio/protocol'
import {
  AppLogBuffer, FailureContextCapture, boundAppLogs, boundUITree,
  APP_LOG_BUFFER_MAX_CHARS, FAILURE_LOG_MAX_CHARS, FAILURE_LOG_MAX_LINES, FAILURE_TREE_MAX_ELEMENTS,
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

  it('turns frames into the failure screenshot space, as query_ui_tree does', () => {
    // Dyadic fractions, so the turned frames compare exactly. The turns
    // themselves are the ones tools.query-ui-tree.test.ts pins (#1119).
    const button = element('Play', { frame: { x: 0.125, y: 0.25, width: 0.375, height: 0.125 } })
    expect(boundUITree([button], [], 270).elements[0]!.frame)
      .toEqual({ x: 0.625, y: 0.125, width: 0.125, height: 0.375 })
    expect(boundUITree([button], [], 90).elements[0]!.frame)
      .toEqual({ x: 0.25, y: 0.5, width: 0.125, height: 0.375 })
    expect(boundUITree([button], [], 180).elements[0]!.frame)
      .toEqual({ x: 0.5, y: 0.625, width: 0.375, height: 0.125 })
    expect(boundUITree([button], [], 0).elements[0]!.frame).toEqual(button.frame)
    expect(boundUITree([button]).elements[0]!.frame).toEqual(button.frame)
    // Turning is not truncation, and the read's own element is left alone.
    expect(boundUITree([button], [], 270).truncated).toBe(false)
    expect(button.frame).toEqual({ x: 0.125, y: 0.25, width: 0.375, height: 0.125 })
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
      // The first line began before the window: its first 8 characters are
      // the pre-window part boundAppLogs removes after redacting the whole.
      prefixChars: [8, 0, 0],
      droppedLines: 0,
      partial: true,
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

  it('overflowed drop records make an overlapping window a lower bound, not the whole history', () => {
    const buffer = new AppLogBuffer()
    // 1,500 lines dropped: the newest 1,000 drop times are kept (500 to
    // 1,499) and the oldest 500 (0 to 499) overflow that record.
    for (let i = 0; i < 2_000; i++) buffer.append(`line ${i}\n`, i)
    // A window covering the whole overflow span counts it exactly.
    expect(buffer.snapshot(0)).toMatchObject({ droppedLines: 1_500 })
    expect(buffer.snapshot(0).droppedLinesEstimated).toBeUndefined()
    // Overlapping windows starting inside the overflow span cannot know how
    // much of it is theirs, so neither is charged all 500 historical drops:
    // each gets the 1,000 kept drop times in its window plus the one
    // overflowed drop known to be in it, flagged as a lower bound.
    expect(buffer.snapshot(250)).toMatchObject({ droppedLines: 1_001, droppedLinesEstimated: true })
    expect(buffer.snapshot(400)).toMatchObject({ droppedLines: 1_001, droppedLinesEstimated: true })
    // A window starting after the overflow span is exact again.
    expect(buffer.snapshot(500)).toMatchObject({ droppedLines: 1_000 })
    expect(buffer.snapshot(500).droppedLinesEstimated).toBeUndefined()
    expect(buffer.snapshot(1_500)).toMatchObject({ droppedLines: 0 })
    // The bound result carries the flag, with its own exact drops added.
    const logs = boundAppLogs(buffer.snapshot(250))
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs).toMatchObject({ truncated: true, droppedLines: 1_401, droppedLinesEstimated: true })
    // An estimated count truncates even when the known part is zero.
    expect(boundAppLogs({ seen: true, lines: ['x'], droppedLines: 0, droppedLinesEstimated: true }))
      .toEqual({ lines: ['x'], truncated: true, droppedLines: 0, droppedLinesEstimated: true })
  })

  it('a lifecycle mark flushes an unfinished line without calling it size truncation', () => {
    const buffer = new AppLogBuffer()
    buffer.append('token pass', 100)
    buffer.mark('exited', 42, 200)
    const snapshot = buffer.snapshot(0)
    expect(snapshot).toEqual({
      seen: true,
      lines: ['token pass', '[App exited (pid 42)]'],
      droppedLines: 0,
      unfinishedLines: [true, false],
    })
    // The flushed line may end partway through a value, so its tail is
    // redacted as the unfinished line's would be, with no truncation marker.
    const logs = boundAppLogs(snapshot, ['password123'])
    expect(logs).toEqual({
      lines: ['token [redacted]', '[App exited (pid 42)]'], truncated: false, droppedLines: 0,
    })
    // A short prefix stays, as on the unfinished line itself.
    const short = new AppLogBuffer()
    short.append('token pas', 100)
    short.mark('exited', 42, 200)
    const kept = boundAppLogs(short.snapshot(0), ['password123'])
    if (!('lines' in kept)) throw new Error('expected lines')
    expect(kept.lines).toEqual(['token pas', '[App exited (pid 42)]'])
    expect(kept.truncated).toBe(false)
  })

  it('a continuation after a lifecycle mark completes the flushed line, so a secret split by the mark is masked whole', () => {
    const buffer = new AppLogBuffer()
    // The head alone is under the four-character tail threshold, so only
    // keeping it with its continuation can mask both halves.
    buffer.append('token pas', 100)
    buffer.mark('exited', 42, 200)
    buffer.append('sword123\n', 300)
    const snapshot = buffer.snapshot(0)
    expect(snapshot.lines).toEqual(['token password123', '[App exited (pid 42)]'])
    const logs = boundAppLogs(snapshot, ['password123'])
    expect(logs).toEqual({
      lines: ['token [redacted]', '[App exited (pid 42)]'], truncated: false, droppedLines: 0,
    })
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines.join('\n')).not.toContain('pas')
    expect(logs.lines.join('\n')).not.toContain('sword123')
    // A continuation that has not reached its newline yet is still the
    // flushed line, unfinished and masked the same way.
    const open = new AppLogBuffer()
    open.append('token pas', 100)
    open.mark('exited', 42, 200)
    open.append('sword123', 300)
    expect(boundAppLogs(open.snapshot(0), ['password123'])).toEqual({
      lines: ['token [redacted]', '[App exited (pid 42)]'], truncated: false, droppedLines: 0,
    })
  })

  it('a continuation of a flushed line the cap dropped stays discarded until its newline', () => {
    const buffer = new AppLogBuffer()
    buffer.append('x'.repeat(APP_LOG_BUFFER_MAX_CHARS + 10), 100)
    buffer.mark('exited', 42, 200)
    buffer.append('sword123\nnext line\n', 300)
    const snapshot = buffer.snapshot(0)
    expect(snapshot.lines).toEqual(['[App exited (pid 42)]', 'next line'])
    expect(snapshot.droppedLines).toBe(1)
  })

  it('a started mark ends the old line, so the new run first line is not discarded as its continuation', () => {
    const buffer = new AppLogBuffer()
    buffer.append('x'.repeat(APP_LOG_BUFFER_MAX_CHARS + 10), 100)
    buffer.mark('exited', 42, 200)
    buffer.mark('started', 43, 250)
    buffer.append('new process crash reason\nsecond line\n', 300)
    const snapshot = buffer.snapshot(0)
    expect(snapshot.lines).toEqual([
      '[App exited (pid 42)]', '[App started (pid 43)]', 'new process crash reason', 'second line',
    ])
    expect(snapshot.droppedLines).toBe(1)
    // The same boundary without the cap: the flushed head stays unfinished
    // and the new run text is its own line, not joined onto it.
    const kept = new AppLogBuffer()
    kept.append('token pas', 100)
    kept.mark('exited', 42, 200)
    kept.mark('running', 43, 250)
    kept.append('new line\n', 300)
    expect(kept.snapshot(0).lines).toEqual([
      'token pas', '[App exited (pid 42)]', '[App running (pid 43)]', 'new line',
    ])
  })

  it('text that arrived before the window stays out, however the line finishes inside it', () => {
    // Finished by a later chunk, with no mark between.
    const plain = new AppLogBuffer()
    plain.append('old run typed alpha123', 100)
    plain.append(' current detail\n', 300)
    expect(boundAppLogs(plain.snapshot(250))).toEqual({
      lines: [' current detail'], truncated: false, droppedLines: 0,
    })
    expect(plain.snapshot(0).lines).toEqual(['old run typed alpha123 current detail'])
    // Dropped later, that line still counts against the window its last
    // text fell in.
    for (let i = 0; i < 500; i++) plain.append(`line ${i}\n`, 400 + i)
    expect(plain.snapshot(250).droppedLines).toBe(1)
    // Finished as a continuation after a lifecycle mark.
    const marked = new AppLogBuffer()
    marked.append('old run typed alpha123', 100)
    marked.mark('exited', 42, 200)
    marked.append(' current detail\n', 300)
    const markedLogs = boundAppLogs(marked.snapshot(250))
    if (!('lines' in markedLogs)) throw new Error('expected lines')
    expect(markedLogs.lines).toEqual([' current detail'])
    // Still unfinished when the window is read.
    const open = new AppLogBuffer()
    open.append('old run typed alpha123', 100)
    open.append(' current detail', 300)
    const openLogs = boundAppLogs(open.snapshot(250))
    if (!('lines' in openLogs)) throw new Error('expected lines')
    expect(openLogs.lines).toEqual([' current detail'])
    // A value split across the window boundary is masked whole: removing
    // the pre-window part first would leave its second half showing.
    const split = new AppLogBuffer()
    split.append('token pas', 100)
    split.append('sword123 done\n', 300)
    const splitLogs = boundAppLogs(split.snapshot(250), ['password123'])
    if (!('lines' in splitLogs)) throw new Error('expected lines')
    expect(splitLogs.lines).toEqual(['[redacted] done'])
    // A value wholly before the boundary leaves no placeholder behind.
    const before = new AppLogBuffer()
    before.append('token password123', 100)
    before.append(' done\n', 300)
    const beforeLogs = boundAppLogs(before.snapshot(250), ['password123'])
    if (!('lines' in beforeLogs)) throw new Error('expected lines')
    expect(beforeLogs.lines).toEqual([' done'])
  })

  it('a mark flushing a line the cap already cut counts its loss, and both metadata kinds bind', () => {
    const buffer = new AppLogBuffer()
    buffer.append('x'.repeat(APP_LOG_BUFFER_MAX_CHARS + 10), 100)
    buffer.mark('exited', 42, 200)
    // The cut line filled the cap, so the mark line takes its place and the
    // loss is counted rather than the cut line reading as whole.
    const snapshot = buffer.snapshot(0)
    expect(snapshot.lines).toEqual(['[App exited (pid 42)]'])
    expect(snapshot.droppedLines).toBe(1)
    // A line both cut and unfinished still redacts as a tail and carries
    // the size marker, the two metadata kinds side by side.
    const logs = boundAppLogs({
      seen: true, lines: ['token passwo'], cutLines: [true], unfinishedLines: [true],
      truncated: true, droppedLines: 0,
    }, ['password123'])
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toEqual(['token [redacted] [truncated]'])
    expect(logs.truncated).toBe(true)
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

  it('carries the tree read turn into the frames it returns', async () => {
    const capture = new FailureContextCapture({
      queryUITreeWithTurn: vi.fn(async () => ({
        elements: [element('Play', { frame: { x: 0.125, y: 0.25, width: 0.375, height: 0.125 } })],
        interfaceTurn: 270 as const,
      })),
      appLogsSince: vi.fn(() => ({ seen: true, lines: [], droppedLines: 0 })),
    }, 's1', 0)
    const context = await capture.result()
    if (!('elements' in context.uiTree)) throw new Error('expected a tree')
    expect(context.uiTree.elements[0]!.frame).toEqual({ x: 0.625, y: 0.125, width: 0.125, height: 0.375 })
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

describe('redaction', () => {
  it('redaction alone is not truncation, in the tree or the logs', () => {
    const tree = boundUITree([
      element('Welcome hunter2', { role: 'text', identifier: 'user-hunter2', placeholder: 'hunter2' }),
      element('hunter2', { role: 'input', secure: true }),
    ], ['hunter2'])
    expect(tree.truncated).toBe(false)
    expect(tree.elements[0]).toMatchObject({
      label: 'Welcome [redacted]', identifier: 'user-[redacted]', placeholder: '[redacted]',
    })
    expect(tree.elements[1]!.label).toBe('[secure field]')
    const logs = boundAppLogs({ seen: true, lines: ['token hunter2 accepted'], droppedLines: 0 }, ['hunter2'])
    expect(logs).toEqual({ lines: ['token [redacted] accepted'], truncated: false, droppedLines: 0 })
  })

  it('masks overlapping values as a union, so a short value cannot hide a longer one', () => {
    const logs = boundAppLogs(
      { seen: true, lines: ['the password123 was typed', 'abcdef'], droppedLines: 0 },
      ['pass', 'password123', 'abcd', 'cdef'],
    )
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toEqual(['the [redacted] was typed', '[redacted]'])
    const tree = boundUITree([element('password123', { role: 'text' })], ['pass', 'password123'])
    expect(tree.elements[0]!.label).toBe('[redacted]')
  })

  it('masks each piece of a tabbed or multiline value after the line split', () => {
    const logs = boundAppLogs(
      { seen: true, lines: ['user@example.com', 'hunter2', 'alpha', 'beta-secret', 'user@example.com\thunter2'], droppedLines: 0 },
      ['user@example.com\thunter2', 'alpha\nbeta-secret'],
    )
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toEqual(['[redacted]', '[redacted]', '[redacted]', '[redacted]', '[redacted]'])
  })

  it('masks a value in its JSON-escaped form, as a JSON log line holds it', () => {
    const quoted = 'pa"ss\\word'
    const lined = 'alpha\nbeta\tgamma-secret'
    const logs = boundAppLogs({
      seen: true,
      lines: [
        JSON.stringify({ password: quoted }),
        JSON.stringify({ value: lined }),
        `plain ${quoted} here`,
      ],
      droppedLines: 0,
    }, [quoted, lined])
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toEqual([
      '{"password":"[redacted]"}',
      '{"value":"[redacted]"}',
      'plain [redacted] here',
    ])
    expect(logs.truncated).toBe(false)
  })

  it('masks a short declared value as a whole token, and only there', () => {
    const logs = boundAppLogs(
      { seen: true, lines: ['pin 123 ok', 'pin=123.', 'pin 1234', 'x123', '123x', 'a cat'], droppedLines: 0 },
      ['123', 'a'],
    )
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toEqual(['pin [redacted] ok', 'pin=[redacted].', 'pin 1234', 'x123', '123x', '[redacted] cat'])
    // A short piece of a longer typing is held to the same rule.
    const piece = boundAppLogs({ seen: true, lines: ['ab', 'xab'], droppedLines: 0 }, ['ab\tpassword123'])
    if (!('lines' in piece)) throw new Error('expected lines')
    expect(piece.lines).toEqual(['[redacted]', 'xab'])
  })

  it('masks a trailing prefix of a value on the unfinished line, and only there', () => {
    const buffer = new AppLogBuffer()
    buffer.append('token pass', 100)
    const logs = boundAppLogs(buffer.snapshot(0), ['password123'])
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toEqual(['token [redacted]'])
    // A finished line ending the same way is the app's own text.
    const done = new AppLogBuffer()
    done.append('token pass\n', 100)
    const finished = boundAppLogs(done.snapshot(0), ['password123'])
    if (!('lines' in finished)) throw new Error('expected lines')
    expect(finished.lines).toEqual(['token pass'])
    // Under four characters of prefix stays, as a short value inside a word does.
    const short = new AppLogBuffer()
    short.append('token pas', 100)
    const kept = boundAppLogs(short.snapshot(0), ['password123'])
    if (!('lines' in kept)) throw new Error('expected lines')
    expect(kept.lines).toEqual(['token pas'])
    // The complete value on the unfinished line is still masked whole.
    const whole = new AppLogBuffer()
    whole.append('token password123', 100)
    const masked = boundAppLogs(whole.snapshot(0), ['password123'])
    if (!('lines' in masked)) throw new Error('expected lines')
    expect(masked.lines).toEqual(['token [redacted]'])
  })

  it('masks the longest trailing prefix, including self-overlapping values', () => {
    const tail = (line: string, value: string): string => {
      const logs = boundAppLogs({ seen: true, lines: [line], droppedLines: 0, partial: true }, [value])
      if (!('lines' in logs)) throw new Error('expected lines')
      return logs.lines[0]!
    }
    // Longest wins: "abab" of "ababab", not the shorter "ab" inside it.
    expect(tail('xxabab', 'ababab')).toBe('xx[redacted]')
    expect(tail('xxababa', 'ababab')).toBe('xx[redacted]')
    // A repeated character falls back through itself rather than restarting.
    expect(tail('xxaaaa', 'aaaaab')).toBe('xx[redacted]')
    expect(tail('xxaaa', 'aaaaab')).toBe('xxaaa')
    expect(tail('token abcab', 'abcababcx')).toBe('token [redacted]')
    expect(tail('token aabaa', 'aabaaab')).toBe('token [redacted]')
    // Only a suffix counts, and under four characters of prefix stays.
    expect(tail('pass word', 'password123')).toBe('pass word')
    expect(tail('token pas', 'password123')).toBe('token pas')
    // A long repetitive value is matched whole, not length by length.
    expect(tail(`x${'a'.repeat(4_999)}`, `${'a'.repeat(5_000)}b`)).toBe('x[redacted]')
  })

  it('redacts a cut line retained prefix before its truncation marker is added', () => {
    // The buffer cap split the value: the retained prefix ends partway
    // through it, wherever the cut line sits, not only on the last line.
    const logs = boundAppLogs({
      seen: true,
      lines: ['token passwo', 'after'],
      cutLines: [true, false],
      truncated: true,
      droppedLines: 0,
    }, ['password123'])
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toEqual(['token [redacted] [truncated]', 'after'])
    expect(logs.truncated).toBe(true)
    // The unfinished line the cap also cut is the same case.
    const partial = boundAppLogs({
      seen: true, lines: ['token passwo'], cutLines: [true], truncated: true, partial: true, droppedLines: 0,
    }, ['password123'])
    if (!('lines' in partial)) throw new Error('expected lines')
    expect(partial.lines).toEqual(['token [redacted] [truncated]'])
    // The marker is not app text: it is neither masked as a value nor the
    // rest of one the app only started.
    const marker = boundAppLogs({
      seen: true, lines: ['boom', 'x'], cutLines: [true, true], truncated: true, droppedLines: 0,
    }, ['[truncated]', 'x [truncated]'])
    if (!('lines' in marker)) throw new Error('expected lines')
    expect(marker.lines).toEqual(['boom [truncated]', 'x [truncated]'])
    // A cut line also cut to the result cap carries one marker, not two.
    const long = boundAppLogs({
      seen: true, lines: ['y'.repeat(600)], cutLines: [true], truncated: true, droppedLines: 0,
    })
    if (!('lines' in long)) throw new Error('expected lines')
    expect(long.lines[0]).toBe(`${'y'.repeat(500)} [truncated]`)
  })

  it('keeps cut metadata aligned when older lines are dropped for the caps', () => {
    const lines = Array.from({ length: 150 }, (_, i) => (i === 149 ? 'token passwo' : `log ${i}`))
    const cutLines = lines.map((_, i) => i === 0 || i === 149)
    const logs = boundAppLogs(
      { seen: true, lines, cutLines, truncated: true, droppedLines: 0 }, ['password123'],
    )
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toHaveLength(100)
    expect(logs.lines[0]).toBe('log 50')
    expect(logs.lines.at(-1)).toBe('token [redacted] [truncated]')
    expect(logs).toMatchObject({ truncated: true, droppedLines: 50 })
  })

  it('keeps unfinished metadata aligned when older lines are dropped for the caps', () => {
    const lines = Array.from({ length: 150 }, (_, i) => (i === 149 ? 'token passwo' : `log ${i}`))
    const unfinishedLines = lines.map((_, i) => i === 0 || i === 149)
    const logs = boundAppLogs(
      { seen: true, lines, unfinishedLines, droppedLines: 0 }, ['password123'],
    )
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines).toHaveLength(100)
    expect(logs.lines[0]).toBe('log 50')
    // Redacted as a tail, but no marker: nothing was cut for size.
    expect(logs.lines.at(-1)).toBe('token [redacted]')
    expect(logs).toMatchObject({ truncated: true, droppedLines: 50 })
  })
})

describe('AppLogBuffer caps and timing', () => {
  it('a chunk that finishes one line and starts the next dates the new tail from itself', () => {
    const buffer = new AppLogBuffer()
    buffer.append('first part', 100)
    buffer.append(' done\nsecond part', 200)
    expect(buffer.snapshot(150).lines).toEqual(['first part done', 'second part'])
    expect(buffer.snapshot(201).lines).toEqual([])
  })

  it('caps one oversized completed line and says it was cut', () => {
    const buffer = new AppLogBuffer()
    buffer.append(`${'x'.repeat(APP_LOG_BUFFER_MAX_CHARS + 10)}\n`, 100)
    const snapshot = buffer.snapshot(0)
    expect(snapshot.lines).toHaveLength(1)
    // The snapshot keeps the retained text raw and says beside it that the
    // line was cut; the marker is boundAppLogs to add, after redaction.
    expect(snapshot.lines[0]!.length).toBe(APP_LOG_BUFFER_MAX_CHARS)
    expect(snapshot.cutLines).toEqual([true])
    expect(snapshot.truncated).toBe(true)
    expect(snapshot.droppedLines).toBe(0)
    const logs = boundAppLogs(snapshot)
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.lines[0]!.endsWith(' [truncated]')).toBe(true)
    expect(logs.truncated).toBe(true)
  })

  it('caps unfinished text, discards the rest of that line, and keeps what follows it', () => {
    const buffer = new AppLogBuffer()
    buffer.append('y'.repeat(APP_LOG_BUFFER_MAX_CHARS + 10), 100)
    const snapshot = buffer.snapshot(0)
    expect(snapshot.lines[0]!.length).toBe(APP_LOG_BUFFER_MAX_CHARS)
    expect(snapshot.cutLines).toEqual([true])
    expect(snapshot).toMatchObject({ truncated: true, partial: true, droppedLines: 0 })
    buffer.append('more of the same line\nnext line\n', 200)
    const after = buffer.snapshot(0)
    // The cut line filled the cap, so the newer line takes its place and the
    // loss is counted rather than the cut line reading as whole.
    expect(after.lines).toEqual(['next line'])
    expect(after.droppedLines).toBe(1)
    const logs = boundAppLogs(after)
    if (!('lines' in logs)) throw new Error('expected lines')
    expect(logs.truncated).toBe(true)
  })

  it('counts unfinished text against the cap, dropping the oldest finished lines for it', () => {
    const buffer = new AppLogBuffer()
    buffer.append(`${'a'.repeat(100_000)}\n`, 100)
    buffer.append('b'.repeat(50_000), 200)
    const snapshot = buffer.snapshot(0)
    expect(snapshot.lines).toEqual(['b'.repeat(50_000)])
    expect(snapshot.droppedLines).toBe(1)
    expect(snapshot.partial).toBe(true)
  })
})
