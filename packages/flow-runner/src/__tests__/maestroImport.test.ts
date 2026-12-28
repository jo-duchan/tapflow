import { describe, it, expect } from 'vitest'
import path from 'path'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { fileURLToPath } from 'url'
import { convertMaestroFlow, isMaestroFlowFile, type MaestroImport } from '../import/maestro.js'
import { flowToYaml } from '../capture/yaml.js'
import { parseFlow } from '../schema.js'
import type { ImportItem } from '../import/report.js'

function convert(files: Record<string, string>, entry = 'flow.yaml', env?: Record<string, string>): MaestroImport {
  const readFile = (f: string): string => {
    const text = files[path.normalize(f)]
    if (text === undefined) throw new Error(`ENOENT: ${f}`)
    return text
  }
  return convertMaestroFlow(entry, { readFile, ...(env ? { env } : {}) })
}

const gaps = (r: MaestroImport) => r.report.items.filter((i): i is Extract<ImportItem, { kind: 'gap' }> => i.kind === 'gap')
const removedItems = (r: MaestroImport) => r.report.items.filter((i): i is Extract<ImportItem, { kind: 'removed' }> => i.kind === 'removed')
const stepItems = (r: MaestroImport) => r.report.items.filter((i): i is Extract<ImportItem, { kind: 'step' }> => i.kind === 'step')

function one(flowBody: string, header = 'appId: com.example.app'): MaestroImport {
  return convert({ 'flow.yaml': `${header}\n---\n${flowBody}` })
}

describe('convertMaestroFlow', () => {
  it('converts a flow whose every command has a tapflow step, and reports each step in the flow file\'s form', () => {
    const r = convert({
      'flow.yaml': `appId: com.example.app
name: Login
tags:
  - smoke
---
- launchApp:
    clearState: true
- tapOn:
    id: "email"
- inputText: "user@example.com"
- pressKey: Enter
- assertVisible:
    id: "welcome"
- openLink: "myapp://orders/1"
- back
- longPressOn:
    id: "row"
- setOrientation: PORTRAIT
`,
    })
    expect(r.report.complete).toBe(true)
    expect(r.report.source).toEqual({ format: 'maestro', files: ['flow.yaml'] })
    expect(r.report.assertions).toEqual({ source: 1, converted: 1 })
    expect(r.flow).toEqual({
      name: 'Login',
      appId: 'com.example.app',
      tags: ['smoke'],
      steps: [
        { type: 'clearState' },
        { type: 'launchApp' },
        { type: 'tapOn', selector: { id: 'email', timeoutMs: 17000 } },
        { type: 'inputText', text: 'user@example.com' },
        { type: 'pressKey', code: 'Enter' },
        { type: 'assertVisible', selector: { id: 'welcome', timeoutMs: 17000 } },
        { type: 'openUrl', url: 'myapp://orders/1' },
        { type: 'pressButton', name: 'back' },
        { type: 'longPressOn', selector: { id: 'row', timeoutMs: 17000 }, durationMs: 3000 },
        { type: 'setOrientation', orientation: 'portrait' },
      ],
    })
    expect(r.report.items[0]).toEqual({ kind: 'step', step: 'clearState', origin: { file: 'flow.yaml', line: 6 } })
    // Every selector waits as long as Maestro looks for an element, so a step never waits longer than Maestro did.
    expect(r.report.items[2]).toEqual({ kind: 'step', step: { tapOn: { id: 'email', timeout: 17 } }, origin: { file: 'flow.yaml', line: 8 } })
    // The written flow is one `flow run` loads as the same steps.
    expect(parseFlow(flowToYaml(r.flow!), 'out.yaml').steps).toEqual(r.flow!.steps)
  })

  it('matches text as the whole label, exactly, and says where that differs from Maestro', () => {
    const r = one('- tapOn: "Sign in"\n- assertVisible:\n    text: "Welcome"\n')
    expect(r.flow!.steps).toEqual([
      { type: 'tapOn', selector: { label: 'Sign in', exact: true, timeoutMs: 17000 } },
      { type: 'assertVisible', selector: { label: 'Welcome', exact: true, timeoutMs: 17000 } },
    ])
    expect(stepItems(r)[0].step).toEqual({ tapOn: { label: 'Sign in', exact: true, timeout: 17 } })
    expect(stepItems(r)[0].detail).toMatch(/hint text/)
  })

  it('makes a negative assertion on text or an id a gap, since a narrower match passes it falsely', () => {
    const r = one('- assertNotVisible: "Error"\n- assertNotVisible:\n    id: "error"\n- assertNotVisible:\n    id: "com.example.app:id/error"\n- extendedWaitUntil:\n    notVisible: "Loading"\n')
    expect(r.report.complete).toBe(false)
    expect(r.flow).toBeUndefined()
    // Maestro ignores case in an id, so even a full Android id could miss an element Maestro would see.
    expect(gaps(r).map((g) => [g.command, g.reason, g.origin.line])).toEqual([
      ['assertNotVisible', 'selector', 3],
      ['assertNotVisible', 'selector', 4],
      ['assertNotVisible', 'selector', 6],
      ['extendedWaitUntil', 'selector', 8],
    ])
    expect(r.report.assertions).toEqual({ source: 4, converted: 0 })
  })

  it('makes index, a pattern and selector options tapflow has no counterpart for gaps', () => {
    const r = one(`- tapOn:
    text: "Item"
    index: 1
- tapOn: "Item .*"
- tapOn:
    id: "row"
    below: "Header"
- tapOn:
    text: "Save"
    enabled: true
- tapOn:
    point: "50%,50%"
- tapOn: "Total \\\\$12\\\\.50"
`)
    expect(gaps(r).map((g) => [g.reason, g.origin.line])).toEqual([
      ['selector', 3],
      ['selector', 6],
      ['selector', 7],
      ['selector', 10],
      ['unsupported-option', 13],
    ])
    // An escaped character is read as itself, so the last one converts.
    expect(stepItems(r).map((s) => s.step)).toEqual([{ tapOn: { label: 'Total $12.50', exact: true, timeout: 17 } }])
  })

  it('makes optional: true a gap, and leaves no removed item for a command that became a gap', () => {
    const r = one('- tapOn:\n    id: "promo"\n    optional: true\n    label: "Close the promo"\n')
    expect(r.report.items).toEqual([{
      kind: 'gap', command: 'tapOn', reason: 'unsupported-option',
      text: '- tapOn:\n    id: "promo"\n    optional: true\n    label: "Close the promo"',
      detail: expect.stringMatching(/optional: true/), origin: { file: 'flow.yaml', line: 3 },
    }])
  })

  it('lists what it removes, so nothing is dropped silently', () => {
    const r = one('- tapOn:\n    id: "next"\n    retryTapIfNoChange: false\n    label: "Next page"\n- waitForAnimationToEnd\n')
    expect(r.report.complete).toBe(true)
    expect(r.report.items.map((i) => i.kind)).toEqual(['removed', 'removed', 'step', 'removed'])
    expect(removedItems(r).map((i) => [i.command, i.reason])).toEqual([
      ['tapOn', 'implicit'], ['tapOn', 'implicit'], ['waitForAnimationToEnd', 'implicit'],
    ])
  })

  it('inlines a subflow and records the call chain, so two calls of one subflow can be told apart', () => {
    const r = convert({
      'flows/login.yaml': 'appId: com.example.app\n---\n- runFlow: common/auth.yaml\n- runFlow:\n    file: common/auth.yaml\n',
      'flows/common/auth.yaml': 'appId: com.example.app\n---\n- tapOn:\n    id: "auth"\n- runFlow: inner.yaml\n',
      'flows/common/inner.yaml': 'appId: com.example.app\n---\n- takeScreenshot: x\n',
    }, 'flows/login.yaml')
    expect(r.report.source.files).toEqual(['flows/login.yaml', 'flows/common/auth.yaml', 'flows/common/inner.yaml'])
    expect(stepItems(r).map((s) => s.origin)).toEqual([
      { file: 'flows/common/auth.yaml', line: 3, via: [{ file: 'flows/login.yaml', line: 3 }] },
      { file: 'flows/common/auth.yaml', line: 3, via: [{ file: 'flows/login.yaml', line: 4 }] },
    ])
    expect(gaps(r).map((g) => [g.command, g.reason, g.origin])).toEqual([
      ['takeScreenshot', 'no-step', { file: 'flows/common/inner.yaml', line: 3, via: [{ file: 'flows/login.yaml', line: 3 }, { file: 'flows/common/auth.yaml', line: 5 }] }],
      ['takeScreenshot', 'no-step', { file: 'flows/common/inner.yaml', line: 3, via: [{ file: 'flows/login.yaml', line: 4 }, { file: 'flows/common/auth.yaml', line: 5 }] }],
    ])
  })

  it('makes a conditional runFlow, a cycle and a missing subflow gaps', () => {
    const r = convert({
      'flow.yaml': `appId: com.example.app
---
- runFlow:
    when:
      visible: "Promo"
    file: close.yaml
- runFlow: self.yaml
- runFlow: missing.yaml
`,
      'self.yaml': 'appId: com.example.app\n---\n- runFlow: self.yaml\n',
    })
    expect(gaps(r).map((g) => [g.reason, g.origin.file, g.origin.line])).toEqual([
      ['conditional', 'flow.yaml', 3],
      ['unreadable', 'self.yaml', 3],
      ['unreadable', 'flow.yaml', 8],
    ])
    expect(gaps(r)[0].text).toBe('- runFlow:\n    when:\n      visible: "Promo"\n    file: close.yaml')
  })

  it('keeps the lines of runFlow commands written inline', () => {
    const r = one('- runFlow:\n    commands:\n      - tapOn:\n          id: "a"\n      - takeScreenshot: x\n')
    expect(stepItems(r)[0].origin).toEqual({ file: 'flow.yaml', line: 5 })
    expect(gaps(r)[0].origin).toEqual({ file: 'flow.yaml', line: 7 })
  })

  it('writes out a repeat with a fixed count, and makes a conditional or very long one a gap', () => {
    const r = one('- repeat:\n    times: 3\n    commands:\n      - tapOn:\n          id: "next"\n')
    expect(r.flow!.steps).toEqual(Array.from({ length: 3 }, () => ({ type: 'tapOn', selector: { id: 'next', timeoutMs: 17000 } })))
    const g = one('- repeat:\n    while:\n      visible: "More"\n    commands:\n      - tapOn: "More"\n- repeat:\n    times: 101\n    commands:\n      - back\n')
    expect(gaps(g).map((i) => [i.reason, i.origin.line])).toEqual([['conditional', 3], ['unsupported-option', 8]])
    expect(gaps(g)[0].text).toBe('- repeat:\n    while:\n      visible: "More"\n    commands:\n      - tapOn: "More"')
  })

  it('types ${NAME} as a secret, so its value is in neither the flow nor the report', () => {
    const r = convert({ 'flow.yaml': 'appId: com.example.app\nenv:\n  PASSWORD: hunter2\n---\n- tapOn:\n    id: "password"\n- inputText: ${PASSWORD}\n' })
    expect(r.flow!.steps[1]).toEqual({ type: 'inputSecret', name: 'PASSWORD' })
    expect(JSON.stringify(r.report)).not.toContain('hunter2')
    expect(stepItems(r)[1].step).toEqual({ inputText: { secret: 'PASSWORD' } })
  })

  it('makes a secret a gap in a report with gaps, since run_flow cannot pass one to an agent replaying the steps', () => {
    const r = one('- inputText: ${PASSWORD}\n- takeScreenshot: x\n')
    expect(gaps(r).map((g) => [g.command, g.reason, g.text])).toEqual([
      ['inputText', 'unresolved-variable', '- inputText: ${PASSWORD}'],
      ['takeScreenshot', 'no-step', '- takeScreenshot: x'],
    ])
  })

  it('substitutes variables outside typed text, and makes a missing one or an expression a gap', () => {
    const r = convert({ 'flow.yaml': 'appId: com.example.app\nenv:\n  BUTTON: save\n---\n- tapOn:\n    id: ${BUTTON}\n- tapOn:\n    id: ${MISSING}\n- tapOn:\n    id: ${output.id}\n- inputText: "Dear ${NAME}"\n' })
    expect(stepItems(r).map((s) => s.step)).toEqual([{ tapOn: { id: 'save', timeout: 17 } }])
    expect(gaps(r).map((g) => g.reason)).toEqual(['unresolved-variable', 'script', 'unresolved-variable'])
    expect(convert({ 'flow.yaml': 'appId: a\n---\n- tapOn:\n    id: ${A}\n' }, 'flow.yaml', { A: 'ok' }).flow!.steps).toEqual([{ type: 'tapOn', selector: { id: 'ok', timeoutMs: 17000 } }])
  })

  it('converts scrollUntilVisible to scroll until, keeping Maestro\'s timeout so the search gives up as soon', () => {
    const r = one('- scrollUntilVisible:\n    element:\n      id: "footer"\n    direction: UP\n    timeout: 5000\n    speed: 40\n- scrollUntilVisible:\n    element:\n      id: "header"\n')
    expect(r.flow!.steps).toEqual([
      { type: 'scroll', direction: 'up', until: { id: 'footer', timeoutMs: 5000 } },
      { type: 'scroll', direction: 'down', until: { id: 'header', timeoutMs: 20000 } },
    ])
    expect(removedItems(r).map((i) => i.detail)).toEqual([expect.stringMatching(/"speed"/)])
    const g = one('- scrollUntilVisible:\n    element: "Footer"\n    visibilityPercentage: 50\n- scrollUntilVisible:\n    element: "Footer"\n    centerElement: true\n')
    expect(gaps(g).map((i) => i.reason)).toEqual(['unsupported-option', 'unsupported-option'])
  })

  it('takes setAirplaneMode as setNetwork in both its forms, and says where it differs; a toggle names no target', () => {
    const r = one('- setAirplaneMode: enabled\n- setAirplaneMode:\n    value: disabled\n')
    expect(gaps(r)).toEqual([])
    const steps = stepItems(r)
    expect(steps.map((i) => i.step)).toEqual([{ setNetwork: 'offline' }, { setNetwork: 'online' }])
    expect(steps[0]!.detail).toMatch(/on iOS this really takes the device offline/)
    expect(gaps(one('- setAirplaneMode: on\n- toggleAirplaneMode\n')).map((g) => [g.reason, g.detail])).toEqual([
      ['unsupported-option', '"setAirplaneMode" must be enabled or disabled, not on'],
      ['no-step', expect.stringContaining('does not say which it leads to')],
    ])
  })

  it('makes setOrientation values other than portrait gaps, since tapflow says only upright or sideways', () => {
    expect(gaps(one('- setOrientation: LANDSCAPE_LEFT\n- setOrientation: UPSIDE_DOWN\n')).map((g) => g.reason)).toEqual(['unsupported-option', 'unsupported-option'])
  })

  it('makes commands with no tapflow step gaps, scripts with their own reason, whatever their variables say', () => {
    const r = one('- evalScript: ${output.x = 1}\n- assertTrue: ${a == b}\n- hideKeyboard\n- takeScreenshot: ${DIR}/x\n- runScript: ${MISSING}.js\n')
    expect(gaps(r).map((g) => [g.command, g.reason])).toEqual([
      ['evalScript', 'script'], ['assertTrue', 'script'], ['hideKeyboard', 'no-step'], ['takeScreenshot', 'no-step'], ['runScript', 'script'],
    ])
    expect(r.report.assertions).toEqual({ source: 1, converted: 0 })
  })

  it('makes a hook a gap at its line, and lists a key Maestro keeps without acting on it as removed', () => {
    const r = convert({ 'flow.yaml': 'appId: com.example.app\nonFlowStart:\n  - runFlow: setup.yaml\nfoo: bar\n---\n- back\n' })
    expect(gaps(r).map((g) => [g.command, g.reason, g.origin.line, g.text])).toEqual([
      ['onFlowStart', 'no-step', 2, 'onFlowStart:\n  - runFlow: setup.yaml'],
    ])
    expect(removedItems(r).map((i) => [i.command, i.origin.line])).toEqual([['foo', 4]])
  })

  it('reports a file it cannot read, and a flow that would do nothing', () => {
    const bad = convert({ 'flow.yaml': 'appId: [\n' })
    expect(bad.report).toMatchObject({ complete: false, source: { files: ['flow.yaml'] } })
    expect(gaps(bad).map((g) => g.reason)).toEqual(['unreadable'])
    const empty = one('- waitForAnimationToEnd\n')
    expect(gaps(empty).map((g) => g.reason)).toEqual(['no-step'])
    expect(empty.flow).toBeUndefined()
  })

  it('names a secret after where its value comes from, so two values under one name are not typed as one', () => {
    const files = {
      'flow.yaml': 'appId: com.example.app\n---\n- runFlow:\n    file: login.yaml\n    env:\n      PW: ${REAL}\n- runFlow:\n    file: login.yaml\n    env:\n      PW: ${ADMIN}\n',
      'login.yaml': 'appId: com.example.app\n---\n- inputText: ${PW}\n',
    }
    const r = convert(files)
    expect(r.flow!.steps).toEqual([{ type: 'inputSecret', name: 'REAL' }, { type: 'inputSecret', name: 'ADMIN' }])
    // A value written in the source keeps the name it was set under, and a second value under that name is a gap.
    const clash = convert({
      'flow.yaml': 'appId: com.example.app\n---\n- runFlow:\n    file: login.yaml\n    env:\n      PW: wrong\n- runFlow:\n    file: login.yaml\n    env:\n      PW: right\n',
      'login.yaml': 'appId: com.example.app\n---\n- inputText: ${PW}\n',
    })
    // The first is a gap only because the report has one: run_flow could not type it for an agent filling the second.
    expect(gaps(clash).map((g) => [g.reason, g.detail])).toEqual([
      ['unresolved-variable', expect.stringMatching(/run_flow cannot pass a secret/)],
      ['unresolved-variable', expect.stringMatching(/two different values/)],
    ])
    expect(JSON.stringify(clash.report)).not.toContain('wrong')
    const literal = convert({ 'flow.yaml': 'appId: com.example.app\nenv:\n  USERNAME: alice\n---\n- inputText: ${USERNAME}\n' })
    expect(literal.flow!.steps).toEqual([{ type: 'inputSecret', name: 'USERNAME' }])
    expect(stepItems(literal)[0].detail).toMatch(/--secret USERNAME/)
    expect(JSON.stringify(literal.report)).not.toContain('alice')
  })

  it('counts the assertions a gap swallows, so their loss shows', () => {
    const r = convert({
      'flow.yaml': 'appId: com.example.app\nonFlowStart:\n  - assertVisible: A\n---\n- runFlow:\n    when:\n      visible: X\n    commands:\n      - assertVisible: B\n      - assertNotVisible: C\n- repeat:\n    while:\n      visible: Y\n    commands:\n      - assertVisible: D\n- runFlow:\n    when:\n      visible: Z\n    file: sub.yaml\n',
      'sub.yaml': '- assertVisible: E\n',
    })
    expect(r.report.assertions).toEqual({ source: 5, converted: 0 })
    expect(r.report.source.files).toEqual(['flow.yaml', 'sub.yaml'])
  })

  it('reads true and false written as text, and makes any other value of a true/false option a gap', () => {
    expect(one('- launchApp:\n    clearState: "true"\n').flow!.steps).toEqual([{ type: 'clearState' }, { type: 'launchApp' }])
    expect(gaps(one('- tapOn:\n    id: a\n    optional: "true"\n')).map((g) => g.reason)).toEqual(['unsupported-option'])
    expect(gaps(one('- scrollUntilVisible:\n    element:\n      id: a\n    centerElement: "true"\n')).map((g) => g.reason)).toEqual(['unsupported-option'])
    expect(gaps(one('- launchApp:\n    clearState: maybe\n')).map((g) => g.detail)).toEqual([expect.stringMatching(/true or false/)])
  })

  it('stops at a step limit, so nested repeats cannot grow a flow without bound', () => {
    const r = one('- repeat:\n    times: 100\n    commands:\n      - repeat:\n          times: 100\n          commands:\n            - eraseText: 2\n')
    expect(r.flow).toBeUndefined()
    // The step that crossed the limit, then the passes of each repeat it cut off, listed rather than dropped.
    expect(gaps(r).map((g) => g.detail)).toEqual([
      expect.stringMatching(/would be over 10000 steps/),
      expect.stringMatching(/99 of its 100 passes/),
      expect.stringMatching(/49 of its 100 passes/),
    ])
    expect(stepItems(r)).toHaveLength(10000)
  })

  it('makes a list or mapping where selector text belongs unreadable, and reads a YAML alias as what it points at', () => {
    expect(gaps(one('- assertVisible:\n    id: [x]\n')).map((g) => g.reason)).toEqual(['unreadable'])
    expect(one('- tapOn:\n    id: &login login\n- assertVisible:\n    id: *login\n').flow!.steps).toEqual([
      { type: 'tapOn', selector: { id: 'login', timeoutMs: 17000 } },
      { type: 'assertVisible', selector: { id: 'login', timeoutMs: 17000 } },
    ])
  })

  it('lists every command after the step limit as a gap and counts its assertions, so none is dropped', () => {
    const r = one('- launchApp\n- repeat:\n    times: 100\n    commands:\n      - eraseText: 200\n- assertVisible: z\n- evalScript: x\n')
    expect(gaps(r).map((g) => [g.command, g.origin.line])).toEqual([['eraseText', 7], ['repeat', 4], ['assertVisible', 8], ['evalScript', 9]])
    expect(r.report.assertions.source).toBe(1)
  })

  it('matches UI text with ?, ( ) or + in it as written, since Maestro also matches the text itself', () => {
    const r = one('- tapOn: "Forgot password?"\n- assertVisible: "Plans (+1)"\n')
    expect(r.flow!.steps.map((s) => s.type === 'tapOn' || s.type === 'assertVisible' ? s.selector.label : undefined)).toEqual(['Forgot password?', 'Plans (+1)'])
    expect(stepItems(r)[0].detail).toMatch(/as written/)
    expect(gaps(one('- tapOn: ".*Welcome.*"\n')).map((g) => g.reason)).toEqual(['selector'])
  })

  it('reads \\${NAME} as the text ${NAME}, as Maestro does', () => {
    const r = convert({ 'flow.yaml': 'appId: a\nenv:\n  X: "!"\n---\n- inputText: "\\\\${X}"\n- openLink: "app://\\\\${X}"\n' })
    expect(r.flow!.steps).toEqual([{ type: 'inputText', text: '${X}' }, { type: 'openUrl', url: 'app://${X}' }])
  })

  it('makes an env key with no value a gap, as Maestro refuses it', () => {
    expect(gaps(convert({ 'flow.yaml': 'appId: a\nenv:\n  PW:\n---\n- back\n' })).map((g) => [g.command, g.reason])).toEqual([['env', 'unreadable']])
  })

  it('keeps a value given with --env out of the report\'s details', () => {
    const r = convert({ 'flow.yaml': 'appId: a\n---\n- pressKey: ${KEY}\n' }, 'flow.yaml', { KEY: 'hunter2' })
    expect(JSON.stringify(r.report)).not.toContain('hunter2')
    expect(gaps(r)[0].detail).toContain('${KEY}')
  })

  it('types True as written, and reads a true/false option written in any case', () => {
    expect(one('- inputText: True\n- launchApp:\n    clearState: TRUE\n').flow!.steps).toEqual([
      { type: 'inputText', text: 'True' }, { type: 'clearState' }, { type: 'launchApp' },
    ])
  })

  it('lists options written as their default, and what a subflow\'s config says about itself, as removed', () => {
    const r = convert({
      'flow.yaml': 'appId: a\njsEngine: graaljs\n---\n- launchApp:\n    stopApp: true\n    clearState: false\n- tapOn:\n    id: x\n    optional: false\n- runFlow: sub.yaml\n',
      'sub.yaml': 'appId: a\nname: Sub\ntags:\n  - t\n---\n- back\n',
    })
    expect(r.report.complete).toBe(true)
    expect(removedItems(r).map((i) => i.detail)).toEqual([
      expect.stringMatching(/jsEngine/),
      expect.stringMatching(/clearState: false/),
      expect.stringMatching(/optional: false/),
      expect.stringMatching(/subflow's name/),
      expect.stringMatching(/subflow's tags/),
    ])
  })

  describe('the state a flow starts from', () => {
    const types = (r: MaestroImport) => r.flow!.steps.map((s) => (s.type === 'launchApp' && s.options?.restart ? 'restart' : s.type))

    it.each([
      ['a launch', '- launchApp\n- back\n', ['clearState', 'restart', 'pressButton'], 'added'],
      ['a launch that names the app', '- launchApp: com.example.app\n', ['clearState', 'restart'], 'added'],
      ['a deep link', '- openLink: https://x.test\n', ['clearState', 'openUrl'], 'added'],
      ['going offline, then a launch', '- setAirplaneMode: enabled\n- launchApp\n', ['clearState', 'setNetwork', 'restart'], 'added'],
      ['another app cleared, then a launch', '- clearState: com.other\n- launchApp\n', ['clearState', 'clearState', 'restart'], 'added'],
      ['its own clearState', '- clearState\n- launchApp\n', ['clearState', 'launchApp'], 'source'],
      ['a launch that clears', '- launchApp:\n    clearState: true\n', ['clearState', 'launchApp'], 'source'],
      ['a launch that says it keeps the data', '- launchApp:\n    clearState: false\n', ['restart'], 'none'],
      ['a launch that says it keeps the app running', '- launchApp:\n    stopApp: false\n', ['launchApp'], 'none'],
      ['a deep link, then a launch that keeps the app running', '- openLink: https://x.test\n- launchApp:\n    stopApp: false\n', ['openUrl', 'launchApp'], 'none'],
      ['a deep link, then a launch that keeps the data', '- openLink: https://x.test\n- launchApp:\n    clearState: false\n', ['openUrl', 'restart'], 'none'],
      ['a deep link, then a launch that clears the data itself', '- openLink: https://x.test\n- launchApp:\n    clearState: true\n    stopApp: false\n', ['clearState', 'openUrl', 'clearState', 'launchApp'], 'added'],
      ['a touch on an app already open', '- back\n- launchApp\n', ['pressButton', 'restart'], 'none'],
    ])('%s', (_, body, steps, clearState) => {
      const r = one(body)
      expect(types(r)).toEqual(steps)
      expect(r.report.clearState).toBe(clearState)
    })

    it('restarts the app at every launch, the one after the added clear included, since that clear may be removed', () => {
      expect(types(one('- launchApp\n- back\n- launchApp\n- clearState\n- back\n- launchApp\n')))
        .toEqual(['clearState', 'restart', 'pressButton', 'restart', 'clearState', 'pressButton', 'restart'])
    })

    it('keeps the arguments of the launch after the added clear', () => {
      expect(one('- launchApp:\n    arguments:\n      a: 1\n').flow!.steps).toEqual([{ type: 'clearState' }, { type: 'launchApp', options: { arguments: { a: 1 }, restart: true } }])
    })

    it('adds nothing to a flow with a gap, which an AI agent finishes, or to one that names no app', () => {
      const gap = one('- launchApp\n- takeScreenshot: x\n')
      expect(stepItems(gap).map((i) => i.step)).toEqual([{ launchApp: { restart: true } }])
      expect(gap.report.clearState).toBeUndefined()
      expect(one('- launchApp\n', 'name: x').report.clearState).not.toBe('added')
    })

    it('leaves stopApp: false beside arguments as a gap, since arguments restart the app', () => {
      expect(gaps(one('- launchApp:\n    stopApp: false\n    arguments:\n      a: 1\n')).map((g) => g.detail)).toEqual([expect.stringMatching(/restarts the app to pass it "arguments"/)])
    })
  })

  it('makes a launchApp naming an app a gap when the config names none, and a repeat count that is not a whole number', () => {
    expect(gaps(convert({ 'flow.yaml': 'name: x\n---\n- launchApp: com.other\n' })).map((g) => g.reason)).toEqual(['unreadable', 'unsupported-option'])
    expect(gaps(one('- repeat:\n    times: "0x3"\n    commands:\n      - back\n')).map((g) => g.reason)).toEqual(['unsupported-option'])
  })

  it('makes a flow Maestro would refuse to run a gap: no config section, or a config naming neither appId nor url', () => {
    const bare = convert({ 'flow.yaml': '- back\n' })
    expect(bare.flow).toBeUndefined()
    expect(gaps(bare).map((g) => [g.reason, g.detail, g.origin])).toEqual([['unreadable', expect.stringMatching(/^no config section/), { file: 'flow.yaml' }]])
    const noAppId = convert({ 'flow.yaml': 'name: Login\n---\n- back\n' })
    expect(noAppId.flow).toBeUndefined()
    expect(gaps(noAppId).map((g) => [g.reason, g.detail])).toEqual([['unreadable', expect.stringMatching(/^no "appId"/)]])
    // A web flow is a gap of its own, and not reported twice.
    expect(gaps(convert({ 'flow.yaml': 'url: https://example.com\n---\n- back\n' })).map((g) => g.command)).toEqual(['url'])
    // Maestro reads a subflow through the same parser, so one with no config fails the runFlow that calls it.
    const sub = convert({ 'flow.yaml': 'appId: a\n---\n- runFlow: sub.yaml\n', 'sub.yaml': '- back\n' })
    expect(gaps(sub).map((g) => [g.command, g.reason, g.detail, g.origin.line])).toEqual([['runFlow', 'unreadable', expect.stringMatching(/^subflow sub\.yaml: no config section/), 3]])
    expect(gaps(convert({ 'flow.yaml': 'appId: a\n---\n- runFlow: sub.yaml\n', 'sub.yaml': 'name: S\n---\n- back\n' })).map((g) => g.detail))
      .toEqual([expect.stringMatching(/^subflow sub\.yaml: no "appId"/)])
    // An empty appId is reported as one, not as a subflow for another app named "null".
    expect(gaps(convert({ 'flow.yaml': 'appId: a\n---\n- runFlow: sub.yaml\n', 'sub.yaml': 'appId: ~\n---\n- back\n' })).map((g) => g.detail))
      .toEqual([expect.stringMatching(/"appId" must be a non-empty string/)])
  })

  it('keeps a gap\'s text free of the carriage returns of a CRLF file', () => {
    const r = convert({ 'flow.yaml': 'appId: a\r\n---\r\n- takeScreenshot:\r\n    path: x\r\n' })
    expect(gaps(r)[0].text).toBe('- takeScreenshot:\n    path: x')
  })

  it('reads back\'s options, refuses a swipe with both a direction and points, and empty text', () => {
    const r = one('- back:\n    label: Go back\n- back:\n    optional: true\n- swipe:\n    direction: UP\n    start: 10%, 10%\n    end: 90%, 90%\n- assertVisible: ""\n')
    expect(removedItems(r).map((i) => i.command)).toEqual(['back'])
    expect(gaps(r).map((g) => [g.command, g.reason])).toEqual([['back', 'unsupported-option'], ['swipe', 'unreadable'], ['assertVisible', 'selector']])
  })

  it('counts the assertions of a retry\'s file, and makes a runFlow path with ${NAME} a gap as Maestro never fills it', () => {
    const r = convert({ 'flow.yaml': 'appId: a\n---\n- retry:\n    maxRetries: 3\n    file: sub.yaml\n- runFlow: ${SUB}\n', 'sub.yaml': '- assertVisible: A\n- assertVisible: B\n' }, 'flow.yaml', { SUB: 'sub.yaml' })
    expect(r.report.assertions.source).toBe(2)
    expect(gaps(r).map((g) => [g.command, g.reason])).toEqual([['retry', 'no-step'], ['runFlow', 'unresolved-variable']])
  })

  it('leaves env values out of a gap\'s text, since one may be a password a subflow types', () => {
    const r = one('- runFlow:\n    when:\n      visible: Login\n    file: login.yaml\n    env:\n      PASSWORD: hunter2secret\n')
    expect(gaps(r)[0].text).toBe('- runFlow:\n    when:\n      visible: Login\n    file: login.yaml\n    env:\n      PASSWORD: …')
    expect(JSON.stringify(r.report)).not.toContain('hunter2secret')
  })

  it('lists and counts the repeat passes the step limit cuts off', () => {
    const r = one('- repeat:\n    times: 20\n    commands:\n      - eraseText: 1000\n      - assertVisible: Done\n- assertVisible: After\n')
    expect(r.report.assertions.source).toBe(21)
    expect(gaps(r).map((g) => g.command)).toEqual(['eraseText', 'assertVisible', 'repeat', 'assertVisible'])
  })

  it('says what launchApp and scrollUntilVisible do differently, lists an empty hook, and reads a numeric tag', () => {
    const r = convert({ 'flow.yaml': 'appId: a\ntags:\n  - 2024\nonFlowStart: []\n---\n- launchApp\n- scrollUntilVisible:\n    element:\n      id: x\n    visibilityPercentage: 100\n' })
    expect(r.flow!.tags).toEqual(['2024'])
    expect(stepItems(r).map((s) => s.detail)).toEqual([expect.stringMatching(/added so the flow starts from cleared/), expect.stringMatching(/permission/), expect.stringMatching(/cut off/)])
    expect(removedItems(r).map((i) => i.detail)).toEqual([expect.stringMatching(/empty "onFlowStart"/), expect.stringMatching(/Maestro's default/)])
  })

  it('reports a missing YAML anchor and a YAML error without quoting the source, which may hold a password', () => {
    expect(gaps(one('- tapOn: *nope\n')).map((g) => [g.reason, g.detail])).toEqual([['unreadable', expect.stringMatching(/alias/)]])
    const bad = convert({ 'flow.yaml': 'env:\n  PASSWORD: hunter2secret\n  other: [\n---\n- inputText: ${PASSWORD}\n' })
    expect(gaps(bad).map((g) => g.reason)).toEqual(['unreadable'])
    expect(JSON.stringify(bad.report)).not.toContain('hunter2secret')
  })

  it('reads a key written twice as its last value, as Maestro does, and keeps env values out of details', () => {
    const r = convert({ 'flow.yaml': 'appId: a\nenv:\n  PASSWORD: first\n  PASSWORD: hunter2secret\n---\n- inputText: ${PASSWORD}\n- pressKey: ${PASSWORD}\n' })
    expect(JSON.stringify(r.report)).not.toContain('hunter2secret')
    expect(gaps(r).map((g) => g.command)).toEqual(['inputText', 'pressKey'])
  })

  it('makes a subflow for another app a gap as a whole, writing none of its steps', () => {
    const r = convert({ 'flow.yaml': 'appId: a\n---\n- runFlow: s.yaml\n', 's.yaml': 'appId: b\n---\n- launchApp\n- assertVisible: X\n' })
    expect(r.report.items.map((i) => i.kind)).toEqual(['gap'])
  })

  it('stops visiting nested repeats of commands with no step, so their gaps cannot grow without bound', () => {
    const r = one('- repeat:\n    times: 100\n    commands:\n      - repeat:\n          times: 100\n          commands:\n            - repeat:\n                times: 100\n                commands:\n                  - takeScreenshot: x\n')
    expect(r.report.items.length).toBeLessThan(25_000)
    expect(gaps(r).some((g) => /visit over 20000 commands/.test(g.detail))).toBe(true)
  })

  it('reports a subflow named by an absolute path relative to the root', () => {
    const r = convertMaestroFlow('flow.yaml', {
      root: '/suite',
      readFile: (f) => ({ 'flow.yaml': 'appId: a\n---\n- runFlow: /suite/shared/s.yaml\n', 'shared/s.yaml': '- back\n' } as Record<string, string>)[f] ?? (() => { throw new Error(f) })(),
    })
    expect(r.report.source.files).toEqual(['flow.yaml', 'shared/s.yaml'])
    expect(JSON.stringify(r.report)).not.toContain('/suite/')
  })

  it('counts only assertion commands, a nested fixed-count repeat once per pass', () => {
    expect(one('- runFlow:\n    when:\n      visible: X\n    commands:\n      - tapOn: assertVisible\n').report.assertions.source).toBe(0)
    const r = one('- repeat:\n    times: 20\n    commands:\n      - eraseText: 1000\n      - repeat:\n          times: 2\n          commands:\n            - assertVisible: A\n')
    expect(r.report.assertions.source).toBe(40)
  })

  it('puts back a short --env value in a detail as the variable it came from, leaving other numbers alone', () => {
    const r = convert({ 'flow.yaml': 'appId: a\n---\n- pressKey: ${K}\n- repeat:\n    times: 101\n    commands:\n      - back\n' }, 'flow.yaml', { K: '1' })
    expect(gaps(r).map((g) => g.detail)).toEqual([expect.stringContaining('"${K}"'), expect.stringContaining('101')])
  })

  it('reads a numeric name, lists a config key Maestro ignores, and makes a web url a gap', () => {
    const r = convert({ 'flow.yaml': 'appId: a\nname: 2024\next:\n  team: x\n---\n- back\n' })
    expect(r.flow!.name).toBe('2024')
    expect(removedItems(r).map((i) => i.command)).toEqual(['ext'])
    expect(gaps(convert({ 'flow.yaml': 'url: https://example.com\n---\n- back\n' })).map((g) => g.command)).toEqual(['url'])
  })

  it('reads a key written twice in a command as its last value, as Maestro does', () => {
    const r = one('- runFlow:\n    commands:\n      - tapOn:\n          id: a\n    commands:\n      - assertVisible:\n          id: b\n')
    expect(r.flow!.steps).toEqual([{ type: 'assertVisible', selector: { id: 'b', timeoutMs: 17000 } }])
  })

  it('counts the assertions of a subflow once per call, and reads files against the root by default', () => {
    const r = convert({
      'flow.yaml': 'appId: a\n---\n- runFlow:\n    when:\n      visible: X\n    commands:\n      - runFlow: shared.yaml\n      - runFlow: shared.yaml\n',
      'shared.yaml': 'appId: a\n---\n- assertVisible: A\n',
    })
    expect(r.report.assertions.source).toBe(2)
    const dir = mkdtempSync(path.join(tmpdir(), 'maestro-root-'))
    writeFileSync(path.join(dir, 'flow.yaml'), 'appId: a\n---\n- back\n')
    expect(convertMaestroFlow('flow.yaml', { root: dir }).report.complete).toBe(true)
    rmSync(dir, { recursive: true, force: true })
  })

  it('counts subflows that call each other many times over without reading them once per path', () => {
    const files: Record<string, string> = {
      'flow.yaml': 'appId: a\n---\n- runFlow:\n    when:\n      visible: X\n    commands:\n      - runFlow: f1.yaml\n      - runFlow: f1.yaml\n',
      'f25.yaml': 'appId: a\n---\n- assertVisible: A\n',
    }
    for (let i = 1; i < 25; i++) files[`f${i}.yaml`] = `appId: a\n---\n- runFlow: f${i + 1}.yaml\n- runFlow: f${i + 1}.yaml\n`
    let reads = 0
    const r = convertMaestroFlow('flow.yaml', { readFile: (f) => { reads++; return files[path.normalize(f)] } })
    expect(r.report.assertions.source).toBe(2 ** 25)
    expect(reads).toBeLessThan(100)
  })

  it('reads subflows that call back into themselves or into a caller only once each', () => {
    const files: Record<string, string> = {
      'flow.yaml': 'appId: a\n---\n- runFlow:\n    when:\n      visible: X\n    commands:\n      - runFlow: f1.yaml\n',
      'f20.yaml': 'appId: a\n---\n- assertVisible: A\n- runFlow:\n    when:\n      visible: Y\n    file: f1.yaml\n',
    }
    for (let i = 1; i < 20; i++) files[`f${i}.yaml`] = `appId: a\n---\n- runFlow: f${i}.yaml\n- runFlow: f${i + 1}.yaml\n- runFlow: f${i + 1}.yaml\n`
    let reads = 0
    const r = convertMaestroFlow('flow.yaml', { readFile: (f) => { reads++; return files[path.normalize(f)] } })
    expect(r.report.assertions.source).toBe(2 ** 19)
    expect(reads).toBeLessThan(100)
  })

  it('does not reuse a total under a caller it depended on, so two subflows that call each other count the same in any order', () => {
    const base = {
      'x.yaml': 'appId: a\n---\n- assertVisible: X\n- runFlow: y.yaml\n',
      'y.yaml': 'appId: a\n---\n- assertVisible: Y\n- runFlow: x.yaml\n',
    }
    const calling = (...subs: string[]) => convert({
      ...base,
      'flow.yaml': `appId: a\n---\n- runFlow:\n    when:\n      visible: Z\n    commands:\n${subs.map((s) => `      - runFlow: ${s}\n`).join('')}`,
    }).report.assertions.source
    expect(calling('x.yaml', 'y.yaml')).toBe(4)
    expect(calling('y.yaml', 'x.yaml')).toBe(4)
    expect(calling('x.yaml')).toBe(2)
    expect(calling('y.yaml')).toBe(2)
  })

  it('puts back a field that held a variable whole, and quotes a literal that equals a variable\'s value as it is', () => {
    const r = convert({ 'flow.yaml': 'appId: a\n---\n- pressKey: X${KEY}Y\n- pressKey: qz\n' }, 'flow.yaml', { KEY: 'qz' })
    expect(gaps(r).map((g) => g.detail)).toEqual([expect.stringContaining('"X${KEY}Y"'), expect.stringContaining('"qz"')])
    expect(JSON.stringify(gaps(r)[0])).not.toContain('XqzY')
  })

  it('names a variable where a detail would quote a value read as a number or escaped', () => {
    const r = convert({ 'flow.yaml': 'appId: a\n---\n- eraseText: ${N}\n- launchApp:\n    clearState: ${F}\n- repeat:\n    times: ${N}\n    commands:\n      - back\n' }, 'flow.yaml', { N: '01500', F: 'a"hidden' })
    expect(gaps(r).map((g) => g.detail)).toEqual([expect.stringContaining('${N}'), expect.stringContaining('"${F}"'), expect.stringContaining('${N}')])
    expect(JSON.stringify(r.report)).not.toMatch(/1500|hidden/)
  })

  it('names the app a subflow is for as written, not as substituted', () => {
    const r = convert({
      'flow.yaml': 'appId: ${APP}\n---\n- runFlow: s.yaml\n',
      's.yaml': 'appId: ${OTHER}\n---\n- back\n',
    }, 'flow.yaml', { APP: 'com.hidden.app', OTHER: 'com.hidden.other' })
    expect(gaps(r)[0].detail).toContain('is for ${OTHER}, not ${APP}')
    expect(JSON.stringify(r.report)).not.toContain('com.hidden')
  })

  it('names a subflow given by an absolute path relative to the root in a gap\'s detail and text too', () => {
    const files: Record<string, string> = {
      'flow.yaml': 'appId: a\n---\n- runFlow:\n    file: "/suite/missing.yaml"\n- runFlow: /suite/self.yaml\n',
      'self.yaml': 'appId: a\n---\n- runFlow: /suite/self.yaml\n',
    }
    const r = convertMaestroFlow('flow.yaml', { root: '/suite', readFile: (f) => files[f] ?? (() => { throw new Error(`ENOENT: ${f}`) })() })
    expect(gaps(r).map((g) => [g.text, g.detail])).toEqual([
      ['- runFlow:\n    file: missing.yaml', expect.stringMatching(/^subflow missing\.yaml: /)],
      ['- runFlow: self.yaml', expect.stringMatching(/^"runFlow" self\.yaml runs itself/)],
    ])
    expect(JSON.stringify(r.report)).not.toContain('/suite')
  })

  it('names a file the default reader cannot read without its absolute path', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'maestro-root-'))
    writeFileSync(path.join(dir, 'flow.yaml'), 'appId: a\n---\n- runFlow: missing.yaml\n')
    const r = convertMaestroFlow('flow.yaml', { root: dir })
    rmSync(dir, { recursive: true, force: true })
    expect(gaps(r)[0].detail).toBe('subflow missing.yaml: cannot read it (ENOENT: missing.yaml)')
  })

  it('reads a repeat\'s ${NAME} count when counting the passes the step limit cuts off, and what a runFlow passes', () => {
    const r = convert({ 'flow.yaml': 'appId: a\n---\n- repeat:\n    times: 20\n    commands:\n      - eraseText: 1000\n      - repeat:\n          times: ${COUNT}\n          commands:\n            - assertVisible: A\n' }, 'flow.yaml', { COUNT: '2' })
    expect(r.report.assertions.source).toBe(40)
    const passed = one('- runFlow:\n    when:\n      visible: X\n    env:\n      N: 3\n    commands:\n      - repeat:\n          times: ${N}\n          commands:\n            - assertVisible: A\n')
    expect(passed.report.assertions.source).toBe(3)
    const sub = convert({
      'flow.yaml': 'appId: a\n---\n- runFlow:\n    when:\n      visible: X\n    commands:\n      - runFlow:\n          file: s.yaml\n          env:\n            N: 2\n      - runFlow:\n          file: s.yaml\n          env:\n            N: 5\n',
      's.yaml': '- repeat:\n    times: ${N}\n    commands:\n      - assertVisible: A\n',
    })
    expect(sub.report.assertions.source).toBe(7)
  })

  it('keeps a number written with a leading zero as the text it is', () => {
    expect(one('- inputText: 0012\n').flow!.steps).toEqual([{ type: 'inputText', text: '0012' }])
  })

  it('reads a directory\'s flows but not its config', () => {
    expect(isMaestroFlowFile('login.yaml')).toBe(true)
    expect(isMaestroFlowFile('config.yaml')).toBe(false)
    expect(isMaestroFlowFile('notes.md')).toBe(false)
  })
})

describe('Maestro\'s own Wikipedia suite, imported as written', () => {
  const root = fileURLToPath(new URL('./fixtures/maestro-wikipedia', import.meta.url))
  const imported = (entry: string) => convertMaestroFlow(entry, { root })
  const gapList = (r: MaestroImport) => gaps(r).map((g) => `${g.origin.file}:${g.origin.line} ${g.command} ${g.reason}`)

  it('converts the two flows that only launch the app', () => {
    for (const [entry, appId] of [['ios-flow.yaml', 'org.wikimedia.wikipedia'], ['android-flow.yaml', 'org.wikipedia']]) {
      const r = imported(entry)
      expect(r.report.complete).toBe(true)
      expect(r.flow).toMatchObject({ appId, tags: [expect.any(String), 'passing'], steps: [{ type: 'clearState' }, { type: 'launchApp' }] })
    }
  })

  it('leaves the advanced iOS flow to an AI agent: popups, a paging loop and a scripted query are gaps, and the assertion lost is counted', () => {
    const r = imported('ios-advanced-flow.yaml')
    expect(r.flow).toBeUndefined()
    expect(r.report.source.files).toEqual(['ios-advanced-flow.yaml', 'subflows/onboarding-ios.yaml', 'subflows/launch-clearstate-ios.yaml'])
    expect(gapList(r)).toEqual([
      'subflows/onboarding-ios.yaml:6 repeat conditional',
      'subflows/onboarding-ios.yaml:16 tapOn unsupported-option',
      'ios-advanced-flow.yaml:9 runFlow conditional',
      'ios-advanced-flow.yaml:17 runFlow conditional',
      'ios-advanced-flow.yaml:25 tapOn unsupported-option',
      'ios-advanced-flow.yaml:29 runScript script',
      'ios-advanced-flow.yaml:30 inputText script',
      'ios-advanced-flow.yaml:33 assertVisible script',
    ])
    // The asserted query comes from the script, so that one assertion is what the conversion loses.
    expect(r.report.assertions).toEqual({ source: 4, converted: 3 })
    // What did convert stays in order around the gaps, for an agent to replay up to each one.
    expect(stepItems(r).map((s) => s.step)).toContainEqual({ assertVisible: { label: 'Next', exact: true, timeout: 17 } })
  })

  it('leaves the advanced Android flow to an AI agent the same way', () => {
    const r = imported('android-advanced-flow.yaml')
    expect(r.flow).toBeUndefined()
    expect(gaps(r).map((g) => g.reason)).toEqual(['unsupported-option', 'conditional', 'unsupported-option', 'script', 'script', 'script'])
    expect(r.report.assertions).toEqual({ source: 3, converted: 2 })
  })

  it('carries checked over on a check, and leaves it a gap where it picks what to touch', () => {
    const r = one('- assertVisible:\n    id: wifi\n    checked: false\n- extendedWaitUntil:\n    visible:\n      id: wifi\n      checked: "true"\n    timeout: 3000\n')
    expect(r.flow!.steps).toEqual([
      { type: 'assertVisible', selector: { id: 'wifi', timeoutMs: 17000 }, checked: false },
      { type: 'assertVisible', selector: { id: 'wifi', timeoutMs: 3000 }, checked: true },
    ])
    const no = one('- tapOn:\n    id: wifi\n    checked: false\n- assertVisible:\n    id: wifi\n    checked: maybe\n- assertNotVisible:\n    id: wifi\n    checked: true\n')
    expect(gaps(no).map((g) => [g.command, g.reason])).toEqual([['tapOn', 'selector'], ['assertVisible', 'unsupported-option'], ['assertNotVisible', 'selector']])
  })
})
