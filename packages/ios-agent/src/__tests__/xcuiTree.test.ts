import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { parseTreeText, parseTreeTextWithAspect, splitInterfaceTurn, splitSystemAlert, validateTreeBody } from '../xcuiTree'

// Real XCUIApplication.debugDescription captured from the resident runner
// (io.cloudgrey.the-app main screen). This is the format-regression fixture
// (Open Q9): a debugDescription format change in a future Xcode fails here.
const FIXTURE = readFileSync(join(import.meta.dirname, '..', '__fixtures__', 'the-app-tree.txt'), 'utf-8')

// Raw `GET /tree?bundleId=…` captures from the resident XCTest tree runner on
// Xcode 26.6 (iOS 26.5) and Xcode 27.1 (iOS 27.0) across real app states (#432).
const CAPTURE_DIR = join(import.meta.dirname, '..', '__fixtures__', 'xcui-tree')
const readCapture = (file: string): string => readFileSync(join(CAPTURE_DIR, file), 'utf-8')
const XCODE_VERSIONS = ['xcode26.6', 'xcode27'] as const

const REJECTED_CAPTURES = XCODE_VERSIONS.flatMap((xcode) => [
  { file: `${xcode}-not-installed.txt`, bundleId: 'dev.tapflow.does-not-exist', state: 'not installed' },
  { file: `${xcode}-not-running.txt`, bundleId: 'org.wdiodemoapp', state: 'installed, not running' },
  { file: `${xcode}-background.txt`, bundleId: 'org.wdiodemoapp', state: 'in background' },
  { file: `${xcode}-launching-not-found.txt`, bundleId: 'org.wdiodemoapp', state: 'launching (not found yet)' },
])

type CaptureKind = 'empty' | 'splash' | 'running' | 'multiline'
const ACCEPTED_CAPTURES: { file: string; bundleId: string; state: string; kind: CaptureKind }[] = [
  ...XCODE_VERSIONS.flatMap((xcode) => [
    { file: `${xcode}-empty-screen.txt`, bundleId: 'dev.tapflow.empty', state: 'empty screen', kind: 'empty' as const },
    { file: `${xcode}-launching-splash.txt`, bundleId: 'org.wdiodemoapp', state: 'launching (splash)', kind: 'splash' as const },
    { file: `${xcode}-running.txt`, bundleId: 'org.wdiodemoapp', state: 'running', kind: 'running' as const },
  ]),
  // Multi-line labels, read in their own describe below.
  { file: 'xcode26.6-multiline-labels.txt', bundleId: 'com.apple.mobilesafari', state: 'multi-line labels', kind: 'multiline' },
]

describe('parseTreeText', () => {
  const els = parseTreeText(FIXTURE)

  it('parses the tree into unified elements', () => {
    expect(els.length).toBeGreaterThan(0)
  })

  it('normalizes every frame into 0-1 space (basis = Window frame)', () => {
    for (const e of els) {
      expect(e.frame.x).toBeGreaterThanOrEqual(-0.01)
      expect(e.frame.width).toBeLessThanOrEqual(1.01)
      expect(e.frame.height).toBeLessThanOrEqual(1.01)
    }
  })

  // The 0–1 contract every consumer validates against (flow-runner and the MCP server refuse the whole tree
  // otherwise): an element partly scrolled out is clipped to the screen, one wholly off it is dropped — as Android.
  it('clips an element that runs off the screen and drops one wholly off it', () => {
    const text = [
      'Element subtree:',
      ' →Application, 0x1, pid: 1, label: \'Demo\'',
      '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
      '      Image, 0x3, {{-40.0, 100.0}, {80.0, 40.0}}, label: \'Carousel\'',
      '      Button, 0x4, {{100.0, 760.0}, {200.0, 80.0}}, label: \'Donuts\'',
      '      Button, 0x5, {{100.0, 900.0}, {200.0, 80.0}}, label: \'Social Feed\'',
    ].join('\n')
    const out = parseTreeText(text)
    expect(out.map((e) => e.label)).toEqual(['Carousel', 'Donuts'])
    expect(out[0]!.frame).toEqual({ x: 0, y: 0.125, width: 0.1, height: 0.05 })
    expect(out[1]!.frame).toEqual({ x: 0.25, y: 0.95, width: 0.5, height: 0.05 })
    for (const e of out) {
      expect(e.frame.x + e.frame.width).toBeLessThanOrEqual(1)
      expect(e.frame.y + e.frame.height).toBeLessThanOrEqual(1)
    }
  })

  it('never rounds an edge past the screen', () => {
    let seed = 1
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    const rows = Array.from({ length: 500 }, (_, i) => {
      const x = (rnd() - 0.2) * 400, y = (rnd() - 0.2) * 800
      return `      Button, 0x${i + 10}, {{${x.toFixed(3)}, ${y.toFixed(3)}}, {${(rnd() * 300 + 1).toFixed(3)}, ${(rnd() * 300 + 1).toFixed(3)}}}, label: 'b${i}'`
    })
    const out = parseTreeText(['Element subtree:', '    Window (Main), 0x2, {{0.0, 0.0}, {393.0, 852.0}}', ...rows].join('\n'))
    expect(out.length).toBeGreaterThan(100)
    for (const e of out) {
      expect(e.frame.x).toBeGreaterThanOrEqual(0)
      expect(e.frame.y).toBeGreaterThanOrEqual(0)
      expect(e.frame.x + e.frame.width).toBeLessThanOrEqual(1)
      expect(e.frame.y + e.frame.height).toBeLessThanOrEqual(1)
    }
  })

  it('extracts identifier-bearing rows (Echo Box) with normalized frame', () => {
    const echo = els.find((e) => e.identifier === 'Echo Box')
    expect(echo).toBeDefined()
    // {{0.0, 131.3}, {402.0, 66.4}} on a 402×874 window
    expect(echo!.frame.x).toBeCloseTo(0, 3)
    expect(echo!.frame.width).toBeCloseTo(1, 2)
    expect(echo!.label).toBe('Echo Box')
  })

  it('maps StaticText to role text and keeps its label', () => {
    const title = els.find((e) => e.role === 'text' && e.label === 'The App')
    expect(title).toBeDefined()
  })

  it('parses label even when a value field follows (scroll bar row)', () => {
    const bar = els.find((e) => e.label === 'Vertical scroll bar, 1 page')
    expect(bar).toBeDefined()
  })

  it('preserves the XCUITest type as rawRole', () => {
    const echo = els.find((e) => e.identifier === 'Echo Box')
    expect(echo!.rawRole).toBe('Other')
  })

  it('defaults enabled to true (debugDescription has no enabled field)', () => {
    expect(els.every((e) => e.enabled === true)).toBe(true)
  })
})

describe('parseTreeText field-boundary edge cases', () => {
  it('does not truncate a label containing an apostrophe', () => {
    const text = [
      'Element subtree:',
      " →Application, 0x1, pid: 1, label: 'App'",
      "    Window (Main), 0x2, {{0.0, 0.0}, {100.0, 200.0}}",
      "      Button, 0x3, {{0.0, 0.0}, {50.0, 20.0}}, label: 'Don't tap', value: on",
    ].join('\n')
    const els = parseTreeText(text)
    const btn = els.find((e) => e.role === 'button')
    expect(btn?.label).toBe("Don't tap")
  })

  // Lines as the runner served them for the tree measurement sample apps (iOS 26.5, Xcode 26.6).
  const sample = (...rows: string[]) => parseTreeText([
    'Element subtree:',
    " →Application, 0x1, pid: 1, label: 'Sample'",
    '    Window (Main), 0x2, {{0.0, 0.0}, {402.0, 874.0}}',
    ...rows,
  ].join('\n'))

  it('ends an identifier at a placeholder field', () => {
    const els = sample(
      "      TextField, 0x3, {{20.0, 120.0}, {362.0, 34.0}}, identifier: 'form.email', placeholderValue: 'Email'",
      "      SecureTextField, 0x4, {{20.0, 170.0}, {362.0, 34.0}}, identifier: 'form.password', placeholderValue: 'Password'",
    )
    expect(els.map((e) => e.identifier)).toEqual(['form.email', 'form.password'])
  })

  it('ends a label at a placeholder field', () => {
    const els = sample("      TextField, 0x3, {{20.0, 120.0}, {362.0, 34.0}}, identifier: 'q', label: 'Search', placeholderValue: 'Type here', value: abc")
    expect(els[0]).toMatchObject({ identifier: 'q', label: 'Search' })
  })

  it('reads the label of a selected element', () => {
    const els = sample(
      "      Button, 0x3, {{25.0, 795.0}, {98.0, 54.0}}, identifier: 'tab.form', label: 'Form'",
      "      Button, 0x4, {{279.0, 795.0}, {98.0, 54.0}}, identifier: 'tab.web', label: 'Web', Selected",
    )
    expect(els.map((e) => [e.identifier, e.label])).toEqual([['tab.form', 'Form'], ['tab.web', 'Web']])
  })

  // #1125: what a tap on a switch or a tab changed, where nothing else in the tree does — its expected effect.
  it('reads a switch that is on or off and a tab that is selected, and nothing for the rest', () => {
    const els = sample(
      "      Switch, 0x3, {{20.0, 250.0}, {362.0, 31.0}}, identifier: 'form.notify', label: 'Notifications', value: 1",
      "      Switch, 0x4, {{20.0, 300.0}, {362.0, 31.0}}, identifier: 'form.other', label: 'Other', value: 0",
      "      Button, 0x5, {{279.0, 795.0}, {98.0, 54.0}}, label: 'Web', Selected",
      "      TextField, 0x6, {{20.0, 120.0}, {362.0, 34.0}}, identifier: 'email', placeholderValue: 'Email', value: 1",
      "      Switch, 0x7, {{20.0, 350.0}, {362.0, 31.0}}, identifier: 'form.mixed', label: 'Mixed', value: 2",
    )
    expect(els.map((e) => [e.identifier ?? e.label, e.checked, e.selected ?? false])).toEqual([
      ['form.notify', true, false], ['form.other', false, false], ['Web', undefined, true], ['email', undefined, false],
      ['form.mixed', undefined, false],
    ])
  })

  it('reads an identifier followed only by state flags', () => {
    const els = sample("      Button, 0x3, {{25.0, 795.0}, {98.0, 54.0}}, identifier: 'tab.web', Selected, Focused")
    expect(els[0]?.identifier).toBe('tab.web')
  })

  it('still keeps an apostrophe inside a label that ends in a flag', () => {
    const els = sample("      Button, 0x3, {{0.0, 0.0}, {50.0, 20.0}}, label: 'Don't tap', Selected")
    expect(els[0]?.label).toBe("Don't tap")
  })

  it('reads a placeholder, and leaves the label empty when there is none', () => {
    const els = sample("      TextField, 0x3, {{20.0, 120.0}, {362.0, 34.0}}, placeholderValue: 'Nickname'")
    expect(els[0]).toMatchObject({ role: 'input', label: '', placeholder: 'Nickname' })
    expect(els[0]?.identifier).toBeUndefined()
  })

  it('keeps a typed field\'s placeholder and ignores the value', () => {
    // As the runner printed it for a field holding "abc" (iOS 26.5): the placeholder stays.
    const els = sample("      TextField, 0x3, {{20.0, 122.0}, {362.0, 34.0}}, identifier: 'form.email', placeholderValue: 'Email', value: abc, Keyboard Focused")
    expect(els[0]).toMatchObject({ identifier: 'form.email', label: '', placeholder: 'Email' })
  })

  it('reads every field of a line ending in a two-word flag', () => {
    const els = sample(
      "      TextField, 0x3, {{24.0, 269.0}, {226.0, 41.0}}, label: 'Web input', placeholderValue: 'Type here', value: Type here, Keyboard Focused, Focused",
      "      TextField, 0x4, {{24.0, 320.0}, {226.0, 41.0}}, identifier: 'q', label: 'Search', Keyboard Focused",
      "      TextField, 0x5, {{24.0, 370.0}, {226.0, 41.0}}, identifier: 'r', Keyboard Focused",
    )
    expect(els.map((e) => [e.identifier ?? null, e.label, e.placeholder ?? null])).toEqual([
      [null, 'Web input', 'Type here'],
      ['q', 'Search', null],
      ['r', '', null],
    ])
  })

  // `secure` is stated on every input so a missing one means "unknown", which a capture treats as secret.
  it('marks a SecureTextField secure and every other input not secure', () => {
    const els = sample(
      "      TextField, 0x3, {{20.0, 120.0}, {362.0, 34.0}}, identifier: 'form.email', placeholderValue: 'Email'",
      "      SecureTextField, 0x4, {{20.0, 170.0}, {362.0, 34.0}}, identifier: 'form.password', placeholderValue: 'Password'",
      "      Button, 0x5, {{20.0, 220.0}, {362.0, 34.0}}, identifier: 'go', label: 'Go'",
    )
    expect(els.map((e) => e.secure)).toEqual([false, true, undefined])
    expect('secure' in els[2]!).toBe(false)
  })

  it('reads text-input focus from the trailing flags only', () => {
    const els = sample(
      "      TextField, 0x3, {{20.0, 122.0}, {362.0, 34.0}}, identifier: 'form.email', placeholderValue: 'Email', value: abc, Keyboard Focused",
      "      TextField, 0x4, {{20.0, 170.0}, {362.0, 34.0}}, identifier: 'other', label: 'Tap, Keyboard Focused, then type'",
      "      TextField, 0x5, {{20.0, 220.0}, {362.0, 34.0}}, identifier: 'plain', Focused",
    )
    expect(els.map((e) => e.focused ?? null)).toEqual([true, null, null])
  })

  // As the runner printed them after typing three letters into the password field (iOS 26.5, Xcode 26.6), the UIKit
  // and SwiftUI samples alike: the masked value is unquoted, and the focus flag ends the line.
  it('reads a measured SecureTextField being typed into', () => {
    const els = sample(
      "      TextField, 0x115ce4500, {{20.0, 122.0}, {362.0, 34.0}}, identifier: 'form.email', placeholderValue: 'Email'",
      "      SecureTextField, 0x115ce4640, {{20.0, 172.0}, {362.0, 34.0}}, identifier: 'form.password', placeholderValue: 'Password', value: •••, Keyboard Focused",
    )
    expect(els.map((e) => [e.identifier, e.secure, e.focused ?? null, e.placeholder])).toEqual([
      ['form.email', false, null, 'Email'],
      ['form.password', true, true, 'Password'],
    ])
  })

  // A tab prints `Selected, Focused` and a focused button `Keyboard Focused` can only mean the hardware keyboard's
  // focus ring — neither is where typed text goes.
  it('never marks a non-input focused', () => {
    const els = sample(
      "      Button, 0x3, {{25.0, 795.0}, {98.0, 54.0}}, identifier: 'tab.web', Selected, Focused",
      "      Button, 0x4, {{125.0, 795.0}, {98.0, 54.0}}, identifier: 'tab.x', Keyboard Focused",
    )
    expect(els.map((e) => 'focused' in e)).toEqual([false, false])
  })

  it('leaves no placeholder on an element without one', () => {
    const els = sample("      Button, 0x3, {{0.0, 0.0}, {50.0, 20.0}}, identifier: 'ok', label: 'OK'")
    expect(els[0] && 'placeholder' in els[0]).toBe(false)
  })

  it('returns empty when there is no usable frame basis', () => {
    expect(parseTreeText('Element subtree:\n →Application, 0x1, pid: 1, label: \'App\'')).toEqual([])
  })

  // #1499: React Native lists each text twice on iOS, the second a child with the same frame and label. Nothing can
  // tell the two apart (a selector needed `index`, and the runner's reach tied them and answered `missing`).
  it('lists an element the app reports twice once (React Native text)', () => {
    const els = parseTreeText(readCapture('xcode26.6-running.txt'))
    const labels = els.map((e) => e.label)
    expect(labels.filter((l) => l === 'WEBDRIVER')).toHaveLength(1)
    expect(labels.filter((l) => l === 'Demo app for the appium-boilerplate')).toHaveLength(1)
    expect(labels.filter((l) => l === 'Vertical scroll bar, 1 page')).toHaveLength(1)
    const keys = els.map((e) => JSON.stringify(e))
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('collapses only an exact repeat, wherever it sits, and keeps the first', () => {
    const round = (n: number) => Math.round(n * 10000) / 10000
    const els = sample(
      "      StaticText, 0x3, {{40.0, 100.0}, {200.0, 20.0}}, label: 'LOGIN'",
      "        StaticText, 0x4, {{40.0, 100.0}, {200.0, 20.0}}, label: 'LOGIN'",
      // Same label and frame, another type: a web link's Link and StaticText (#1420) are told apart by role.
      "      Link, 0x5, {{40.0, 100.0}, {200.0, 20.0}}, label: 'LOGIN'",
      "      StaticText, 0x6, {{40.0, 130.0}, {200.0, 20.0}}, label: 'LOGIN'",
      "      StaticText, 0x7, {{40.0, 100.0}, {200.0, 20.0}}, label: 'Login'",
      "      StaticText, 0x8, {{40.0, 100.0}, {200.0, 20.0}}, identifier: 'login', label: 'LOGIN'",
      "      Button, 0x9, {{40.0, 200.0}, {200.0, 20.0}}, label: 'Go'",
      "      Button, 0xa, {{40.0, 200.0}, {200.0, 20.0}}, label: 'Go', Selected",
      "      Button, 0xb, {{40.0, 200.0}, {200.0, 20.0}}, label: 'Go'",
    )
    expect(els.map((e) => [e.rawRole, e.label, e.identifier ?? '', e.frame.y, e.selected ?? false])).toEqual([
      ['StaticText', 'LOGIN', '', round(100 / 874), false],
      ['Link', 'LOGIN', '', round(100 / 874), false],
      ['StaticText', 'LOGIN', '', round(130 / 874), false],
      ['StaticText', 'Login', '', round(100 / 874), false],
      ['StaticText', 'LOGIN', 'login', round(100 / 874), false],
      ['Button', 'Go', '', round(200 / 874), false],
      ['Button', 'Go', '', round(200 / 874), true],
    ])
  })
})

// A label with a line break is printed across lines, its continuation from the first column with no address. Captured
// live (Xcode 26.6, iOS 26.5, Safari on a page with `<br>`, a blank line, and a label holding the tail's section names
// and an element line), so a format change fails here.
describe('parseTreeText multi-line labels', () => {
  const capture = readCapture('xcode26.6-multiline-labels.txt')
  const { body } = splitInterfaceTurn(capture)
  const elements = parseTreeText(body)
  const labels = elements.map((e) => e.label)

  it('reads every element after a multi-line label, to the end of the screen', () => {
    // main stopped at `Bottom', Focused` and lost everything after the button, Safari's own toolbar included.
    expect(labels).toContain('After all')
    expect(labels).toContain('닫기')
    expect(elements.length).toBeGreaterThan(20)
  })

  it('keeps a label\'s line breaks, blank lines included', () => {
    expect(elements.find((e) => e.role === 'button' && e.label.startsWith('Top'))?.label).toBe('Top\nBottom')
    expect(labels).toContain('Alpha\n\nGamma')
    expect(labels).toContain('이제 이러한 항목을  메뉴에서 볼 수 있습니다.\n이 옵션은 언제든지 Safari 설정에서 변경할 수 있습니다.')
  })

  it('reads a label holding the tail\'s section names and an element line as one label, not as the tree\'s end', () => {
    expect(labels).toContain("Path to element:\nQuery chain:\nStaticText, 0x1234, {{0.0, 0.0}, {1.0, 1.0}}, label: 'fake'")
    expect(labels).not.toContain('fake')
  })

  it('still takes the frame and flags from the element\'s own line', () => {
    const top = elements.find((e) => e.label === 'Top\nBottom')!
    expect(top.frame.x).toBeGreaterThan(0)
    expect(top.rawRole).toBe('Button')
  })

  it('reads an identifier and a placeholder that run across lines the same way (synthetic)', () => {
    const [field] = parseTreeText([
      'Element subtree:',
      "    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}",
      "      TextView, 0x3, {{0.0, 0.0}, {400.0, 80.0}}, identifier: 'notes",
      "body', placeholderValue: 'Write",
      "here'",
    ].join('\n'))
    expect(field).toMatchObject({ identifier: 'notes\nbody', placeholder: 'Write\nhere' })
  })

  it('keeps an element\'s label and flags with blank or whitespace lines after it', () => {
    const [ok] = parseTreeText([
      'Element subtree:',
      '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
      "      Button, 0x3, {{0.0, 0.0}, {100.0, 40.0}}, label: 'OK', Selected",
      '   ',
      '',
      'Path to element:',
    ].join('\n'))
    expect(ok).toMatchObject({ label: 'OK', selected: true })
  })

  it('still rejects an unindented root with pid 0 when the header is missing', () => {
    const body = ['Application, 0x1, pid: 0', '    Window, 0x2, {{0.0, 0.0}, {400.0, 800.0}}', 'Query chain:'].join('\n')
    expect(validateTreeBody(body, 'com.real.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
  })

  it('ignores a label line that looks like the root once the root has been read', () => {
    const spoof = [
      'Element subtree:',
      " →Application, 0x1, pid: 42, label: 'App'",
      '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
      "      StaticText, 0x3, {{0.0, 0.0}, {100.0, 20.0}}, label: 'one",
      'Path to element:',
      " →Application, 0x9, pid: 0, label: 'Other'",
      "two'",
      "      Button, 0x4, {{0.0, 100.0}, {100.0, 40.0}}, label: 'OK'",
      'Path to element:',
      " →Application, 0x1, pid: 42, label: 'App'",
      'Query chain:',
      " →Find: Application 'com.real.app'",
      '  Output: {',
      "    Application, 0x5, pid: 42, label: 'App'",
      '  }',
    ].join('\n')
    expect(validateTreeBody(spoof, 'com.real.app')).toEqual({ ok: true, warnings: [] })
    expect(parseTreeText(spoof).map((e) => e.label)).toEqual(expect.arrayContaining(['OK']))
  })
})

describe('splitInterfaceTurn', () => {
  // Measured on an iPhone simulator: UIInterfaceOrientation 3 (landscape right) needs the framebuffer turned 270.
  it.each([[1, 0], [2, 180], [3, 270], [4, 90]] as const)('reads orientation %i as a %i° turn and keeps the tree', (o, turn) => {
    const { body, interfaceTurn } = splitInterfaceTurn(`TAPFLOW_INTERFACE_ORIENTATION ${o}\n${FIXTURE}`)
    expect(interfaceTurn).toBe(turn)
    expect(parseTreeText(body)).toEqual(parseTreeText(FIXTURE))
  })

  it('reads 0, an unknown value or no line as no information', () => {
    expect(splitInterfaceTurn(`TAPFLOW_INTERFACE_ORIENTATION 0\n${FIXTURE}`).interfaceTurn).toBeUndefined()
    expect(splitInterfaceTurn(`TAPFLOW_INTERFACE_ORIENTATION 7\n${FIXTURE}`).interfaceTurn).toBeUndefined()
    expect(splitInterfaceTurn(FIXTURE)).toEqual({ body: FIXTURE })
  })

  // parseTreeText's fallback for a body with no "Element subtree:" stops at the first line it cannot read, so a
  // header left on would turn such a tree into an empty one with nothing saying so.
  it('leaves a tree without "Element subtree:" parseable', () => {
    const bare = FIXTURE.slice(FIXTURE.indexOf('Element subtree:') + 'Element subtree:'.length).replace(/^\n/, '')
    const withHeader = splitInterfaceTurn(`TAPFLOW_INTERFACE_ORIENTATION 3\n${bare}`)
    expect(parseTreeText(withHeader.body).length).toBe(parseTreeText(bare).length)
    expect(parseTreeText(bare).length).toBeGreaterThan(0)
  })
})

// #1196: the height ÷ width of what the frames were divided by — the app's window, in its own upright interface.
describe('parseTreeTextWithAspect', () => {
  const tree = (window: string, ...rows: string[]) => ['Element subtree:', window, ...rows].join('\n')
  const button = "      Button, 0x3, {{10.0, 10.0}, {100.0, 40.0}}, label: 'OK'"

  it('is the window\'s, upright and in a landscape interface', () => {
    expect(parseTreeTextWithAspect(tree('    Window (Main), 0x2, {{0.0, 0.0}, {393.0, 852.0}}', button)).aspect).toBeCloseTo(852 / 393, 4)
    expect(parseTreeTextWithAspect(tree('    Window (Main), 0x2, {{0.0, 0.0}, {852.0, 393.0}}', button)).aspect).toBeCloseTo(393 / 852, 4)
  })

  it('is the largest frame\'s with no window, the basis the frames were divided by', () => {
    const read = parseTreeTextWithAspect(tree("    Other, 0x2, {{0.0, 0.0}, {820.0, 1180.0}}, label: 'root'", button))
    expect(read.aspect).toBeCloseTo(1180 / 820, 4)
    expect(read.hasWindow).toBe(false)
    expect(read.hasPositiveWindow).toBe(false)
    expect(read.elements).toEqual(parseTreeText(tree("    Other, 0x2, {{0.0, 0.0}, {820.0, 1180.0}}, label: 'root'", button)))
  })

  it('ignores negative-dimension frames when falling back to the largest frame', () => {
    const read = parseTreeTextWithAspect(tree(
      '    Other, 0x2, {{0.0, 0.0}, {-500.0, -900.0}}',
      button,
    ))
    expect(read.hasWindow).toBe(false)
    expect(read.hasPositiveWindow).toBe(false)
    expect(read.aspect).toBeCloseTo(40 / 100, 4)
    expect(read.elements).toHaveLength(1)
  })

  it('tracks Window presence and positive-size Window separately from largest-frame aspect fallback', () => {
    const framedAppOnly = parseTreeTextWithAspect(tree(' →Application, 0x1, {{0.0, 0.0}, {400.0, 800.0}}, pid: 73331'))
    expect(framedAppOnly.elements).toEqual([])
    expect(framedAppOnly.aspect).toBeCloseTo(2, 4)
    expect(framedAppOnly.hasWindow).toBe(false)
    expect(framedAppOnly.hasPositiveWindow).toBe(false)

    const zeroWindowOnly = parseTreeTextWithAspect(tree(
      ' →Application, 0x1, {{0.0, 0.0}, {400.0, 800.0}}, pid: 73331',
      '    Window (Main), 0x2, {{0.0, 0.0}, {0.0, 0.0}}',
    ))
    expect(zeroWindowOnly.aspect).toBeCloseTo(2, 4)
    expect(zeroWindowOnly.hasWindow).toBe(true)
    expect(zeroWindowOnly.hasPositiveWindow).toBe(false)

    const framelessWindow = parseTreeTextWithAspect(tree(
      ' →Application, 0x1, pid: 73331',
      '    Window (Main), 0x2',
      button,
    ))
    expect(framelessWindow.hasWindow).toBe(true)
    expect(framelessWindow.hasPositiveWindow).toBe(false)
    expect(framelessWindow.aspect).toBeCloseTo(40 / 100, 4)

    const emptyWindow = parseTreeTextWithAspect(tree(
      ' →Application, 0x1, pid: 73331',
      '    Window (Main), 0x2, {{0.0, 0.0}, {402.0, 874.0}}',
    ))
    expect(emptyWindow.elements).toEqual([])
    expect(emptyWindow.aspect).toBeCloseTo(874 / 402, 4)
    expect(emptyWindow.hasWindow).toBe(true)
    expect(emptyWindow.hasPositiveWindow).toBe(true)
  })

  it('skips a zero-size auxiliary Window in favor of a subsequent positive-size Window', () => {
    const read = parseTreeTextWithAspect(tree(
      '    Window, 0x1, {{0.0, 0.0}, {0.0, 0.0}}',
      '    Window (Main), 0x2, {{0.0, 0.0}, {393.0, 852.0}}',
      button,
    ))
    expect(read.aspect).toBeCloseTo(852 / 393, 4)
    expect(read.hasWindow).toBe(true)
    expect(read.hasPositiveWindow).toBe(true)
    expect(read.elements).toHaveLength(1)
  })
})

describe('validateTreeBody', () => {
  describe('real runner captures (Xcode 26.6 / iOS 26.5 and Xcode 27.1 / iOS 27.0)', () => {
    it('covers every captured fixture in __fixtures__/xcui-tree', () => {
      const onDisk = readdirSync(CAPTURE_DIR).filter((f) => f.endsWith('.txt')).sort()
      const tested = [...REJECTED_CAPTURES, ...ACCEPTED_CAPTURES].map((c) => c.file).sort()
      expect(tested).toEqual(onDisk)
    })

    it.each(REJECTED_CAPTURES)('rejects $file ($state) as not-running and flags bundleId mismatches', ({ file, bundleId }) => {
      const { body, interfaceTurn } = splitInterfaceTurn(readCapture(file))
      expect(interfaceTurn).toBeUndefined()
      expect(validateTreeBody(body, bundleId)).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody(body, 'com.other.app')).toEqual({
        ok: false,
        rejection: { kind: 'wrong-app', actualBundleId: bundleId },
      })
      expect(parseTreeTextWithAspect(body)).toEqual({ elements: [], hasWindow: false, hasPositiveWindow: false })
    })

    it.each(ACCEPTED_CAPTURES)('accepts $file ($state) for $bundleId with no warnings and rejects a different bundleId', ({ file, bundleId, kind }) => {
      const { body, interfaceTurn } = splitInterfaceTurn(readCapture(file))
      expect(interfaceTurn).toBe(0)
      expect(validateTreeBody(body, bundleId)).toEqual({ ok: true, warnings: [] })
      expect(validateTreeBody(body, 'com.other.app')).toEqual({
        ok: false,
        rejection: { kind: 'wrong-app', actualBundleId: bundleId },
      })

      const parsed = parseTreeTextWithAspect(body)
      expect(parsed.hasWindow).toBe(true)
      expect(parsed.hasPositiveWindow).toBe(true)
      expect(parsed.aspect).toBeGreaterThan(0)
      for (const e of parsed.elements) {
        expect(e.frame.x).toBeGreaterThanOrEqual(0)
        expect(e.frame.y).toBeGreaterThanOrEqual(0)
        expect(e.frame.x + e.frame.width).toBeLessThanOrEqual(1)
        expect(e.frame.y + e.frame.height).toBeLessThanOrEqual(1)
      }
      if (kind === 'empty') {
        expect(parsed.elements).toEqual([])
      } else if (kind === 'splash') {
        expect(parsed.elements.map((e) => [e.role, e.identifier])).toEqual([['image', 'SplashScreenLegacy']])
      } else if (kind === 'multiline') {
        expect(parsed.elements.length).toBeGreaterThan(20)
      } else {
        expect(parsed.elements.find((e) => e.identifier === 'Home-screen')).toBeDefined()
        expect(parsed.elements.find((e) => e.role === 'text' && e.label === 'WEBDRIVER')).toBeDefined()
        expect(parsed.elements.find((e) => e.role === 'button' && e.label === 'Home')?.selected).toBe(true)
      }
    })

    it('accepts the-app-tree.txt for its own bundleId with no warnings and rejects a different bundleId', () => {
      expect(validateTreeBody(FIXTURE, 'io.cloudgrey.the-app')).toEqual({ ok: true, warnings: [] })
      expect(validateTreeBody(FIXTURE, 'com.other.app')).toEqual({
        ok: false,
        rejection: { kind: 'wrong-app', actualBundleId: 'io.cloudgrey.the-app' },
      })
    })

    it('handles CRLF on every line including the final line', () => {
      const crlf = FIXTURE.split('\n').map((l) => `${l}\r\n`).join('')
      expect(validateTreeBody(crlf, 'io.cloudgrey.the-app')).toEqual({ ok: true, warnings: [] })
      expect(parseTreeText(crlf)).toEqual(parseTreeText(FIXTURE))

      const bareCrlf = splitInterfaceTurn(readCapture('xcode27-not-running.txt')).body.split('\n').map((l) => `${l}\r\n`).join('')
      expect(validateTreeBody(bareCrlf, 'org.wdiodemoapp')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
    })
  })

  // Shapes not emitted by Xcode 26.6 / 27.1 today, kept to guard against unobserved invalid states without
  // breaking if a future Xcode alters debugDescription wording.
  describe('defensive guard (synthetic future-regression cases)', () => {
    it('reads the trailing Query chain after Element subtree, ignoring matching text inside element labels', () => {
      const body = [
        "Attributes: Application, 0x1, pid: 10, label: 'Docs'",
        'Element subtree:',
        " →Application, 0x1, pid: 10, label: 'Docs'",
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
        "      StaticText, 0x3, {{10.0, 10.0}, {300.0, 40.0}}, label: 'Find: Application \'com.other\''",
        'Path to element:',
        " →Application, 0x1, pid: 10, label: 'Docs'",
        'Query chain:',
        " →Find: Application 'com.real.app'",
        '  Output: {',
        "    Application, 0x1, pid: 10, label: 'Docs'",
        '  }',
      ].join('\n')
      expect(validateTreeBody(body, 'com.real.app')).toEqual({ ok: true, warnings: [] })

      // Even if a multiline label embeds a fake Query chain for the requested app, the real trailing Query chain wins.
      const spoofed = [
        "Attributes: Application, 0x1, pid: 10, label: 'Other'",
        'Element subtree:',
        " →Application, 0x1, pid: 10, label: 'Other'",
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
        "      StaticText, 0x3, {{10.0, 10.0}, {300.0, 40.0}}, label: 'Example\nQuery chain:\n →Find: Application \'com.real.app\'\n  Output: {\n    Application, 0x1, pid: 10\n  }'",
        'Path to element:',
        " →Application, 0x1, pid: 10, label: 'Other'",
        'Query chain:',
        " →Find: Application 'com.other.app'",
        '  Output: {',
        "    Application, 0x1, pid: 10, label: 'Other'",
        '  }',
      ].join('\n')
      expect(validateTreeBody(spoofed, 'com.real.app')).toEqual({
        ok: false,
        rejection: { kind: 'wrong-app', actualBundleId: 'com.other.app' },
      })
    })

    it('rejects positive evidence of invalid responses: root pid: 0, empty Output, pid: 0 Output, and bundleId mismatch', () => {
      const base = [
        "Attributes: Application, 0x1, pid: 10, label: 'App'",
        'Element subtree:',
        " →Application, 0x1, pid: 10, label: 'App'",
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
        'Query chain:',
        " →Find: Application 'com.app'",
      ]
      // Complete inline live Output is accepted with no warnings.
      expect(validateTreeBody([...base, "  Output: { Application, 0x1, pid: 10, label: 'App' }"].join('\n'), 'com.app')).toEqual({ ok: true, warnings: [] })
      expect(validateTreeBody([...base, '  Output: { Application, pid: 10 }'].join('\n'), 'com.app')).toEqual({ ok: true, warnings: [] })

      // Empty / pid: 0 Outputs reject as not-running (even with trailing lines, unclosed blocks, or mixed entries).
      expect(validateTreeBody([...base, '  Output: {}'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...base, '  Output: {}', '  trailing line'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...base, '  Output: {', '  }'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...base, '  Output: { Application, pid: 0 }'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...base, '  Output: { Application, pid: 0'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...base, '  Output: {', '    Application, pid: 0', '  }'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...base, '  Output: {', '    Application, pid: 0'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...base, '  Output: {', "    Application, 0x1, pid: 10, label: 'App'", '    Application, pid: 0', '  }'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...base, '  Output: {', '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}', '    Application, pid: 0', '  }'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...base, '  Output: {', '    Application, pid: 0', '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}', '  }'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })

      // Root Application pid: 0 rejects even when Query chain is absent or unrecognized.
      expect(validateTreeBody([
        'Element subtree:',
        ' →Application, 0x1, pid: 0',
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
      ].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })

      expect(validateTreeBody([
        'Element subtree:',
        ' →Application, 0x1, {{0.0, 0.0}, {400.0, 800.0}}, pid: 0',
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
        'Query chain:',
        ' →Find: Application (bundleId: com.app)',
        '  Output: { Application, 0x1, pid: 10 }',
      ].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })

      // Unrecognized Find line still rejects when Output is empty or pid: 0.
      expect(validateTreeBody([
        'Element subtree:',
        " →Application, 0x1, pid: 10, label: 'App'",
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
        'Query chain:',
        ' →Find: App (com.app)',
        '  Output: {}',
      ].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })

      // Missing Find line still rejects when Output is empty.
      expect(validateTreeBody([
        'Element subtree:',
        " →Application, 0x1, pid: 10, label: 'App'",
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
        'Query chain:',
        '  Output: {}',
      ].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })

      // BundleId mismatch on a recognized Find line wins even if Output is missing or root has pid: 0.
      expect(validateTreeBody([
        'Element subtree:',
        ' →Application, 0x1, pid: 0',
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
        'Query chain:',
        " →Find: Application 'com.other.app'",
      ].join('\n'), 'com.app')).toEqual({
        ok: false,
        rejection: { kind: 'wrong-app', actualBundleId: 'com.other.app' },
      })
    })

    it('accepts with warnings when Query chain, Find, Output, or root line uses an unrecognized format', () => {
      const subtree = [
        "Attributes: Application, 0x1, pid: 10, label: 'App'",
        'Element subtree:',
        " →Application, 0x1, pid: 10, label: 'App'",
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
      ]
      const withFind = [...subtree, 'Query chain:', " →Find: Application 'com.app'"]

      // Slightly altered Find lines (future Xcode format drift).
      for (const findLine of [
        " →Find: App 'com.app'",
        ' →Find: Application "com.app"',
        ' →Find: Application (bundleId: com.app)',
        ' →Find: Descendants matching type Window',
      ]) {
        const res = validateTreeBody([
          ...subtree,
          'Query chain:',
          findLine,
          '  Output: {',
          "    Application, 0x1, pid: 10, label: 'App'",
          '  }',
        ].join('\n'), 'com.app')
        expect(res).toEqual({ ok: true, warnings: [expect.stringMatching(/Find/i)] })
      }

      // Missing Query chain section.
      expect(validateTreeBody(subtree.join('\n'), 'com.app')).toEqual({
        ok: true,
        warnings: [expect.stringMatching(/Query chain/i)],
      })

      // Missing Output block right after Find (EOF or blank lines only).
      expect(validateTreeBody(withFind.join('\n'), 'com.app')).toEqual({
        ok: true,
        warnings: [expect.stringMatching(/Output/i)],
      })
      expect(validateTreeBody([...withFind, '', '   '].join('\n'), 'com.app')).toEqual({
        ok: true,
        warnings: [expect.stringMatching(/Output/i)],
      })

      // Unrecognized / unclosed / non-Application / trailing Output lines warn and accept.
      for (const outputLines of [
        ['  Output: { Application, 0x1, pid: 10'],
        ['  Output: { Application, 0x1, pid: 10 } trailing'],
        ['  Output: { Application, 0x1, pid: 10 }', '  →Find: Descendants matching type Window'],
        ['  Output: {', '    Application, 0x1, pid: 10', '  }', '  →Find: Descendants matching type Window'],
        ['  Output: garbage'],
        ['  →Find: Descendants matching type Window'],
        ['  Output: {', '    Application, 0x1, pid: 10'],
        ['  Output: { Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}} }'],
        ['  Output: {', '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}', '  }'],
        ["  Output: { Application, 0x1, label: 'Spoof, pid: 42' }"],
        ['  Output: {', "    Application, 0x1, pid: 10, label: 'App'", '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}', '  }'],
      ]) {
        const res = validateTreeBody([...withFind, ...outputLines].join('\n'), 'com.app')
        expect(res).toEqual({ ok: true, warnings: [expect.stringMatching(/Output/i)] })
      }

      // Root line with a label containing `pid: 0` (and no real pid field) warns rather than falsely rejecting.
      expect(validateTreeBody([
        'Element subtree:',
        " →Application, 0x1, label: 'Spoof, pid: 0'",
        '    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}',
        'Query chain:',
        " →Find: Application 'com.app'",
        '  Output: { Application, 0x1, pid: 10 }',
      ].join('\n'), 'com.app')).toEqual({
        ok: true,
        warnings: [expect.stringMatching(/root Application/i)],
      })

      // Bare tree starting directly at Application (without Element subtree header) warns and accepts if live,
      // and still rejects on pid: 0.
      const bare = FIXTURE.slice(FIXTURE.indexOf('Element subtree:') + 'Element subtree:'.length).replace(/^\n/, '')
      expect(validateTreeBody(bare, 'io.cloudgrey.the-app')).toEqual({
        ok: true,
        warnings: [expect.stringMatching(/Element subtree/i)],
      })
      expect(validateTreeBody(' →Application, 0x1, pid: 0\n    Window (Main), 0x2, {{0.0, 0.0}, {400.0, 800.0}}', 'com.app')).toEqual({
        ok: false,
        rejection: { kind: 'not-running' },
      })
    })

    it('classifies bare Query chain Output variants without Element subtree', () => {
      const bare = ['Query chain:', " →Find: Application 'com.app'"]
      expect(validateTreeBody([...bare, '  Output: {}'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...bare, '  Output: { Application, pid: 0 }'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      expect(validateTreeBody([...bare, '  Output: {', '  }'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'not-running' } })
      // A live pid Output with no Element subtree is inconsistent / truncated → malformed.
      expect(validateTreeBody([...bare, '  Output: { Application, 0x1, pid: 10 }'].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'malformed' } })
      expect(validateTreeBody(['No matches found', ...bare].join('\n'), 'com.app')).toEqual({ ok: false, rejection: { kind: 'malformed' } })
      expect(validateTreeBody('Could not snapshot Application, pid: 1', 'com.app')).toEqual({ ok: false, rejection: { kind: 'malformed' } })
      expect(validateTreeBody("Attributes: Application, 0x1, pid: 10, label: 'App'", 'com.app')).toEqual({ ok: false, rejection: { kind: 'malformed' } })
    })
  })
})

// A-2 of #1095's replay plan: a SpringBoard alert is in no app's tree, so the runner appends it. Captured on Xcode 26.6
// / iOS 26.5 with Maps' location prompt up (Korean device), through the runner's `/tree`.
describe('a system alert over the app', () => {
  const capture = readFileSync(join(import.meta.dirname, '..', '__fixtures__', 'xcode26.6-system-alert.txt'), 'utf-8')

  it('is split off before the app\'s tree is judged, whose query chain names SpringBoard', () => {
    const { body: withAlert } = splitInterfaceTurn(capture)
    expect(validateTreeBody(withAlert, 'com.apple.Maps')).toMatchObject({ ok: false })
    const { body, alert } = splitSystemAlert(withAlert)
    expect(alert).toMatch(/^Attributes: Alert, /)
    expect(validateTreeBody(body, 'com.apple.Maps')).toEqual({ ok: true, warnings: [] })
  })

  it('lists the alert\'s buttons after the app\'s elements, in the app\'s window', () => {
    const { body: withAlert } = splitInterfaceTurn(capture)
    const { body, alert } = splitSystemAlert(withAlert)
    const own = parseTreeTextWithAspect(body).elements
    const both = parseTreeTextWithAspect(body, alert)
    expect(both.elements.slice(0, own.length)).toEqual(own)
    const deny = both.elements.find((e) => e.label === '허용 안 함')
    expect(deny).toMatchObject({ role: 'button', rawRole: 'Button' })
    // {{57, 560}, {288, 48}} in a 402 × 874 window.
    expect(deny!.frame).toEqual({ x: round(57 / 402), y: round(560 / 874), width: expect.closeTo(288 / 402, 3), height: expect.closeTo(48 / 874, 3) })
    expect(both.aspect).toBe(parseTreeTextWithAspect(body).aspect)
  })

  it('is split at its own marker when its text holds a marker line', () => {
    const { body: withAlert } = splitInterfaceTurn(capture)
    const forged = withAlert.replace(/(Attributes: Alert, [^\n]*)/, '$1\nTAPFLOW_SYSTEM_ALERT\nnot an alert')
    expect(forged).not.toBe(withAlert)
    const { body, alert } = splitSystemAlert(forged)
    expect(alert).toMatch(/^Attributes: Alert, /)
    expect(validateTreeBody(body, 'com.apple.Maps')).toEqual({ ok: true, warnings: [] })
  })

  it('is not taken from a label that holds the marker', () => {
    const forged = 'Element subtree:\n →Application, 0x1, pid: 7\n    Window, 0x2, {{0.0, 0.0}, {402.0, 874.0}}\n      StaticText, 0x3, {{0.0, 0.0}, {10.0, 10.0}}, label: \'a\nTAPFLOW_SYSTEM_ALERT\nb\''
    expect(splitSystemAlert(forged)).toEqual({ body: forged })
  })
})
const round = (n: number): number => Math.round(n * 10000) / 10000
