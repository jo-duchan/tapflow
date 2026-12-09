---
component: CodeBlock
source: components/ui/code-block.tsx
cva: codeBlockVariants
own: size
---

# CodeBlock

> Shared rules (state names, focus ring, disabled, tokens) live in [DESIGN.md](../../DESIGN.md).
> This file holds only what is specific to CodeBlock.

`components/ui/code-block.tsx` is shadcn's CodeBlock (registry `radix-nova/code-block`), carried to Tailwind 3:
`CodeBlock`, `CodeBlockHeader`, `CodeBlockTitle`, `CodeBlockActions`, `CodeBlockCopyButton`, `CodeBlockContent`,
`CodeBlockLine`. `variant` below is the key of `codeBlockVariants`, which is the source of truth;
`scripts/__tests__/designSpecMatchesCva.test.mjs` fails when the two disagree. `size` is a prop the block reads
through `data-size`, not a `cva` axis. Highlighting is separate (`useHighlightedCode`, Shiki), so plain text costs
nothing extra.

The one full block is a flow's YAML in Flow Capture. App Log uses the copy button alone.

## Anatomy

```
╭──────────────────────────────────────────────────╮
│ Flow YAML                                  [⧉]   │   header: title + actions, --muted-foreground
│  1  appId: com.example.foodtruck                 │
│  2  ---                                          │   content: monospace, relaxed lines
│  3  - launchApp                                  │   line numbers: right-aligned, --muted-foreground
╰──────────────────────────────────────────────────╯   8px corners, 1px border
```

- **Block** — full width, 8px corners (`rounded-lg`), clipped. Text is 14px (12px at `size=sm`).
- **Header** (optional) — title and actions on one row, 8px apart, 12px in from the top and sides (10px at `sm`), in
  `--muted-foreground`. Its presence takes the content's top padding down to 8px.
- **Title** — 14px medium `--foreground` (12px at `sm`), one line, truncated. A 14px icon before it is allowed.
- **Copy button** — a ghost icon Button, 28px (`size-7`), with lucide `Copy` at 14px. After a copy it shows `Check` for
  2 seconds and is named `Copied`, said once by a live region. With no clipboard (a plain-HTTP page) the call site can
  pass its own `copy`; the YAML one selects the text instead.
- **Content** — a `<pre>`: 12px padding on every side (10px at `sm`), monospace with relaxed line height. It scrolls
  in both directions and takes keyboard focus so it can be scrolled; named (`aria-label`), it is a region. `wrap` wraps
  long lines instead of scrolling sideways.
- **Line numbers** (`lineNumbers`) — a column at least 24px wide, right-aligned, `--muted-foreground`, 12px before the
  code. Not selectable, so a copied selection has no numbers in it.

## Properties

### `variant`

Light / dark values.

| Value | Looks like | Call sites |
|-------|------------|-----------:|
| `default` | 1px `--input` border (`#ebebeb` / `#2e2e2e`), `--background` fill, `--foreground` text | 1 |
| `destructive` | 1px `--destructive` border at 30%, `--destructive` text, no fill of its own | 0 — defined, never set |

### `size`

| Value | Text | Padding (header and content) | Call sites |
|-------|------|------------------------------|-----------:|
| `default` | 14px | 12px | 0 — the default, never used |
| `sm` | 12px | 10px | 1 |

### Focus

Not a value of its own. When the content has keyboard focus, the block draws a 2px ring in `--ring` at 50%, and the
`default` border turns `--ring`. The copy button has the shared ring (DESIGN.md).

### Lines

`CodeBlockLine` has its own `cva` (`codeBlockLineVariants`): `default`, `added` (`--muted` fill), `removed`
(`--destructive` at 10%) and `highlighted` (`--muted`). No call site sets one, so every line is `default`.

## Variations at the call site

### Flow YAML (Flow Capture, Edit and Export)

`size="sm"`, a header titled `Flow YAML` with the copy button, line numbers, and the YAML highlighted. On Edit it
takes the device picture's place when the YAML is shown and fills that column's height; on Export it fills the space
between the file name and the notes below. Both fill their space; without `fill` the block stops at 288px
(`max-h-72`) and scrolls.

### App Log copy button

`CodeBlockCopyButton` alone, in the App Log header: 24px (`size-6`), 14px icons, `--muted-foreground` turning
`--foreground` on hover with no hover fill, to match the `App logs` toggle beside it. It copies the whole log from the
buffer, open or collapsed.

## Usage

- Use a code block for text someone will read as code or copy whole: a flow, a command, a config.
- Name the content (`aria-label`) when there is a title, so the scrolling region has the same name.
- Keyboard: Tab reaches the copy button, then the content; arrow keys scroll it.

## Figma

Component set **CodeBlock** (`105:38`) on the `Data display` page of tapflow-design-system — `size`, 2 variants, with
`Title`, `Code`, `Line numbers`, `Show header` and `Show line numbers` properties. `variant=destructive` and the line
variants are not drawn: no call site renders them.
