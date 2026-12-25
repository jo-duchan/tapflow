import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { elementType, observerTreeElements, tenth, treeInAppSupported, turnOfOrientation, type ObserverTreeNode } from '../observerTree'

// The app observer's tree replaces the runner's only where the two agree element for element (#1505). Each fixture is
// one screen read three ways, observer, runner, observer, kept only when the two observer reads agreed: the nodes the
// app answered, and the runner's `readWithTurn` of the same screen (iOS 26.5 on the MacBook with Xcode 26.6, iOS 27.0 on
// the Mac mini with Xcode 27.1, by the file name). `scripts/ios-tree-parity.mjs`
// is how they were taken and how a new Xcode is checked.

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'observer-tree')
interface Fixture {
  orientation: number
  nodes: ObserverTreeNode[]
  runner: { elements: unknown[]; aspect: number; interfaceTurn?: number }
}
const fixture = (name: string): Fixture => JSON.parse(readFileSync(join(DIR, name), 'utf8')) as Fixture

describe('the observer\'s tree against the runner\'s, on the same screen', () => {
  const names = readdirSync(DIR).filter((f) => f.endsWith('.json') && !f.endsWith('-web.json'))
  it.each(names)('%s is the runner\'s tree', (name) => {
    const f = fixture(name)
    const tree = observerTreeElements(f.nodes)
    expect(tree?.elements).toEqual(f.runner.elements)
    expect(tree?.aspect).toBe(f.runner.aspect)
    expect(turnOfOrientation(f.orientation)).toBe(f.runner.interfaceTurn)
  })

  it('covers what the mapping has to get right', () => {
    const all = names.flatMap((n) => observerTreeElements(fixture(n).nodes)!.elements)
    // A field with the keyboard's focus, a secure one, a placeholder, a selected tab, a switch, a cell, a list.
    expect(all.some((e) => e.focused)).toBe(true)
    expect(all.some((e) => e.secure === true)).toBe(true)
    expect(all.some((e) => e.placeholder)).toBe(true)
    expect(all.some((e) => e.selected)).toBe(true)
    expect(all.some((e) => e.role === 'switch')).toBe(true)
    expect(all.some((e) => e.role === 'cell')).toBe(true)
    expect(all.some((e) => e.role === 'list')).toBe(true)
    // A label spanning lines (Ice Cubes' server descriptions, CRLF in the snapshot).
    expect(all.some((e) => e.label.includes('\n'))).toBe(true)
  })

  it('an element with no frame is read as the runner prints it, {{0, 0}, {0, 0}}, and left out as the runner\'s is', () => {
    // The observer sends CGRectNull as zeros (app-observer.m); before that, Ice Cubes' empty SwiftUI texts declined 23 of
    // 35 reads in #1505's benchmark. This holds the TypeScript half only: a fixture cannot tell a null frame sent as zeros
    // from a real zero rect, so the ObjC half is checked on a device with scripts/ios-tree-parity.mjs. The fixture's
    // labels are replaced ("Text n"): the screen holds real people's posts.
    const f = fixture('ios26.5-icecubes-null-frame.json')
    expect(f.nodes.filter((n) => n.f?.every((v) => v === 0)).length).toBeGreaterThan(0)
    expect(observerTreeElements(f.nodes)?.elements).toEqual(f.runner.elements)
  })
})

describe('what the runner must read instead', () => {
  it.each(['ios26.5-swiftui-web.json', 'ios27.0-swiftui-web.json'])('a web view\'s page in view (%s): its elements are in another process, and only the runner lists them', (name) => {
    const f = fixture(name)
    expect(f.nodes.some((n) => n.r === 1)).toBe(true)
    expect(observerTreeElements(f.nodes)).toBeUndefined()
    // The runner did list the page: the fixture is the evidence that declining is needed, not only allowed.
    expect((f.runner.elements as { label: string }[]).some((e) => e.label === 'Web button')).toBe(true)
  })

  const base: ObserverTreeNode[] = [
    { y: 1, f: [0, 0, 402, 874], l: 'App' },
    { y: 2, f: [0, 0, 402, 874] },
    { y: 9, f: [10, 100, 100, 40], l: 'OK' },
  ]

  it('a web view out of view (a tab not shown) leaves the tree the observer\'s', () => {
    const nodes = [...base, { y: 83, r: 1, f: [0, 900, 402, 600] }]
    expect(observerTreeElements(nodes)?.elements.map((e) => e.label)).toEqual(['OK'])
  })

  it('a web view with no frame to place is taken as in view', () => {
    expect(observerTreeElements([...base, { y: 83, r: 1 }])).toBeUndefined()
  })

  it('a web view in view, even partly, is the runner\'s', () => {
    expect(observerTreeElements([...base, { y: 83, r: 1, f: [0, 800, 402, 600] }])).toBeUndefined()
  })

  it('no window to divide by, or no list at all', () => {
    expect(observerTreeElements([{ y: 1, f: [0, 0, 402, 874] }, { y: 9, f: [0, 0, 10, 10], l: 'x' }])).toBeUndefined()
    expect(observerTreeElements([{ y: 2, f: [0, 0, 0, 0] }, { y: 9, f: [0, 0, 10, 10], l: 'x' }])).toBeUndefined()
    expect(observerTreeElements({ nodes: [] })).toBeUndefined()
  })
})

describe('the element type', () => {
  it('reads 5058 in XCUIElementType\'s numbering, with UIKit\'s own two top levels', () => {
    expect(elementType({ y: 1 })).toBe('Application')
    expect(elementType({ y: 2 })).toBe('Window')
    expect(elementType({ y: 9 })).toBe('Button')
    expect(elementType({ y: 48 })).toBe('StaticText')
    expect(elementType({ y: 49 })).toBe('TextField')
    expect(elementType({ y: 50 })).toBe('SecureTextField')
    expect(elementType({ y: 40 })).toBe('Switch')
    expect(elementType({ y: 75 })).toBe('Cell')
  })

  it('is a button when a label, a key or a pop-up carries the button trait, as XCTest reports it', () => {
    expect(elementType({ y: 48, t: 1 })).toBe('Button')
    expect(elementType({ y: 20, t: 1 })).toBe('Button')
    expect(elementType({ y: 14, t: 1 })).toBe('Button')
    expect(elementType({ y: 43, t: 1 })).toBe('Image')
  })

  it('is Other for 0, a value past the table, or none', () => {
    expect(elementType({ y: 0 })).toBe('Other')
    expect(elementType({ y: 500 })).toBe('Other')
    expect(elementType({})).toBe('Other')
  })
})

describe('a node\'s state', () => {
  const tree = (node: ObserverTreeNode) => observerTreeElements([{ y: 2, f: [0, 0, 400, 800] }, node])!.elements[0]

  it('a switch is on at 1, off at 0 and unknown at anything else', () => {
    expect(tree({ y: 40, f: [0, 0, 40, 20], l: 'Wi-Fi', v: '1' })?.checked).toBe(true)
    expect(tree({ y: 40, f: [0, 0, 40, 20], l: 'Wi-Fi', v: '0' })?.checked).toBe(false)
    expect(tree({ y: 40, f: [0, 0, 40, 20], l: 'Wi-Fi', v: '2' })?.checked).toBeUndefined()
    expect(tree({ y: 40, f: [0, 0, 40, 20], l: 'Wi-Fi' })?.checked).toBeUndefined()
    expect(tree({ y: 9, f: [0, 0, 40, 20], l: 'Go', v: '1' })?.checked).toBeUndefined()
  })

  it('keyboard focus is trait bit 21, and only an input is focused', () => {
    expect(tree({ y: 49, f: [0, 0, 40, 20], t: 1 << 21 })?.focused).toBe(true)
    expect(tree({ y: 9, f: [0, 0, 40, 20], l: 'Go', t: 1 << 21 })?.focused).toBeUndefined()
  })

  it('selected is trait bit 3', () => {
    expect(tree({ y: 9, f: [0, 0, 40, 20], l: 'Tab', t: 1 << 3 })?.selected).toBe(true)
  })

  it('a frame is placed to the tenth of a point the runner reads, so the two divide alike', () => {
    expect(tree({ y: 9, f: [10.04, 20.06, 100.333, 40], l: 'Go' })?.frame).toEqual({ x: 0.025, y: 0.0251, width: 0.2507, height: 0.05 })
  })

  it('the application is never an element: the runner prints it with no frame', () => {
    expect(observerTreeElements([{ y: 1, f: [0, 0, 400, 800], l: 'App' }, { y: 2, f: [0, 0, 400, 800] }])?.elements).toEqual([])
  })
})

describe('the interface turn', () => {
  it('is the runner\'s reading of UIInterfaceOrientation', () => {
    expect([1, 2, 3, 4].map(turnOfOrientation)).toEqual([0, 180, 270, 90])
    expect(turnOfOrientation(0)).toBeUndefined()
    expect(turnOfOrientation('1')).toBeUndefined()
  })
})

describe('a frame to the tenth of a point, as printf prints it', () => {
  it('rounds an exact tie to even, as `%.1f` does, and anything else as toFixed does', () => {
    expect(tenth(27.25)).toBe(27.2)
    expect(tenth(27.75)).toBe(27.8)
    expect(tenth(26.25)).toBe(26.2)
    expect(tenth(-27.25)).toBe(-27.2)
    expect(tenth(0.15)).toBe(0.1)
    expect(tenth(16.333)).toBe(16.3)
    expect(tenth(402)).toBe(402)
  })
})

describe('the iOS versions the mapping was checked on', () => {
  it('is 17, 18, 26 and 27, and a version not checked is the runner\'s', () => {
    expect(treeInAppSupported('iOS 26.5')).toBe(true)
    expect(treeInAppSupported('iOS 27.0')).toBe(true)
    expect(treeInAppSupported('iOS 18.5')).toBe(true)
    expect(treeInAppSupported('iOS 17.4')).toBe(true)
    expect(treeInAppSupported('iOS 16.4')).toBe(false)
    expect(treeInAppSupported('iOS 28.0')).toBe(false)
    expect(treeInAppSupported(undefined)).toBe(false)
    expect(treeInAppSupported('watchOS 26.0')).toBe(false)
  })
})
