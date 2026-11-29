---
component: Checkbox
source: components/ui/checkbox.tsx
cva: none
own: checked, state
---

# Checkbox

> Shared rules (state names, focus ring, disabled, tokens) live in [DESIGN.md](../../DESIGN.md).
> This file holds only what is specific to Checkbox.

`components/ui/checkbox.tsx` is shadcn's Checkbox on Radix and has no `cva`. `checked` and `state` below are what
renders, not `cva` axes (`checked` is the Radix prop). The dashboard has one call site: the list of taps to keep at the
end of Flow Capture's Match step.

## Anatomy

```
 unchecked        checked
┌────┐           ┏━━━━┓
│    │           ┃ ✓  ┃       box: 16 × 16px, 4px corners, 1px border
└────┘           ┗━━━━┛       check: 14px lucide Check, centred
```

- **Box** — 16 × 16px (`h-4 w-4`), 4px corners (`rounded-[4px]`), a 1px border. It does not shrink in a flex row.
- **Check** — lucide `Check` at 14px (`h-3.5 w-3.5`), centred, in the box's text color. It is only in the DOM while
  checked (Radix's Indicator).
- **No label of its own.** The call site gives it one (`Label htmlFor`, or a `<label>` around the row, below).

## Properties

### `checked`

Light / dark values.

| Value | Box | Check | Call sites |
|-------|-----|-------|-----------:|
| `false` | 1px `--input` border (`#ebebeb` / `#2e2e2e`) on `--background` (`#fafafa` / `#171717`) | None | 1 |
| `true` | `--primary` border and fill (`#171717` / `#fafafa`) | `--primary-foreground` (`#ffffff` / `#171717`) | 1 |

The colors change over the global 120ms (DESIGN.md). Radix's third value, `indeterminate`, is never set, so it is not
a value here.

### `state`

| Value | Looks like | Call sites |
|-------|------------|-----------:|
| `default` | As above | 1 |
| `focus` | Shared ring (DESIGN.md): 2px `--ring`, 2px `--background` offset, on keyboard focus only | 1 |
| `disabled` | 50% opacity, `not-allowed` cursor | 0 — defined, never set |

- **No `hover` style.** The box itself does not change under the pointer. At the call site the whole row is the
  label, so the pointer shows a hand over all of it.
- The box is a `<button>`, so the global press motion (DESIGN.md) applies: it moves down 1px while pressed.

## Variations at the call site

### Taps to keep (Flow Capture, Match)

When Match finishes with taps the app did not respond to while recording, an accordion below `Done` says how many will
be left out (see [accordion.md](./accordion.md)). Opened, it shows `Check the ones to keep.` and one row per tap:

```
┌──────────────────────────────────────────────────┐
│ ☐  #4 tapOn 40%, 60%                      again  │   row: 1px border, 8px corners, 16px × 12px padding
└──────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────┐
│ ☑  #7 tapOn 52%, 88%                             │   kept: --primary border, --accent fill at 40%
└──────────────────────────────────────────────────┘
```

| Part | What it is |
|------|------------|
| Row | A `<label>` around the checkbox and the text: 1px `--border`, 8px corners (`rounded-lg`), 16px across and 12px down (`px-4 py-3`), 12px between the box and the text. Rows are 8px apart |
| Kept row | `--primary` border and `--accent` at 40% behind it, so a kept tap reads as kept from across the list |
| Text | `#` step number and the step's label (`capturedStepLabel`: the flow step's name once matched, otherwise the raw action such as `tapOn 40%, 60%`), 14px medium on a 20px line, one line, truncated |
| `again` | An outline Badge in `--muted-foreground`, only on a tap that repeats an earlier one |

- **Every row is one line**, so the cards are the same height; a repeat is marked by the tag, not by more text.
- Focusing a row's checkbox, or hovering the row, shows that tap's picture on the left.

## Usage

- Use a checkbox to pick items from a list, where each can be on or off on its own and nothing happens until a
  separate button (here, Continue to edit).
- For one setting that takes effect at once, use a [Switch](./switch.md).
- Name it by its label (`id` / `htmlFor`). Keyboard: Tab reaches it, Space toggles it.

## Figma

Component set **Checkbox** (`103:106`) on the `Forms` page of tapflow-design-system — `checked` × `state`, 6 variants.
The names match this spec. The row, the label and the Badge are not in the set.
