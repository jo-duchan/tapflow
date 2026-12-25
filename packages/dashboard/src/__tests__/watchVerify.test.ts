import { describe, it, expect } from 'vitest'
import type { WatchActionKind } from '@tapflowio/protocol'
import { applyPhase, interrupt, segments, yamlFileName, type WatchedVerify } from '@/lib/watchVerify'
import type { WatchedAction } from '@/lib/watchActions'

// Newest first, as the hook keeps them.
const acts = (...ids: number[]): WatchedAction[] =>
  ids.map((id) => ({ id, at: id, action: { kind: 'tap', x: 0, y: 0 } as WatchActionKind })).reverse()
const kinds = (v: WatchedVerify[], a: WatchedAction[]) =>
  segments(a, v)!.map((s) => `${s.kind}:${s.actions.map((x) => x.id).join(',')}`)

describe('segments', () => {
  it('is null with no Verify and no capture, so the page draws as before', () => {
    expect(segments(acts(0, 1), [])).toBeNull()
  })

  it('is one Test while a capture has been open and no Verify has run', () => {
    expect(segments(acts(0, 1), [], true)).toEqual([{ kind: 'test', key: 'test-first', actions: acts(0, 1).reverse(), beforeVerify: false }])
  })

  it('opens a new Test for what the agent does after a Verify', () => {
    let v: WatchedVerify[] = []
    v = applyPhase(v, { kind: 'verify-start', attempt: 1, name: 'x' }, 1, 0)
    v = applyPhase(v, { kind: 'verify-end', attempt: 1, result: 'failed' }, 4, 0)
    const out = segments(acts(0, 2, 3, 5), v)!
    expect(kinds(v, acts(0, 2, 3, 5))).toEqual(['test:0', 'verify:2,3', 'test:5'])
    expect(out[0]).toMatchObject({ beforeVerify: true })
    expect(out[2]).toMatchObject({ beforeVerify: false })
  })

  it('keeps a Verify whose actions fell off the list', () => {
    let v: WatchedVerify[] = []
    v = applyPhase(v, { kind: 'verify-start', attempt: 1, name: 'x' }, 1, 0)
    v = applyPhase(v, { kind: 'verify-end', attempt: 1, result: 'passed', yaml: 'y' }, 4, 0)
    expect(kinds(v, acts(7, 8))).toEqual(['verify:', 'test:7,8'])
  })

  it('shows an end whose start this page never saw on its own, holding nothing', () => {
    const v = applyPhase([], { kind: 'verify-end', attempt: 3, result: 'passed', yaml: 'y' }, 2, 0)
    expect(v[0]!.attempt).toBe(3); expect(v[0]!.start).toBeUndefined()
    expect(kinds(v, acts(0, 1, 3))).toEqual(['test:0,1', 'verify:', 'test:3'])
  })
})

describe('applyPhase', () => {
  it('closes an open Verify as interrupted when another starts', () => {
    let v: WatchedVerify[] = applyPhase([], { kind: 'verify-start', attempt: 1, name: 'x' }, 0, 0)
    v = applyPhase(v, { kind: 'verify-start', attempt: 1, name: 'x' }, 1, 0)
    expect(v[0]!.end).toMatchObject({ kind: 'interrupted', id: 1 })
    expect(v[1]!.end).toBeUndefined()
  })

  it('gives a late end to the Verify the page closed, not a second nameless row', () => {
    let v: WatchedVerify[] = applyPhase([], { kind: 'verify-start', attempt: 1, name: 'Log in' }, 0, 0)
    v = interrupt(v, 1, 0)
    v = applyPhase(v, { kind: 'verify-end', attempt: 1, result: 'passed', yaml: 'y' }, 2, 0)
    expect(v).toHaveLength(1)
    expect(v[0]).toMatchObject({ name: 'Log in', end: { kind: 'result', id: 2 } })
  })

  it('leaves a closed list alone when interrupted', () => {
    const v = applyPhase(applyPhase([], { kind: 'verify-start', attempt: 1, name: 'x' }, 0, 0), { kind: 'verify-end', attempt: 1, result: 'passed' }, 1, 0)
    expect(interrupt(v, 2, 0)).toBe(v)
  })
})

describe('yamlFileName', () => {
  it('slugs the name, and names a nameless one', () => {
    expect(yamlFileName('Log in: happy path')).toBe('log-in-happy-path.yaml')
    expect(yamlFileName('로그인')).toBe('captured-flow.yaml')
  })
})
