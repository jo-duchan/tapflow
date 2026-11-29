---
component: Accordion
source: components/ui/accordion.tsx
cva: none
own: state
---

# Accordion

> Shared rules (state names, focus ring, disabled, tokens) live in [DESIGN.md](../../DESIGN.md).
> This file holds only what is specific to Accordion.

`components/ui/accordion.tsx` is shadcn's Accordion on Radix: `Accordion`, `AccordionItem`, `AccordionTrigger`,
`AccordionContent`. It has no `cva`; `state` below is Radix's open or closed, not a prop. Both call sites use a single
item that can close (`type="single" collapsible`): the review of taps at the end of Flow Capture's Match step, and
each release in App Center, which overrides most of the trigger's look (below).

## Anatomy

```
┌───────────────────────────────────────────────────┐
│ 3 taps the app didn’t respond to will be left out. ⌄│   trigger: 16px above and below, 14px medium
├───────────────────────────────────────────────────┤
│ Check the ones to keep.                             │   content: 14px, 16px below
│ …                                                   │
└───────────────────────────────────────────────────┘   item: 1px --border below
```

- **Item** — a 1px `--border` line below it (`border-b`). No fill, no padding of its own.
- **Trigger** — the header row: a `<button>` inside a heading, `h3` unless the call site sets `headerLevel`. Its text
  is 14px medium, left-aligned, with 16px above and below (`py-4`) and 16px between the text and the chevron.
- **Chevron** — lucide `ChevronDown`, 16px, `--muted-foreground`, at the right end. It turns 180° when open, over 200ms.
  `chevron={false}` leaves it out, for a call site that draws its own.
- **Content** — 14px text, 16px below (`pb-4`), none above. Its height animates open and closed over 200ms ease-out
  (`accordion-down` / `accordion-up`); with reduced motion it appears and goes at once. A closed panel is not in the
  DOM.

## Properties

### `state`

| Value | Looks like | Call sites |
|-------|------------|-----------:|
| `closed` | The trigger alone; chevron pointing down | 2 |
| `open` | The trigger and the content below it; chevron pointing up | 2 |

- **Hover** underlines the trigger's text. **Focus** is the shared ring (DESIGN.md): 2px `--ring`, 2px `--background`
  offset, on keyboard focus only. Neither is a value here: they sit on top of either state.
- The trigger is a `<button>`, so the global press motion (DESIGN.md) applies.

## Variations at the call site

### Taps to keep (Flow Capture, Match)

The default look, with no line under the item (`border-b-0`). The trigger says how many taps will be left out
(`3 taps the app didn’t respond to will be left out.`, or `All 3 taps … will be kept.` once every one is checked), and
Continue to edit is described by it. The content starts with `Check the ones to keep.` (12px, `--muted-foreground`)
above the list of [checkbox](./checkbox.md) rows. It starts closed: Continue alone leaves the taps out.

### A release (App Center)

```
╭───────────────────────────────────────────────────╮
│ ›  1.4.0  (3 builds)                              │   header: 16px × 12px, --card, no underline
├───────────────────────────────────────────────────┤
│ BuildRow                                          │   content: --card, 1px --border above, no padding below
│ BuildRow                                          │
╰───────────────────────────────────────────────────╯   8px corners, shadow-card-2
```

| Part | What it is |
|------|------------|
| Container | The Accordion itself is the card: 8px corners (`rounded-lg`), `shadow-card-2`, clipped. One accordion per release, so each opens on its own |
| Trigger | `h2`. 16px across, 12px down (`px-4 py-3`), `--card`, regular weight. Hover fills it with `--accent` at 50% instead of underlining |
| Chevron | Its own: lucide `ChevronRight`, 16px, `--muted-foreground`, **before** the text, turned 90° when open. The built-in chevron is off |
| Text | The version in TechLabel, 14px medium `--foreground`, then `(3 builds)` in 12px `--muted-foreground`, 8px apart |
| Focus | The ring is drawn **inside** the trigger, with no offset: the card clips anything outside it |
| Content | `--card`, a 1px `--border` line above, no padding below; the build rows fill it |

## Usage

- Use an accordion for a section most people do not need open: the summary is the trigger, the detail is the content.
- Put the trigger in a heading at the right level for the page (`headerLevel`), so a screen reader can move between
  sections by heading.
- Keyboard: Tab reaches the trigger, Space or Enter opens and closes it.

## Figma

Component set **AccordionItem** (`105:51`) on the `Data display` page of tapflow-design-system — `state`, 2 variants,
with a `Title` property and a `Content` slot. The names match this spec. The App Center release is not a variant here:
tapflow-product draws it as frames on the App Center screens.
