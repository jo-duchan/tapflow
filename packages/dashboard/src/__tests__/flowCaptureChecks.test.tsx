import { useReducer } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { CapturedFlow, CapturedStep, RawStep, StepExpect } from '@tapflowio/flow-runner/browser'
import type { UIElement } from '@tapflowio/protocol'
import { EditScreen } from '@/components/flow-capture/screens'
import { initialState, reduce, type CaptureState } from '@/lib/flowCapture/machine'

// #1148: the checks tapflow added from what a tap changed in Match sit with what the person expects, in blue, and the
// person can take out one that changes by itself.
afterEach(cleanup)

const raw = (kind: string): RawStep => ({ at: 0, endAt: 0, outcome: 'landed', messages: [], kind, point: [0.5, 0.5] }) as unknown as RawStep
const el = (label: string, over: Partial<UIElement> = {}): UIElement => ({ role: 'text', label, frame: { x: 0.1, y: 0.2, width: 0.5, height: 0.05 }, enabled: true, ...over })
const delivered = { text: 'Delivered', role: 'text' }
// The screen the tap was made on: Send is there, and goes with the tap.
const beforeScreen = [el('Send', { role: 'button', frame: { x: 0.7, y: 0.9, width: 0.2, height: 0.05 } }), el('Hi there', { frame: { x: 0.1, y: 0.3, width: 0.3, height: 0.05 } })]
const online = { id: 'presence', text: 'Online' }
const send = { text: 'Send', role: 'button' }
const flowWith = (observed: StepExpect | null | undefined, secrets: Record<string, string> = {}): CapturedFlow => ({
  launchAdded: false,
  secrets,
  steps: [
    { raw: raw('launch'), step: { type: 'launchApp' } } as CapturedStep,
    { raw: raw('tap'), step: { type: 'tapOn', selector: { text: 'Send' } }, tree: beforeScreen, ...(observed === undefined ? {} : { observed }) } as CapturedStep,
  ],
})
const afterScreen = {
  tree: [el('Delivered', { frame: { x: 0.5, y: 0.5, width: 0.3, height: 0.04 } }), el('Online', { identifier: 'presence', frame: { x: 0.3, y: 0.08, width: 0.4, height: 0.04 } })],
  screenshot: 'blob:after',
}
const editOf = (observed: StepExpect | null | undefined, secrets: Record<string, string> = {}): CaptureState => reduce(
  { ...initialState, phase: 'edit', captured: flowWith(observed, secrets), name: 'Chat', reached: 2, screenshots: ['blob:0', 'blob:1'] },
  { type: 'step-after', index: 1, after: afterScreen },
)
const sendSaw = { appear: [delivered, online], gone: [send] }

function Harness({ from }: { from: CaptureState }) {
  const [state, dispatch] = useReducer(reduce, from)
  return <EditScreen state={state} dispatch={dispatch} flow={null} renameCheck={() => ({})} onVerify={vi.fn()} onBackToRange={vi.fn()} verifyRef={{ current: null }} />
}
const row = (n: number) => screen.getAllByRole('listitem')[n]!
// The rings a chip's element is drawn with, by position ("left,top"): drawn on their own layer, over the picture.
const rings = () => [...document.querySelectorAll<HTMLElement>('[data-lit-rings] > [data-lit]')].map((r) => `${r.style.left},${r.style.top}`)
const pick = (n: number) => fireEvent.click(within(row(n)).getAllByRole('button')[0]!)

describe('Edit, the checks tapflow added', () => {
  it('shows them on the chosen tap beside what is expected, a gone one said as gone, and counts only the person\'s', () => {
    render(<Harness from={editOf(sendSaw)} />)
    expect(within(row(1)).queryByText(/expected/)).toBeNull()
    expect(within(row(1)).queryByText('“Delivered”')).toBeNull()
    pick(1)
    const r = within(row(1))
    expect(r.getByRole('button', { name: 'Show “Delivered” on the screen after this tap, added by tapflow' })).toBeInTheDocument()
    expect(r.getByRole('button', { name: 'Show “Online” on the screen after this tap, added by tapflow' })).toBeInTheDocument()
    expect(r.getByText('“Send” gone')).toBeInTheDocument()
    // Who added a gone check is said in its name, not only in a hover title (review of #1148).
    expect(r.getByRole('button', { name: 'Show “Send” on the screen before this tap, where it still was, added by tapflow' })).toBeInTheDocument()
    expect(r.getByRole('button', { name: 'Remove the check that “Send” is gone' })).toBeInTheDocument()
    expect(r.getByRole('button', { name: /^Blue: added by tapflow/ })).toBeInTheDocument()
  })

  it('takes one out, says how many to restore, and puts them back', async () => {
    render(<Harness from={editOf(sendSaw)} />)
    pick(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: 'Remove the check that “Online” shows' }))
    expect(within(row(1)).queryByText('“Online”')).toBeNull()
    // Focus stays on the row, on the check that took the removed one's place.
    await waitFor(() => expect(document.activeElement).toBe(within(row(1)).getByRole('button', { name: 'Remove the check that “Send” is gone' })))
    fireEvent.click(within(row(1)).getByRole('button', { name: 'Restore 1 removed check' }))
    expect(within(row(1)).getByText('“Online”')).toBeInTheDocument()
    // Restore goes with the click: focus lands on the first check, not the page (review of #1148).
    await waitFor(() => expect(document.activeElement).toBe(within(row(1)).getAllByRole('button', { name: /^Remove the check/ })[0]))
    expect(within(row(1)).queryByRole('button', { name: /^Restore/ })).toBeNull()
  })

  it('moves focus to Restore once the last check is taken out, and then says nothing is checked', async () => {
    render(<Harness from={editOf({ appear: [online] })} />)
    pick(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: 'Remove the check that “Online” shows' }))
    await waitFor(() => expect(document.activeElement).toBe(within(row(1)).getByRole('button', { name: 'Restore 1 removed check' })))
    expect(within(row(1)).getByText('Nothing is checked after this tap.')).toBeInTheDocument()
  })

  it('shows a check\'s element on the screen the tap left', () => {
    render(<Harness from={editOf(sendSaw)} />)
    pick(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: 'Show “Online” on the screen after this tap, added by tapflow' }))
    expect(screen.getByRole('tab', { name: 'After this tap' })).toHaveAttribute('aria-selected', 'true')
    expect(rings()).toEqual(['30%,8%'])
    // Focus moving on to another element ends the showing: no ring passing under the dim (live check of #1419).
    fireEvent.focus(screen.getByRole('button', { name: 'Expect “Delivered”' }))
    expect(rings()).toEqual([])
  })

  it('says nothing is checked only when nothing is: a tap that changed nothing, unless the person expects something', () => {
    const { unmount } = render(<Harness from={editOf(null)} />)
    pick(1)
    expect(within(row(1)).getByText('Nothing is checked after this tap.')).toBeInTheDocument()
    unmount()
    render(<Harness from={reduce(editOf(null), { type: 'add-expected', index: 1, selector: { label: 'Delivered', exact: true } })} />)
    pick(1)
    expect(within(row(1)).queryByText('Nothing is checked after this tap.')).toBeNull()
  })

  it('leaves a tap Match did not watch to Verify, and says so only in the tooltip', () => {
    render(<Harness from={editOf(undefined)} />)
    pick(1)
    expect(within(row(1)).getByRole('button', { name: /^Match could not read the screen after this tap/ })).toBeInTheDocument()
    expect(within(row(1)).queryByText('Nothing is checked after this tap.')).toBeNull()
  })

  it('does not show a check holding a secret\'s value', () => {
    render(<Harness from={editOf(sendSaw, { CODE: 'Delivered' })} />)
    pick(1)
    expect(within(row(1)).queryByText('“Delivered”')).toBeNull()
    expect(within(row(1)).getByText('“Online”')).toBeInTheDocument()
  })

  // CodeRabbit on #1419: a check can require a state (a switch on); the chip and its names say it, as a run's report does.
  it('names the state a check requires', () => {
    render(<Harness from={editOf({ appear: [{ text: 'Notifications', role: 'switch', checked: true }], gone: [{ text: 'Wi-Fi', selected: false }] })} />)
    pick(1)
    expect(within(row(1)).getByText('“Notifications” (on)')).toBeInTheDocument()
    expect(within(row(1)).getByRole('button', { name: 'Remove the check that “Notifications” (on) shows' })).toBeInTheDocument()
    expect(within(row(1)).getByRole('button', { name: 'Remove the check that “Wi-Fi” (not selected) is gone' })).toBeInTheDocument()
  })

  // CodeRabbit on #1419: a check requiring a switch on shows that switch, not its twin that is off.
  it('shows only the element in the state a check requires', () => {
    const on = el('Alerts', { role: 'switch', checked: true, frame: { x: 0.1, y: 0.3, width: 0.3, height: 0.05 } })
    const off = el('Alerts', { role: 'switch', checked: false, frame: { x: 0.1, y: 0.5, width: 0.3, height: 0.05 } })
    const state = reduce({ ...editOf({ appear: [{ text: 'Alerts', role: 'switch', checked: true }] }) }, { type: 'step-after', index: 1, after: { tree: [on, off], screenshot: 'blob:after' } })
    render(<Harness from={state} />)
    pick(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: 'Show “Alerts” (on) on the screen after this tap, added by tapflow' }))
    expect(rings()).toEqual(['10%,30%'])
  })

  // Bundle ③ (B3): a gone check was on the screen before the tap, so it is shown there; the chip says it is pressed.
  describe('a gone check, on the screen before the tap', () => {
    const goneChip = () => within(row(1)).getByRole('button', { name: /^Show “Send” on the screen before this tap/ })
    const lit = () => document.querySelectorAll<HTMLElement>('[data-lit-rings] > [data-lit]')

    it('opens At this tap and shows the element there, and hides it when pressed again', () => {
      render(<Harness from={editOf(sendSaw)} />)
      pick(1)
      fireEvent.click(goneChip())
      expect(screen.getByRole('tab', { name: 'At this tap' })).toHaveAttribute('aria-selected', 'true')
      expect(goneChip()).toHaveAttribute('aria-pressed', 'true')
      expect(lit()).toHaveLength(1)
      expect((lit()[0] as HTMLElement).style.left).toBe('70%')
      fireEvent.click(goneChip())
      expect(goneChip()).toHaveAttribute('aria-pressed', 'false')
      expect(lit()).toHaveLength(0)
    })

    it('says it is not found when the screen before the tap does not hold it', () => {
      const gone = reduce(editOf({ gone: [{ text: 'Cancel', role: 'button' }] }), { type: 'step-after', index: 1, after: afterScreen })
      render(<Harness from={gone} />)
      pick(1)
      fireEvent.click(within(row(1)).getByRole('button', { name: /^Show “Cancel” on the screen before this tap/ }))
      expect(lit()).toHaveLength(0)
      expect(screen.getByText('Not found on this screen.')).toBeInTheDocument()
    })

    it('shows nothing on a turned app, whose tree is not the picture\'s', () => {
      const flow = flowWith(sendSaw)
      flow.steps[1] = { ...flow.steps[1]!, interfaceTurn: 90 } as CapturedStep
      const turned = reduce({ ...initialState, phase: 'edit', captured: flow, name: 'Chat', reached: 2, screenshots: ['blob:0', 'blob:1'] }, { type: 'step-after', index: 1, after: afterScreen })
      render(<Harness from={turned} />)
      pick(1)
      fireEvent.click(goneChip())
      expect(lit()).toHaveLength(0)
      // Not "not found": the tree may hold it, the picture cannot place it (CodeRabbit on #1437).
      expect(screen.getByText('The app was turned here, so this picture cannot show where it is.')).toBeInTheDocument()
      expect(screen.queryByText('Not found on this screen.')).toBeNull()
    })

    // Live check of bundle ③: a status label with an id whose text the tap changed left both chips pressed.
    it('presses one chip of an element whose text the tap changed, the one whose picture is showing', () => {
      const status = el('tapped:tab', { identifier: 'status', frame: { x: 0.3, y: 0.05, width: 0.4, height: 0.03 } })
      const flow = flowWith({ appear: [{ id: 'status', text: 'tapped:fab' }], gone: [{ id: 'status', text: 'tapped:tab' }] })
      flow.steps[1] = { ...flow.steps[1]!, tree: [status] } as CapturedStep
      const after = { tree: [{ ...status, label: 'tapped:fab' }], screenshot: 'blob:after' }
      render(<Harness from={reduce({ ...initialState, phase: 'edit', captured: flow, name: 'Chat', reached: 2, screenshots: ['blob:0', 'blob:1'] }, { type: 'step-after', index: 1, after })} />)
      pick(1)
      const gone = () => within(row(1)).getByRole('button', { name: /^Show “tapped:tab” on the screen before this tap/ })
      const appear = () => within(row(1)).getByRole('button', { name: /^Show “tapped:fab” on the screen after this tap/ })
      fireEvent.click(gone())
      expect(gone()).toHaveAttribute('aria-pressed', 'true')
      expect(appear()).toHaveAttribute('aria-pressed', 'false')
      fireEvent.click(appear())
      expect(appear()).toHaveAttribute('aria-pressed', 'true')
      expect(gone()).toHaveAttribute('aria-pressed', 'false')
    })

    it('presses only the chip shown, on its own picture: an appear chip after, a gone chip at', () => {
      render(<Harness from={editOf(sendSaw)} />)
      pick(1)
      const online = () => within(row(1)).getByRole('button', { name: /^Show “Online” on the screen after this tap/ })
      fireEvent.click(online())
      expect(online()).toHaveAttribute('aria-pressed', 'true')
      expect(goneChip()).toHaveAttribute('aria-pressed', 'false')
      fireEvent.click(goneChip())
      expect(online()).toHaveAttribute('aria-pressed', 'false')
      // Changing the tab hides what is shown.
      fireEvent.mouseDown(screen.getByRole('tab', { name: 'After this tap' }))
      expect(goneChip()).toHaveAttribute('aria-pressed', 'false')
    })
  })

  // Bundle ③ (D2): the shown element read as focus, all in one blue. Every ring on the picture is now the focus ring's
  // colour and width (2px); the shown element is set apart by the dim. A pressed chip takes the system's ring. No blue.
  it('draws hover, focus, picking and the shown element in the system\'s 2px ring, never blue', () => {
    render(<Harness from={editOf(sendSaw)} />)
    pick(1)
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'After this tap' }))
    const other = () => screen.getByRole('button', { name: 'Expect “Delivered”' })
    expect(other().className).toMatch(/hover:outline-2 hover:outline-ring hover:outline-offset-2/)
    expect(other().className).toMatch(/focus-visible:outline-2 focus-visible:outline-ring/)
    fireEvent.click(within(row(1)).getByRole('button', { name: /^Show “Online” on the screen after this tap/ }))
    const ring = document.querySelector<HTMLElement>('[data-lit-rings] > [data-lit]')!
    // An outline, so the gap between element and ring stays empty rather than a white band over the app.
    expect(ring.className).toMatch(/outline-2 outline-ring outline-offset-2/)
    expect(ring.className).not.toMatch(/outline-\[3px\]|ring-offset-background/)
    // While an element is shown no other one takes a hover ring: it would be a second, dimmed ring beside it.
    expect(other().className).not.toMatch(/hover:outline/)
    expect(other().className).toMatch(/focus-visible:outline-2/)
    const chip = within(row(1)).getByRole('button', { name: /^Show “Online”/ }).parentElement!
    expect(chip.className).toMatch(/ring-2 ring-ring/)
    for (const e of [ring, other(), chip]) expect(e.className).not.toMatch(/blue|machine-solid/)
  })

  // Live check of bundle ③: a ring at the screen's edge was cut off with the picture.
  it('draws the shown element\'s ring outside the layer that clips the dim', () => {
    render(<Harness from={editOf(sendSaw)} />)
    pick(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: /^Show “Online” on the screen after this tap/ }))
    const layer = document.querySelector<HTMLElement>('[data-lit-rings]')!
    for (let at: HTMLElement | null = layer; at && at !== document.body; at = at.parentElement) expect(at.className).not.toMatch(/overflow-hidden/)
    const dim = document.querySelector<SVGElement>('[data-lit-dim]')!
    expect(dim.getAttribute('class')).toMatch(/overflow-hidden/)
  })

  // Live check of bundle ③: a check on a large area with no label (a zoom surface) pressed its chip and drew nothing.
  it('shows an element no one can pick, and says so when the screen after the tap does not hold it', () => {
    const zoom = el('', { identifier: 'zoom', frame: { x: 0.05, y: 0.2, width: 0.9, height: 0.7 } })
    const state = reduce(editOf({ appear: [{ id: 'zoom' }, { id: 'gone-already' }] }), { type: 'step-after', index: 1, after: { tree: [zoom], screenshot: 'blob:after' } })
    render(<Harness from={state} />)
    pick(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: /^Show “zoom”/ }))
    expect(rings()).toEqual(['5%,20%'])
    expect(screen.queryByText('Not found on this screen.')).toBeNull()
    fireEvent.click(within(row(1)).getByRole('button', { name: /^Show “gone-already”/ }))
    expect(rings()).toEqual([])
    expect(screen.getByText('Not found on this screen.')).toBeInTheDocument()
  })

  // Review of bundle ③: nothing drawn for an element not found, so the others keep their hover ring.
  it('keeps the hover ring when the element shown is not on the screen', () => {
    render(<Harness from={editOf({ appear: [{ id: 'missing' }] })} />)
    pick(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: /^Show “missing”/ }))
    expect(screen.getByRole('button', { name: 'Expect “Delivered”' }).className).toMatch(/hover:outline-2/)
  })

  // Review of bundle ③: two matches each dimmed the other with its own shadow. One dim, one hole per element.
  it('dims once around several shown elements, a hole for each', () => {
    const twin = (y: number) => el('Delete', { role: 'button', frame: { x: 0.1, y, width: 0.3, height: 0.05 } })
    const state = reduce(editOf({ appear: [{ text: 'Delete', role: 'button' }] }), { type: 'step-after', index: 1, after: { tree: [twin(0.3), twin(0.6)], screenshot: 'blob:after' } })
    render(<Harness from={state} />)
    pick(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: /^Show “Delete”/ }))
    expect(rings()).toEqual(['10%,30%', '10%,60%'])
    expect(document.querySelectorAll('[data-lit-dim] > rect')).toHaveLength(1)
    expect(document.querySelectorAll('[data-lit-dim] [data-lit-hole]')).toHaveLength(2)
  })

  // CodeRabbit on #1437: holes in one path that overlap fill again. The dim is masked by every element instead.
  it('keeps overlapping shown elements clear: the dim is masked, not cut by holes that cancel', () => {
    const frame = { x: 0.1, y: 0.3, width: 0.3, height: 0.05 }
    const state = reduce(editOf({ appear: [{ text: 'Delete' }] }), { type: 'step-after', index: 1, after: { tree: [el('Delete', { role: 'button', frame }), el('Delete', { frame })], screenshot: 'blob:after' } })
    render(<Harness from={state} />)
    pick(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: /^Show “Delete”/ }))
    const dim = document.querySelector('[data-lit-dim] > rect')!
    const mask = document.querySelector('[data-lit-dim] mask')!
    expect(dim.getAttribute('mask')).toBe(`url(#${mask.id})`)
    expect([...mask.querySelectorAll('rect')].map((r) => r.getAttribute('fill'))).toEqual(['white', 'black', 'black'])
  })

  // Live check of bundle ③: the shown element and a picked one were ringed at once.
  describe('one thing on the picture at a time', () => {
    const offer = () => screen.queryByRole('group', { name: /^Expect “Delivered”/ })
    const showOnline = () => fireEvent.click(within(row(1)).getByRole('button', { name: /^Show “Online” on the screen after this tap/ }))

    it('picking an element ends the showing, and showing one takes the offer away', () => {
      render(<Harness from={editOf(sendSaw)} />)
      pick(1)
      showOnline()
      fireEvent.click(screen.getByRole('button', { name: 'Expect “Delivered”' }))
      expect(rings()).toEqual([])
      expect(offer()).not.toBeNull()
      showOnline()
      expect(offer()).toBeNull()
      expect(rings()).toEqual(['30%,8%'])
    })

    it('a press outside the pictures takes both away, but not a press on a chip, which hides by its own click', () => {
      render(<Harness from={editOf(sendSaw)} />)
      pick(1)
      fireEvent.mouseDown(screen.getByRole('tab', { name: 'After this tap' }))
      fireEvent.click(screen.getByRole('button', { name: 'Expect “Delivered”' }))
      fireEvent.pointerDown(document.body)
      expect(offer()).toBeNull()
      showOnline()
      fireEvent.pointerDown(document.body)
      expect(rings()).toEqual([])
      // The shown chip pressed again: its press is not a press outside, and its click hides.
      showOnline()
      const chip = within(row(1)).getByRole('button', { name: /^Show “Online” on the screen after this tap/ })
      fireEvent.pointerDown(chip)
      expect(rings()).toEqual(['30%,8%'])
      fireEvent.click(chip)
      expect(rings()).toEqual([])
      // A press on the picture itself keeps what is shown.
      showOnline()
      fireEvent.pointerDown(screen.getByRole('img', { name: /^The screen after/ }))
      expect(rings()).toEqual(['30%,8%'])
    })
  })
})

// #1148 B1: the numbers in an appear check are what a person clicks to ignore them.
describe('Edit, ignoring the numbers of a check', () => {
  const cart = { text: 'Step 2 of 5', role: 'text' }

  it('makes every number of an appear check one toggle, shown as # when on', () => {
    render(<Harness from={editOf({ appear: [cart, delivered], gone: [{ text: 'Cart 2', role: 'text' }] })} />)
    pick(1)
    const r = within(row(1))
    const numbers = () => [...row(1).querySelectorAll<HTMLButtonElement>('[data-check-numbers]')]
    expect(numbers().map((b) => b.textContent)).toEqual(['2', '5'])
    // One name and one tab stop per check: the state is aria-pressed's to say (review of #1148 B1).
    const toggle = r.getByRole('button', { name: 'Ignore the numbers in “Step 2 of 5”' })
    expect(toggle).toBe(numbers()[0])
    expect(numbers()[1]).toHaveAttribute('tabindex', '-1')
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(numbers()[1]!)
    expect(numbers().map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['#', 'true'], ['#', 'true']])
    expect(r.getByRole('button', { name: 'Ignore the numbers in “Step 2 of 5”' })).toHaveAttribute('aria-pressed', 'true')
    // The chip still says which check it is, with what it now matches.
    expect(r.getByRole('button', { name: 'Show “Step 2 of 5” (any number) on the screen after this tap, added by tapflow' })).toBeInTheDocument()
    fireEvent.click(numbers()[0]!)
    expect(numbers().map((b) => b.textContent)).toEqual(['2', '5'])
  })

  it('makes a number with its separators one toggle', () => {
    render(<Harness from={editOf({ appear: [{ text: 'Total 1,250 items', role: 'text' }] })} />)
    pick(1)
    expect([...row(1).querySelectorAll('[data-check-numbers]')].map((b) => b.textContent)).toEqual(['1,250'])
  })

  it('says why a number is clickable when a check holds one, and stays as it is toggled', () => {
    render(<Harness from={editOf({ appear: [cart, delivered] })} />)
    pick(1)
    const hint = /If a number can differ from run to run/
    expect(within(row(1)).getByText(hint)).toBeInTheDocument()
    fireEvent.click(row(1).querySelector('[data-check-numbers]')!)
    expect(within(row(1)).getByText(hint)).toBeInTheDocument()
  })

  it('offers nothing on a gone check or on text without a number', () => {
    render(<Harness from={editOf({ appear: [delivered], gone: [{ text: 'Cart 2', role: 'text' }] })} />)
    pick(1)
    expect(within(row(1)).queryByRole('button', { name: /numbers/ })).toBeNull()
    expect(within(row(1)).queryByText(/If a number can differ/)).toBeNull()
  })
})
