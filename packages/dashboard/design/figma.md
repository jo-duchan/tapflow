# Working in the Figma files

Read this before any work in the dashboard's Figma files, by hand or through the Figma MCP. The code is the source of
truth: Figma follows it, and a change made only in Figma is not done. [DESIGN.md](../DESIGN.md) holds the tokens and
rules; this file holds how the Figma files are organised and what has bitten work in them.

## The files

| File | Key | What it is |
|------|-----|------------|
| [tapflow-design-system](https://www.figma.com/design/9RPM7LAjqD4pJQNuEGY16b/tapflow-design-system) | `9RPM7LAjqD4pJQNuEGY16b` | The library: variables, text and effect styles, and one component per `components/ui` primitive. Each component has a `— spec` frame linking its [`design/components/*.md`](./components/) or its source |
| [tapflow-product](https://www.figma.com/design/A0fjkaa7vHsHnBenKVqY3Q/tapflow-product) | `A0fjkaa7vHsHnBenKVqY3Q` | The dashboard's screens, built from library instances |
| [tapflow-playground](https://www.figma.com/design/JCdweXu0GKJiLwQCq0sKk9/tapflow-playground) | `JCdweXu0GKJiLwQCq0sKk9` | The team's drafts, meeting notes and UX test captures. Never published: it is a file of its own so that publishing tapflow-product cannot carry it |

**tapflow-design-system pages:** Cover and Updates are Figma Specs (Markdown). Foundations (colour, type, layout,
shapes, elevation, states) and Components (Actions, Forms, Overlays, Navigation, Data display) are canvas pages.
**Every publish gets an entry at the top of Updates**, newest first.

**tapflow-product pages**, grouped under empty header pages (`——— Screens ———`, `——— Components ———`) the way
tapflow-design-system groups Foundations and Components:

| Page | Contents |
|------|----------|
| `Cover` | The file's cover |
| `App Center`, `QA Session`, `Automation`, `Mac Resources`, `Settings`, `Sign` | The screens, one page per area of the dashboard's sidebar and one section per route or feature. `Automation` holds Flow Capture, Flow Runs and AI Session Watch; `Settings` holds Team and Tokens; `Sign` holds the public routes and 404 |
| `Local components` | Parts the library does not hold: lucide icons as `icon/<name>`, the device frames, cards and panels of QA Session and Flow Capture |

## What goes where

- **The library holds what `components/ui` holds.** A primitive used on a screen but missing from the library is
  added to the library, with a spec frame, before the screen is built. Adding it as a local stand-in means swapping
  every instance later.
- **tapflow-product's Local components hold domain parts**: the Mac and device cards, the device frames, the
  simulator toolbar and info card, the session panel, range tiles, trace steps. They are built from library
  instances where they can be.
- **Icons are lucide's SVG**, imported once as a local `icon/<name>` component. Button, SidebarMenuButton and
  TabsTrigger take them in an `Icon` slot; on a filled button, recolour the icon to `Primary/Foreground`.

## Building screens in tapflow-product

- **Which code:** until the file is shared outside the team, screens follow `origin/main`. After that they follow the
  latest npm release.
- **Frames are 1920×1080.** A page that scrolls in the dashboard (Settings › Default, a run's detail) is as tall as
  its content.
- **One section per route or feature**, section fill `#444` so the frames stand out. Frame names say the state
  (`Flow Runs — loading`), with no `(new)`-style suffix: every frame in this file is the current screen, and a
  draft lives in tapflow-playground.
- **Words come from the code, verbatim.** Search the source for every string; do not write a plausible one. Sample
  data is neutral (`admin@example.com`, Food Truck, `com.example.*`). A flow's YAML uses the syntax in
  [docs/automation/flows.md](../../../docs/automation/flows.md).
- **Device screens reuse captured images.** The iOS bezel is a PNG the agent sends, not something the dashboard
  draws, so the captured bezel is closer to the real thing than a drawn one.
- **One frame is one moment.** Before drawing a state, find the condition each mark on it hangs on in the code and
  check they can all be true together. An arrange-mode frame once showed the dashed New app drop zone, which is drawn
  only while a row is dragged, beside a merge's preview row and faded source row, which exist only after the drop
  while its confirmation is open (`incoming`, `held`), and without the dialog itself: no input reaches that screen.
  A condition can cover more than one moment: `showNewApp` is also true while a split is confirmed, when the same
  slot is drawn as the new app instead of the dashed zone.
  Where marks look alike (a drop-target ring and a focus ring), the frame name says which state it is.
- **A grid gives every column the same fixed width.** Children set to Fill in each row come out different widths
  wherever a row is short or a label is long. The width is the row's, less its gaps, divided by the columns, so
  recompute it on any frame whose content area is a different width: QA Session's 3-column cards are 410px beside
  the expanded sidebar and 480px beside the collapsed one. The column count follows the window (`lg:`, `2xl:` are
  viewport breakpoints), not the content area, so collapsing the sidebar keeps three columns at 1920px.

## Drafting in tapflow-playground

A draft starts from a fresh copy of the frames in tapflow-product, not from an older copy left in the playground, and
the finished draft is pasted back. Nothing of record lives in the playground: no screen and no component.

What a copy keeps, measured 2026-12-02 with tapflow-product not published as a library:

- **Into the playground, every link holds.** Library instances stay on the library. Instances of tapflow-product's
  Local components become remote instances of the product's own components (same key), and the playground gains no
  local copy. They do not receive the product's later changes, which is why a draft starts from a fresh copy.
- **Back into tapflow-product, an instance swapped into another instance does not come home.** Instances placed
  directly relink to `Local components`; an icon in a toolbar button's `Icon` slot comes back as a hidden remote copy
  of the product's own component. It looks the same and stops following the component. The panel cannot show the
  difference, since the slot reads `Modified` either way, and these sit several instances deep.
- **A component made in the playground moves as a new component.** Its main component pasted into tapflow-product
  becomes a local component with a new key, and instances pasted with the screen still point at the playground's.

Publishing tapflow-product as a library was considered and not done. It might relink the swapped instances, it does
not fix the moved component, and it puts a second library beside the design system in every file's Assets.

So a draft goes back in this order, and the check is run through the MCP, not by hand:

1. A new local part: paste its main component into `Local components` first. A new library component goes through
   "Changing the library" below; the playground only drafts it.
2. Paste the screens.
3. **Link check.** Collect the keys of the components on `Local components`. On every screen page, swap each
   instance whose main component is `remote` and whose key, or its set's key, is among them to the local component,
   outermost first. Then list the remote instances that are neither local nor importable with
   `importComponentByKeyAsync`: those point into the playground. Swap each to the local component of the same name,
   or report it if there is none. Both counts end at zero.
4. Run the stale-instance check in step 5 of "Changing the library".

## Changing the library

1. Change the code and its spec first; Figma follows.
2. Edit the component in place. Do not build a new variant by cloning one that holds a slot (see below).
3. Add an entry to Updates.
4. Publish, then accept the update in tapflow-product.
5. **Check that the instances moved.** Accepting an update has left instances on the old copy: compare each remote
   instance's `mainComponent.id` with `importComponentByKeyAsync(key)`. Swap the stale ones, outermost first;
   `swapComponent` kept slot content and text overrides. The count of stale instances should end at zero.

### Deciding a component's variants

- **Count the call sites before building** (`grep -rn --include='*.tsx' '<Name' packages/dashboard`), and rank missing components by how
  many files import them from `@/components/ui`.
- **A variant is something the render changes, not a prop that exists.** `TooltipContent` takes `side`, but with no
  arrow the four sides look the same, so it is not an axis. The reverse also holds: `SelectTrigger` has no size in
  its `cva`, yet call sites use four heights.
- **Something defined is not something rendered.** Check that a call site can reach it: `DropdownMenuRadioItem` had
  one call site that no device could ever render, and `form.tsx` has none.
- **Keep one set per code component.** Button stays one set of 168 variants because `destructive` is a value of its
  `variant` prop; a separate "Button Danger" would stop mapping one to one.

Rows and cards are slot-based, so a screen fills them rather than detaching: TableRow takes TableHead or TableCell in
`Cells`, TableCell takes anything in `Content`, Card takes its body in `Content` and header controls in
`Header actions`, Dialog takes its body in `Body`, Field takes its control in `Control`.

## Plugin API behaviour that has cost time

Each of these produced a screen that looked right in one check and wrong on the canvas.

- **A paint opacity on a bound variable does not survive.** Set it before binding, after binding or on a copied paint:
  it is saved as 100%. Put the alpha on the layer (`node.opacity`). When a node has both a translucent fill and an
  opaque stroke, draw the fill as its own layer under it.
- **`node.screenshot()` can disagree with the canvas.** It drew those translucent fills as translucent. Check with the
  MCP's `get_screenshot`, which renders on the server.
- **Cloning a node that contains a slot returns a plain frame**, and its text nodes lose their property links. Dialog
  `xl`, cloned from `lg`, could not take a body and kept the placeholder title until each was linked again
  (`componentPropertyReferences = { slotContentId }`, `{ characters }`).
- **`figma.createFrame()` comes with a white fill and a 100×100 size.** Set `fills = []`. An empty frame used as a
  spacer keeps its 100px height and stretches its row; Field's label row shipped with the white fill and showed as a
  strip on a dialog's `--background`.
- **Spacers depend on their parent's direction.** One in a horizontal row should be 1px tall; one in a vertical stack
  (the sidebar's, pushing the user to the bottom) fills the height. Collapsing all of them at once broke the sidebar.
- **A slot's layout direction cannot be changed on an instance.** To lay content out in a row inside a vertical slot,
  put a horizontal frame in the slot.
- **A slot and its parents clip an outside stroke.** CSS draws `ring-2` as a box-shadow that nothing clips; an
  outside stroke on the first child of Card's `Content` lost its top edge until `clipsContent` was turned off up the
  chain.
- **Nothing can be appended to an instance** except into a slot. Give the component a slot, or wrap the instance.
- **`findOne` and `findAll` skip hidden children of instances** unless `figma.skipInvisibleInstanceChildren = false`.
- **`resize()` sets both axes to fixed.** Set sizing modes after it, and set `layoutSizingVertical = 'HUG'` on frames
  that should grow with their text.
- **A component set does not grow with its variants.** Call `resizeWithoutConstraints` after moving them; the default
  variant is the one at the top left.
- **A text node set to Fill with the default auto-width collapses to nothing.** Set `textAutoResize = 'HEIGHT'`
  first.
- **In a collection with two or more modes, binding an alias does not update the paint's literal colour**, and some
  renders use the literal. Pass the resolved colour as the literal when you bind.
- **Draw a focus ring as an absolute child**, not a drop shadow: `x`/`y` −4 and the parent's size +8 with a 2px inside
  stroke for `ring-2 ring-offset-2`. A drop shadow sits behind the node and shows through a translucent fill. Keep
  the same layers in every variant, or overrides break when the variant changes.
- **A stroke adds to an auto-layout frame's hug size**, even inside. A variant that draws the border has to give that
  room back from its padding.
- **The library Select puts 8px between its value and its chevron**, which shadcn's trigger does not, so a value that
  fits at the code's width can be cut off. Measure the text and widen the instance.

## Before reporting

Render **every frame** you created or changed with `get_screenshot` (server render), not one per batch, and look for:

- text that wraps or is cut off: card titles, select values, long inputs (links, tokens, commands)
- content cut off at the bottom of a card or slot with a fixed height
- a focus ring clipped into a stray line, or a white strip behind a label
- an icon the same colour as the button it sits on
- a translucent fill drawn solid

Report a problem that needs a library change separately from what the screen itself can fix: it lands only after a
publish, an accepted update and the stale-instance check above.
