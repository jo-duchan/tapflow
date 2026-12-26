import { describe, it, expect } from 'vitest'
import { dumpRootFloats, parseUiAutomatorDump, parseUiAutomatorTree } from '../uiTree.js'
import { parseHit, seenAt, type HitNode } from '../touchObservation.js'

const attrs = (over: Record<string, string> = {}): string => {
  const base: Record<string, string> = {
    'index': '0', 'text': '', 'resource-id': '', 'class': 'android.view.View',
    'package': 'com.example.app', 'content-desc': '', 'checkable': 'false',
    'checked': 'false', 'clickable': 'false', 'enabled': 'true',
    'focusable': 'false', 'focused': 'false', 'scrollable': 'false',
    'long-clickable': 'false', 'password': 'false', 'selected': 'false',
    'bounds': '[0,0][0,0]',
  }
  return Object.entries({ ...base, ...over })
    .map(([k, v]) => `${k}="${v}"`)
    .join(' ')
}

const round = (n: number): number => Math.round(n * 10000) / 10000

// 1080x2400 root, matching a typical portrait emulator
const wrap = (inner: string): string =>
  `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n` +
  `<hierarchy rotation="0">\n` +
  `<node ${attrs({ class: 'android.widget.FrameLayout', bounds: '[0,0][1080,2400]' })}>\n` +
  inner +
  `\n</node>\n</hierarchy>`

describe('parseUiAutomatorDump', () => {
  it('maps a clickable Button to the unified schema with a 0-1 normalized frame', () => {
    const xml = wrap(
      `<node ${attrs({
        class: 'android.widget.Button', text: 'Login',
        'resource-id': 'com.example.app:id/login',
        clickable: 'true', bounds: '[270,1200][810,1350]',
      })} />`,
    )
    const [el] = parseUiAutomatorDump(xml)
    expect(el).toEqual({
      role: 'button',
      label: 'Login',
      identifier: 'com.example.app:id/login',
      frame: { x: 0.25, y: 0.5, width: 0.5, height: 0.0625 },
      enabled: true,
      rawRole: 'android.widget.Button',
    })
  })

  it('derives screen size from the root node so landscape dumps normalize correctly', () => {
    const xml =
      `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n` +
      `<hierarchy rotation="1">\n` +
      `<node ${attrs({ class: 'android.widget.FrameLayout', bounds: '[0,0][2400,1080]' })}>\n` +
      `<node ${attrs({ class: 'android.widget.Button', text: 'OK', clickable: 'true', bounds: '[600,270][1800,810]' })} />\n` +
      `</node>\n</hierarchy>`
    const [el] = parseUiAutomatorDump(xml)
    expect(el.frame).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 })
  })

  // Measured on Pixel_9_tapflow (Android 14): with an AlertDialog in front the dump's root is the dialog's window.
  const dialog =
    `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n` +
    `<hierarchy rotation="0">\n` +
    `<node ${attrs({ class: 'android.widget.FrameLayout', bounds: '[28,955][1052,1469]' })}>\n` +
    `<node ${attrs({ class: 'android.widget.Button', text: 'OK', clickable: 'true', bounds: '[830,1290][1000,1410]' })} />\n` +
    `</node>\n</hierarchy>`

  it('places a dialog\'s elements on the screen, by the screen\'s size, when the dialog\'s window is the root', () => {
    expect(dumpRootFloats(dialog)).toBe(true)
    const [ok] = parseUiAutomatorDump(dialog, { width: 1080, height: 2424 })
    expect(round(ok!.frame!.y + ok!.frame!.height / 2)).toBeCloseTo(1350 / 2424, 3)
    expect(round(ok!.frame!.x + ok!.frame!.width / 2)).toBeCloseTo(915 / 1080, 3)
  })

  // Pre-PR review: a size read across a turn (portrait) for a landscape dialog would clip the dump; the root decides.
  it('keeps the root\'s size when the dialog does not fit the size it is given', () => {
    const landscape = dialog.replace('[28,955][1052,1469]', '[600,100][1800,980]').replace('[830,1290][1000,1410]', '[1500,800][1700,950]')
    const [ok] = parseUiAutomatorDump(landscape, { width: 1080, height: 2424 })
    expect(round(ok!.frame!.x + ok!.frame!.width / 2)).toBeCloseTo(1600 / 1800, 3)
  })

  it('keeps the root\'s size for a dump of the screen, whatever size it is given', () => {
    expect(dumpRootFloats(wrap(''))).toBe(false)
    const xml = wrap(`<node ${attrs({ class: 'android.widget.Button', text: 'Login', clickable: 'true', bounds: '[270,1200][810,1350]' })} />`)
    // A size from before a turn must not stretch a dump the root already says the shape of.
    expect(parseUiAutomatorDump(xml, { width: 2400, height: 1080 })[0]!.frame).toEqual({ x: 0.25, y: 0.5, width: 0.5, height: 0.0625 })
  })

  it('keeps text-bearing and interactive nodes, drops inert containers and zero-area nodes', () => {
    const xml = wrap(
      [
        `<node ${attrs({ class: 'android.widget.LinearLayout', bounds: '[0,0][1080,2400]' })} />`,
        `<node ${attrs({ class: 'android.widget.TextView', text: 'Welcome', bounds: '[0,100][1080,200]' })} />`,
        `<node ${attrs({ class: 'android.view.View', clickable: 'true', bounds: '[0,300][1080,400]' })} />`,
        `<node ${attrs({ class: 'android.widget.Button', text: 'Ghost', clickable: 'true', bounds: '[500,500][500,600]' })} />`,
      ].join('\n'),
    )
    const els = parseUiAutomatorDump(xml)
    expect(els.map((e) => e.label)).toEqual(['Welcome', ''])
    expect(els[0].role).toBe('text')
    expect(els[1].role).toBe('other')
  })

  it('keeps a node that has an id even when it is neither clickable nor labelled', () => {
    // As a Compose app dumped them (Android 14): a Slider, and the selected item of a navigation bar, which
    // reports `selected` and drops `clickable`.
    const xml = wrap(
      [
        `<node ${attrs({ class: 'android.widget.SeekBar', 'resource-id': 'form.volume', focusable: 'true', bounds: '[27,1089][1053,1205]' })} />`,
        `<node ${attrs({ class: 'android.view.View', 'resource-id': 'tab.form', selected: 'true', focusable: 'true', bounds: '[0,2127][255,2337]' })} />`,
        `<node ${attrs({ class: 'android.widget.LinearLayout', bounds: '[0,0][1080,2400]' })} />`,
        // The window's decor carries ids too, and is left out.
        `<node ${attrs({ class: 'android.widget.FrameLayout', 'resource-id': 'android:id/content', bounds: '[0,0][1080,2337]' })} />`,
        `<node ${attrs({ class: 'android.view.View', 'resource-id': 'android:id/navigationBarBackground', bounds: '[0,2337][1080,2400]' })} />`,
        // A framework id that names a real target is kept.
        `<node ${attrs({ class: 'android.widget.ProgressBar', 'resource-id': 'android:id/progress', bounds: '[500,1000][580,1080]' })} />`,
      ].join('\n'),
    )
    const els = parseUiAutomatorDump(xml)
    expect(els.map((e) => [e.identifier, e.role])).toEqual([
      ['form.volume', 'slider'], ['tab.form', 'other'], ['android:id/progress', 'other'],
    ])
  })

  // #1125: what a tap on a switch or a tab changed, where nothing else in the tree does — its expected effect.
  it('reads a switch that is on or off and a selected tab, and nothing for a node that cannot be checked', () => {
    const xml = wrap([
      `<node ${attrs({ class: 'android.widget.Switch', 'resource-id': 'form.notify', checkable: 'true', checked: 'true', clickable: 'true', bounds: '[880,950][1030,1040]' })} />`,
      `<node ${attrs({ class: 'android.widget.Switch', 'resource-id': 'form.other', checkable: 'true', clickable: 'true', bounds: '[880,1050][1030,1140]' })} />`,
      `<node ${attrs({ class: 'android.view.View', 'resource-id': 'tab.form', selected: 'true', focusable: 'true', bounds: '[0,2127][255,2337]' })} />`,
    ].join('\n'))
    expect(parseUiAutomatorDump(xml).map((e) => [e.identifier, e.checked, e.selected ?? false])).toEqual([
      ['form.notify', true, false], ['form.other', false, false], ['tab.form', undefined, true],
    ])
  })

  it('never lets a frame reach past the screen by rounding', () => {
    // Flush with the bottom edge at the bounds an Android 14 emulator's navigation bar had: rounding y and height
    // apart gave y + height = 1.0001 and the whole tree was refused. Any clickable bottom bar reached it.
    const xml = wrap(`<node ${attrs({ class: 'android.widget.Button', text: 'Bottom bar', clickable: 'true', bounds: '[0,2337][1080,2400]' })} />`)
    const [el] = parseUiAutomatorDump(xml)
    expect(el.frame.y + el.frame.height).toBeLessThanOrEqual(1)
    let seed = 7
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    const rows = Array.from({ length: 400 }, () => {
      const x1 = Math.floor(rnd() * 1079), y1 = Math.floor(rnd() * 2399)
      const x2 = x1 + 1 + Math.floor(rnd() * (1080 - x1)), y2 = y1 + 1 + Math.floor(rnd() * (2400 - y1))
      return `<node ${attrs({ class: 'android.widget.Button', text: 'b', clickable: 'true', bounds: `[${x1},${y1}][${x2},${y2}]` })} />`
    })
    for (const e of parseUiAutomatorDump(wrap(rows.join('\n')))) {
      expect(e.frame.x + e.frame.width).toBeLessThanOrEqual(1)
      expect(e.frame.y + e.frame.height).toBeLessThanOrEqual(1)
    }
  })

  it('maps the closed role vocabulary from widget classes', () => {
    const cases: Array<[string, string]> = [
      ['android.widget.EditText', 'input'],
      ['androidx.appcompat.widget.AppCompatEditText', 'input'],
      ['android.widget.CheckBox', 'checkbox'],
      ['android.widget.RadioButton', 'checkbox'],
      ['android.widget.Switch', 'switch'],
      ['android.widget.ToggleButton', 'switch'],
      ['android.widget.SeekBar', 'slider'],
      ['com.google.android.material.tabs.TabLayout$TabView', 'tab'],
      ['android.widget.ImageButton', 'button'],
      ['android.widget.ImageView', 'image'],
      ['androidx.recyclerview.widget.RecyclerView', 'list'],
      ['android.widget.ListView', 'list'],
      ['android.widget.ScrollView', 'list'],
      ['android.widget.TextView', 'text'],
      ['android.view.ViewGroup', 'other'],
    ]
    const xml = wrap(
      cases
        .map(([cls], i) =>
          `<node ${attrs({ class: cls, text: 'x', clickable: 'true', bounds: `[0,${i * 100}][100,${i * 100 + 50}]` })} />`)
        .join('\n'),
    )
    const els = parseUiAutomatorDump(xml)
    expect(els.map((e) => e.role)).toEqual(cases.map(([, role]) => role))
    expect(els.map((e) => e.rawRole)).toEqual(cases.map(([cls]) => cls))
  })

  it('clips partially off-screen bounds into 0-1 and drops fully off-screen nodes', () => {
    const xml = wrap(
      [
        // scrolled half above the top edge → y clipped to 0
        `<node ${attrs({ class: 'android.widget.Button', text: 'Top', clickable: 'true', bounds: '[0,-100][1080,100]' })} />`,
        // extends past the bottom edge → height clipped to the screen
        `<node ${attrs({ class: 'android.widget.Button', text: 'Bottom', clickable: 'true', bounds: '[0,2300][1080,2600]' })} />`,
        // entirely off-screen → dropped
        `<node ${attrs({ class: 'android.widget.Button', text: 'Gone', clickable: 'true', bounds: '[0,2400][1080,2600]' })} />`,
      ].join('\n'),
    )
    const els = parseUiAutomatorDump(xml)
    expect(els.map((e) => e.label)).toEqual(['Top', 'Bottom'])
    // The far edge is rounded down (see "never lets a frame reach past the screen"), so a height that rounds up
    // on its own comes out a step lower: 100/2400 is 0.0417 rounded, 0.0416 as the parser writes it.
    expect(els[0].frame).toEqual({ x: 0, y: 0, width: 1, height: 0.0416 })
    expect(els[1].frame).toEqual({ x: 0, y: round(2300 / 2400), width: 1, height: 0.0417 })
  })

  it('falls back to content-desc when text is empty and omits empty identifiers', () => {
    const xml = wrap(
      `<node ${attrs({
        class: 'android.widget.ImageButton', 'content-desc': 'Open menu',
        clickable: 'true', bounds: '[0,0][108,108]',
      })} />`,
    )
    const [el] = parseUiAutomatorDump(xml)
    expect(el.label).toBe('Open menu')
    expect(el.identifier).toBeUndefined()
  })

  it('decodes XML entities in text and content-desc', () => {
    const xml = wrap(
      `<node ${attrs({
        class: 'android.widget.TextView', text: 'Tom &amp; Jerry &lt;3 &quot;hi&quot;',
        bounds: '[0,0][500,100]',
      })} />`,
    )
    expect(parseUiAutomatorDump(xml)[0].label).toBe('Tom & Jerry <3 "hi"')
  })

  it('reflects enabled="false"', () => {
    const xml = wrap(
      `<node ${attrs({
        class: 'android.widget.Button', text: 'Pay', clickable: 'true',
        enabled: 'false', bounds: '[0,0][500,100]',
      })} />`,
    )
    expect(parseUiAutomatorDump(xml)[0].enabled).toBe(false)
  })

  it('throws on output that is not a uiautomator hierarchy', () => {
    expect(() => parseUiAutomatorDump('ERROR: could not get idle state.')).toThrow()
    expect(() => parseUiAutomatorDump('')).toThrow()
  })
})
describe('secure and focused', () => {
  const field = (over: Record<string, string>) =>
    `<node ${attrs({ class: 'android.widget.EditText', clickable: 'true', bounds: '[0,100][1080,200]', ...over })} />`

  // `secure` is stated on every input so a missing one means "unknown", which a capture treats as secret.
  it('states secure on every input, true only for a password field', () => {
    const els = parseUiAutomatorDump(wrap([
      field({ text: 'Email' }),
      field({ text: '••••', password: 'true' }),
      `<node ${attrs({ class: 'android.widget.Button', text: 'Go', clickable: 'true', bounds: '[0,300][1080,400]' })} />`,
    ].join('\n')))
    expect(els.map((e) => e.secure)).toEqual([false, true, undefined])
    expect('secure' in els[2]!).toBe(false)
  })

  it('keeps a password node that has nothing else to keep it, and marks it secure', () => {
    const els = parseUiAutomatorDump(wrap(
      `<node ${attrs({ class: 'android.view.View', password: 'true', bounds: '[0,100][1080,200]' })} />`,
    ))
    expect(els).toHaveLength(1)
    expect(els[0]).toMatchObject({ role: 'other', secure: true })
    // Focused too, when it says so: this is the field typing goes to, whatever its class.
    const focused = parseUiAutomatorDump(wrap(
      `<node ${attrs({ class: 'android.view.View', password: 'true', focused: 'true', bounds: '[0,100][1080,200]' })} />`,
    ))
    expect(focused[0]).toMatchObject({ secure: true, focused: true })
  })

  // As `uiautomator dump` printed them on Pixel_6_tapflow (Android 14), Compose sample app, after typing into the
  // password field: masked text, `password` and `focused` on the field only, and no `hint` attribute at all.
  it('reads a measured Compose dump', () => {
    const els = parseUiAutomatorDump(wrap([
      '<node index="0" text="" resource-id="form.email" class="android.widget.EditText" package="dev.tapflow.sample.compose" content-desc="" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" long-clickable="true" password="false" selected="false" bounds="[53,538][1027,685]" />',
      '<node index="1" text="••••••••" resource-id="form.password" class="android.widget.EditText" package="dev.tapflow.sample.compose" content-desc="" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="true" scrollable="false" long-clickable="true" password="true" selected="false" bounds="[53,727][1027,874]" />',
    ].join('\n')))
    expect(els.map((e) => [e.identifier, e.secure, e.focused ?? null])).toEqual([
      ['form.email', false, null],
      ['form.password', true, true],
    ])
  })

  // A WebView or Compose host reports `focused` beside the field inside it; only the field receives typing.
  it('marks focus on an input only', () => {
    const els = parseUiAutomatorDump(wrap([
      `<node ${attrs({ class: 'android.webkit.WebView', focused: 'true', scrollable: 'true', bounds: '[0,0][1080,2400]' })} />`,
      field({ text: 'Email', focused: 'true' }),
      field({ text: 'Name' }),
    ].join('\n')))
    expect(els.map((e) => [e.role, e.focused ?? null])).toEqual([['other', null], ['input', true], ['input', null]])
  })
})


// The tree's aspect (#1196): the height ÷ width of the size its frames were divided by, so a frame's own shape can be
// read in pixels. The floating dialog has three different ratios — the screen's, the root's extents (x2/y2) and the
// dialog's own — so a basis taken from the wrong one shows.
describe('parseUiAutomatorTree aspect', () => {
  it('is the root\'s, upright and turned', () => {
    expect(parseUiAutomatorTree(wrap('')).aspect).toBeCloseTo(2400 / 1080, 4)
    const landscape = wrap('').replace('[0,0][1080,2400]', '[0,0][2400,1080]')
    expect(parseUiAutomatorTree(landscape).aspect).toBeCloseTo(1080 / 2400, 4)
  })

  it('is the screen\'s when a dialog floats and its elements are placed on the screen', () => {
    const dialog =
      `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<hierarchy rotation="0">\n` +
      `<node ${attrs({ class: 'android.widget.FrameLayout', bounds: '[28,955][1052,1469]' })}>\n` +
      `<node ${attrs({ class: 'android.widget.Button', text: 'OK', clickable: 'true', bounds: '[830,1290][1000,1410]' })} />\n` +
      `</node>\n</hierarchy>`
    const read = parseUiAutomatorTree(dialog, { width: 1080, height: 2424 })
    expect(read.aspect).toBeCloseTo(2424 / 1080, 4)
    expect(read.elements).toEqual(parseUiAutomatorDump(dialog, { width: 1080, height: 2424 }))
  })
})

/** What `Hit.java` would send for a touch on each control of a dump, put through `seenAt`. */
function titlesFromHits(xml: string): Array<string | undefined> {
  const nodes: Array<HitNode & { p: number }> = []
  const open: number[] = []
  for (const tag of xml.matchAll(/<node\b([^>]*?)(\/?)>|<\/node>/g)) {
    if (tag[1] === undefined) { open.pop(); continue }
    const a = Object.fromEntries([...tag[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]!.replaceAll('&amp;', '&')]))
    const on = (k: string, bit: number) => (a[k] === 'true' ? bit : 0)
    const secret = a['password'] === 'true' || /EditText/.test(a['class'] ?? '')
    nodes.push({
      c: a['class'], id: a['resource-id'], ...(secret ? {} : { t: a['text'], d: a['content-desc'] }), p: open.at(-1) ?? -1,
      k: on('clickable', 1) | on('long-clickable', 2) | (/EditText/.test(a['class'] ?? '') ? 4 : 0) | on('password', 8) | on('scrollable', 16) | on('checkable', 32) | on('checked', 64),
      b: a['bounds']!.match(/-?\d+/g)!.map(Number) as HitNode['b'],
    })
    if (!tag[2]) open.push(nodes.length - 1)
  }
  const within = (i: number, top: number): boolean => i === top || (i > top && within(nodes[i]!.p, top))
  return nodes.flatMap((n, i) => {
    if (!(n.k! & 32)) return []
    const branch: HitNode[] = []
    for (let k = i; k >= 0; k = nodes[k]!.p) branch.push(nodes[k]!)
    let top = i
    while (top >= 0 && !(nodes[top]!.k! & 3)) top = nodes[top]!.p
    if (top < 0) top = i
    const inRow = nodes.flatMap((_, k) => (within(k, top) ? [k] : []))
    const row = n.t || n.d ? undefined : { at: inRow.indexOf(i), n: inRow.map((k) => ({ ...nodes[k]!, p: k === top ? -1 : inRow.indexOf(nodes[k]!.p) })) }
    const hit = parseHit(JSON.stringify({ rx: 1, done: 2, w: 1080, h: 2400, type: 1, pkg: 'app', branch, row }))!
    const seen = seenAt(hit, 'app')
    return [seen?.kind === 'app' ? seen.observation.rowLabel : undefined]
  })
}

describe('rowLabel — the title of the row an unnamed control belongs to', () => {
  const node = (over: Record<string, string>, inner = ''): string => inner ? `<node ${attrs(over)}>${inner}</node>` : `<node ${attrs(over)} />`
  const text = (t: string, over: Record<string, string> = {}) => node({ class: 'android.widget.TextView', text: t, 'resource-id': 'android:id/title', bounds: '[60,1020][600,1080]', ...over })
  const summary = (t: string) => text(t, { 'resource-id': 'android:id/summary', bounds: '[60,1090][600,1130]' })
  const box = (over: Record<string, string> = {}, inner = '') => node({ class: 'android.widget.Switch', 'resource-id': 'android:id/switch_widget', checkable: 'true', bounds: '[900,1030][1020,1110]', ...over }, inner)
  /** A settings row, as `date.xml` has it: the row takes the touch, the switch in a frame of its own does not. */
  const row = (inner: string, over: Record<string, string> = {}) => node({ class: 'android.widget.LinearLayout', clickable: 'true', bounds: '[0,1000][1080,1140]', ...over }, inner)
  const frame = (inner: string) => node({ class: 'android.widget.LinearLayout', 'resource-id': 'android:id/widget_frame', bounds: '[880,1000][1080,1140]' }, inner)
  /** Each control's title in the tree, held to the one a touch on it is reported with (`Hit.row`, as the jar sends it). */
  const titles = (xml: string) => {
    const got = parseUiAutomatorDump(xml).filter((e) => e.checked !== undefined).map((e) => e.rowLabel)
    // A dump cut short has no counterpart: a row is sent whole or not at all.
    if (xml.match(/<node\b[^>]*[^/]>/g)?.length === xml.match(/<\/node>/g)?.length) expect(titlesFromHits(xml)).toEqual(got)
    return got
  }

  it('is the title of a settings row, not its summary, and leaves every label as it was', () => {
    const els = parseUiAutomatorDump(wrap(row(text('Bold text') + summary('For reading') + frame(box()))))
    expect(els.filter((e) => e.rowLabel !== undefined)).toEqual([expect.objectContaining({ role: 'switch', label: '', rowLabel: 'Bold text' })])
    expect(els.map((e) => e.label).filter(Boolean)).toEqual(['Bold text', 'For reading'])
  })

  it('is each row\'s own, and a box before its text is titled too', () => {
    const at = (y: number) => ({ bounds: `[0,${y}][1080,${y + 140}]` })
    expect(titles(wrap(row(text('One') + frame(box()), at(1000)) + row(box() + text('Two &amp; three'), at(1140))))).toEqual(['One', 'Two & three'])
  })

  it('is the text inside a control that is its own row, as a Compose toggleable is', () => {
    const compose = node({ checkable: 'true', clickable: 'true', bounds: '[0,433][1080,580]' }, text('Toggle row', { 'resource-id': '' }) + text('Its summary', { 'resource-id': '' }) + node({ bounds: '[0,433][1080,580]' }))
    expect(titles(wrap(compose))).toEqual(['Toggle row'])
  })

  it('stays when a selected radio row stops taking touches, and is not the text of what is around it', () => {
    const radio = node({ checkable: 'true', checked: 'true', bounds: '[0,1000][1080,1140]' }, text('Radio row', { 'resource-id': '' }))
    expect(titles(wrap(radio))).toEqual(['Radio row'])
    expect(titles(wrap(row(text('Heading') + radio, { bounds: '[0,900][1080,2000]' })))).toEqual(['Radio row'])
  })

  it.each([
    ['the control has a name', row(text('Dark theme') + box({ 'content-desc': 'Dark theme' }))],
    ['the row has another control', row(text('A') + box() + box({ bounds: '[700,1030][820,1110]' }))],
    ['the row has something else to press', row(text('A') + box() + node({ class: 'android.widget.ImageView', clickable: 'true', bounds: '[700,1030][820,1110]' }))],
    ['the row has something to hold', row(text('A') + box() + node({ 'long-clickable': 'true', bounds: '[700,1030][820,1110]' }))],
    ['the row has a field to type into', row(text('A') + box() + node({ class: 'android.widget.EditText', bounds: '[700,1030][820,1110]' }))],
    ['the row has a password', row(text('A') + box() + node({ password: 'true', bounds: '[700,1030][820,1110]' }))],
    ['the row scrolls, so it is a screen', row(node({ class: 'android.widget.ScrollView', scrollable: 'true', bounds: '[0,1000][1080,1140]' }, text('A') + box()))],
    ['the row itself scrolls', row(text('Heading') + box(), { scrollable: 'true' })],
    ['the row can be checked itself', row(text('A') + box(), { checkable: 'true', 'content-desc': 'card' })],
    ['the control takes the touch and the row does something else (an alarm)', row(text('8:30') + box({ clickable: 'true' }))],
    ['nothing around it takes a touch', text('A') + box()],
    ['the row has no text', row(node({ class: 'android.widget.ImageView', 'content-desc': 'icon', bounds: '[60,1020][100,1080]' }) + box())],
    ['the text is blank', row(text(' ') + box())],
    ['the title is not in the dump', row(summary('For reading') + box())],
    ['the title has scrolled off the screen', row(text('A', { bounds: '[60,-90][600,-30]' }) + text('For reading', { 'resource-id': 'app:id/note' }) + box())],
  ])('is absent when %s', (_, inner) => {
    const got = titles(wrap(inner))
    expect(got.length).toBeGreaterThan(0)
    expect(got.every((t) => t === undefined)).toBe(true)
  })

  it('is absent, and the elements are still there, when the dump is cut short', () => {
    const whole = wrap(row(text('Bold text') + box()))
    const cut = whole.slice(0, whole.lastIndexOf('</node>'))
    expect(titles(whole)).toEqual(['Bold text'])
    expect(titles(cut)).toEqual([undefined])
    expect(parseUiAutomatorDump(cut).map((e) => e.label)).toEqual(parseUiAutomatorDump(whole).map((e) => e.label))
    expect(titles(whole.replace('</node>', '</node></node>'))).toEqual([undefined])
  })
})
