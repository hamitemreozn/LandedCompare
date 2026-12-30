# Design System

What the interface is made of and which rules keep it in one piece. The first
half describes the design as it is; how it came about is at the end, in short.

The brief for the redesign of December 2026 was one sentence from the owner:
useful, learnable by anyone who opens it, modern and elegant, with the
refinement of simplicity.

## The idea: the way of the goods

Everything the application records is a stage of one journey: a quote, an
order, goods on the way, goods on the shelf, goods at the customer. The
interface says that everywhere, in the same order and with the same few
signs, so what is learnt on one screen holds on the next.

| Where | What it shows |
| --- | --- |
| Navigation | The six operations screens in the order goods move, joined by a line |
| Home ([`DashboardScreen`](../src/features/dashboard/DashboardScreen.tsx)) | The five stops with their counts, then what is waiting for someone, then shortcuts |
| A document ([`Journey`](../src/features/shared/Journey.tsx)) | Where its goods are, one sentence on what happens next, and the one action that does it |
| A project ([`ProjectEditor`](../src/features/analysis/ProjectEditor.tsx)) | Four numbered steps, ticked once they have content |
| Sign-in | The same route as a chart |

Rules that follow from it:

1. **Stops are places, not statuses.** "At the supplier, on the way, in
   customs, at the door, in the warehouse" needs no explaining. The status
   word stays beside the title.
2. **The gold dot means "look here"** and nothing else: a stop with work
   waiting, the place the goods are at, the supplier that costs least. It is
   never the only sign; the same thing is always said in words.
3. **Solid is yours, hatched is not.** In every bar the solid part is what is
   free or what the goods cost; the hatched part is what is held back or what
   comes on top. This holds without colour, on paper and for colour-blind
   readers.
4. **One primary action per screen**, in navy, where the next step is.
   Everything else is quieter; what is rarely needed is folded away
   ("Change status", project details, how a cost is divided).

## Learning by using

- **Home answers "what do I do now?"** [`homeTasks`](../src/features/dashboard/homeTasks.ts)
  works the list out from the documents themselves. Nothing is stored: a task
  exists while the record is in the state that needs a hand. Overdue work
  comes first, then what has waited longest. A new company sees four set-up
  steps that tick themselves off and then disappear.
- **Help beside the screen.** The "Yardım" button in the top bar opens
  [`HelpPanel`](../src/features/shell/HelpPanel.tsx): what this screen is for,
  how to use it, what its words mean. It covers nothing on a wide screen and
  follows along when the screen changes. Its texts are in
  [`guide.ts`](../src/i18n/resources/guide.ts); a test requires them for every
  route, in both languages.
- **Search for anything** (⌘K, or Ctrl K):
  [`Finder`](../src/features/shell/Finder.tsx) finds records, screens and
  "new …" commands from a few letters of each word.
- **Every command has a name of its own.** An incoming and an outgoing
  shipment were both "Yeni Sevkiyat" once, and the wrong one was opened. A
  test now fails when two commands share a name.
- **An empty place says what belongs there** and offers the first step.
- **Forms have addresses** (`#/products/new`, `#/suppliers/<id>`), one frame
  (way back, name, fields), and ask before unsaved work is left, whichever way
  it is left.
- **Saving is always in reach** in long documents: the
  [`SaveBar`](../src/features/shared/SaveBar.tsx) appears with the first
  change and floats at the foot of the page.

## Brand assets

Five frozen SVG marks live under `src/assets/brand/` (also duplicated as
inline JSX in [`src/ui/Brand.tsx`](../src/ui/Brand.tsx) — `BrandMark` and
`AppIconTile` — so they can render without a network request):

| File | Use |
| --- | --- |
| `lc-mark.svg` | Standard mark, ≥24px. |
| `lc-mark-small.svg` | ≈16–20px only. No dot; thicker optical stroke so the mark doesn't disappear at small sizes. Used for `public/favicon.svg`. |
| `lc-mark-mono.svg` | Single-colour contexts. |
| `lc-mark-dark.svg` | Dark surfaces. |
| `app-icon.svg` | A rounded-square tile carrying the **master mark's exact geometry** (see "Master mark" below), scaled and centred, not redrawn — used for the sidebar's brand slot (`AppShell`'s and `BootScreens`'s `.brand__mark`). |

The wordmark is **always plain text** — "LandedCompare" (PascalCase) in IBM
Plex Sans 600 — never an SVG with live `<text>`. There is no outlined
wordmark; it does not exist yet and this phase does not invent one.

### Master mark

`lc-mark.svg` (and `src/ui/Brand.tsx`'s `MASTER_L_PATH` / `MASTER_C_PATH` /
`MASTER_DOT`) is the **unquestioned master geometry** every other rendering
of the mark derives from:

- L: `M15 16 L15 44 L29 44`
- C: `M29 28.06 A12 12 0 1 1 29 43.94`
- Join point: ≈`(29, 44)`
- Gold dot: `cx=29 cy=44 r=3.2`

`app-icon.svg` and `AppIconTile` place this exact `d` inside a
`translate(9.6,8) scale(0.8)` group, not an independently redrawn L/C — that
is what keeps the tile's monogram optically identical to the standalone mark
(same join, same dot position, same proportions) rather than merely similar.
Only the padding/centring transform and the tile-specific colours (white L,
`#8FA3FF` C for contrast on the `#1B2A55` navy background, `#C99A3D` dot) are
tile-specific.

## Typography

Self-hosted via `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono`,
registered in [`src/main.tsx`](../src/main.tsx). No Google Fonts import, no
runtime font dependency.

- **IBM Plex Sans** — weights 400/500/600 (nothing is set heavier) — is `--font-ui`, the UI font
  for everything: forms, tables, buttons, headings, navigation, prices,
  percentages, ordinary numeric columns.
- **IBM Plex Mono** — weight 400 — is `--font-mono`, reserved for genuinely
  fixed-width identifiers: SKU, product codes, HS/tariff codes, external
  reference IDs. **Not** for prices or ordinary numeric columns — those use
  `.text-tabular` (`font-variant-numeric: tabular-nums`) instead, so digits
  align without forcing the whole cell into a monospace face.
- Only the **`latin` and `latin-ext` subset files** are imported (e.g.
  `ibm-plex-sans/latin-400.css` + `.../latin-ext-400.css`), not the combined
  `/400.css`, which also ships cyrillic/greek/vietnamese `@font-face` blocks
  this application never serves. `latin-ext` is required, not optional:
  Turkish letters (ı ğ ş ö ç İ) fall outside the plain `latin` subset —
  verified by rendering `docs/PRODUCT_REQUIREMENTS.md`-style Turkish copy
  through the app and confirming no fallback-font glyphs appear.

## Colour

Two files, imported in this order by `src/index.css`, the later one winning:

- [`src/styles/tokens.css`](../src/styles/tokens.css): the raw `--palette-*`
  scale and the meaning-bearing colours, for both themes.
- [`src/ui/tokens.css`](../src/ui/tokens.css): the interface's own roles and
  its scales for type, space, shape and shadow, and their dark values.

[`components.css`](../src/ui/components.css) holds the shared pieces,
[`route.css`](../src/ui/route.css) everything that belongs to the idea above.

- The page is a white sheet on barely warm paper; the navigation lies on the
  same paper. Hairlines separate, boxes inside boxes do not. Only what floats
  over the page casts a shadow.
- **Navy is the one interaction colour.** The brand's bright blue
  (`#3557F3`) belongs to the logo artwork and is never a control's colour
  (`visualPolishRound4.test.ts`).
- Goods on their way in use one navy ramp, `--way-1` to `--way-4`, from "not
  sent yet" to "at the door".
- A status is a dot and a word, never a colour alone.
- Status colours have four roles each (`--status-X`, `-icon`, `-surface`,
  `-text`), the same names in both themes. `tokens.test.ts` computes the
  contrast of every `-text` on its `-surface` and fails under 4.5:1.
- `focusContrast.test.ts` does the same for the focus ring (3:1) and for all
  three text inks (4.5:1) against every ground a control can stand on, in
  both themes.

### Light/dark

Dark until someone chooses otherwise: the account menu offers light, dark or
the device's setting ([`theme.ts`](../src/ui/theme.ts)). The choice stays in
the browser. There is deliberately no `prefers-color-scheme` rule in the
stylesheets, so a device in light mode does not change the application on its
own. `startTheme()` runs before the first render, and `index.html` names the
default.

## The pieces

[`icons.ts`](../src/ui/icons.ts) maps product concepts to `lucide-react`
icons. An icon is always decorative (`aria-hidden`); a control without
visible text gets its name from `aria-label`.

- **Page frame**: `PageHeading` (way back, title, status, one action) and
  `DocumentList` / `ListToolbar` for lists.
- **Tables** are plain HTML tables. In a list the whole row opens the record:
  [`openRow`](../src/features/shared/openRow.ts) clicks the one real link in it.
  The link is never stretched over the row in CSS; in Safari it then covers the
  whole page. Below 640px each row becomes a card with
  every figure beside the name of its column;
  [`useStackedTables`](../src/ui/useStackedTables.ts) puts those names there
  once for all tables.
- **Fields**: `TextField`, `SelectField` and their family in
  [`Field.tsx`](../src/ui/Field.tsx); `CellInput` / `CellSelect` inside
  tables, where the column heading is the visible label.
- **`Toggle`** for two or three exclusive choices, **`Tooltip`** and
  **`Separator`** as before. A tooltip shows on hover and on focus, can be
  dismissed with Escape and hovered itself (WCAG 1.4.13), and never replaces a
  name.
- **`ConfirmButton`** asks before anything that ends a document, takes
  something back or moves stock.
- **Bars**: [`Split`](../src/features/inventory/Split.tsx) for a quantity and
  its parts, `LandedBars` in the comparison. The figures always stand beside
  the bar; the bar itself is hidden from assistive technology.

### Select

[`src/ui/Select.tsx`](../src/ui/Select.tsx) replaces a plain `<select>`'s
*open* popup — the one part of the design system a native select could never
actually join, since that surface is drawn by the OS/browser, not the page —
with a listbox built on **`@radix-ui/react-select`** (the only file that imports it). Radix supplies
behaviour only (keyboard nav, focus management, positioning/collision,
`aria-*` wiring); every visual rule is this project's own CSS
(`components.css`, "Select (Radix)"), built on the same semantic-token layer
the shell already uses. Selected items use the light `--state-selected-bg`
surface with `--action-primary` text and a `Check` indicator — never gold.

`SelectField` (`Field.tsx`) now renders `Select` internally, so every caller
that already used it (the invite-role select, the customer-status select)
migrated for free. The per-row member-role select in
[`OrganizationScreen.tsx`](../src/features/organization/OrganizationScreen.tsx)
and the sort select in
[`MasterDataPage.tsx`](../src/features/shared/MasterDataPage.tsx) were
migrated directly. **One documented exception**: `UnitSelectField`
(`Field.tsx`) stays a native `<select>` — it isn't really a plain select, it
turns into a free-text field mid-flight and can show an option that isn't in
its own list (a company's typed-in unit), and reproducing that in `Select.tsx`
would mean inventing new behaviour for one caller rather than migrating
existing behaviour.

Radix reserves `Select.Root`'s `value=""` to mean "show the placeholder", so
`Select.tsx` cannot pass an option's real `value: ''` straight through where
one exists (the customer-status field's "no status", a genuine persisted
selection, not a placeholder) — an internal sentinel stands in for `''` only
in the props Radix itself sees, activated only when an option list actually
contains one; `onChange` and the rendered value always use the caller's real
`''`. No domain value is converted for display; see the file's own header
comment.

jsdom implements neither the Pointer Capture methods nor `scrollIntoView`,
which Radix's item-selection handling calls — `src/test/setup.ts` adds
behaviourless stand-ins for both, environment gaps rather than anything this
codebase owns.

## The shell

- [`navigation.ts`](../src/features/shell/navigation.ts) is the one list of
  screens. The sidebar in both widths, the breadcrumb, the search and the
  help titles all read it.
- The sidebar collapses to icons on a desktop; labels stay in the DOM, only
  clipped, so names stay right. The preference is stored under
  `landedcompare.sidebarCollapsed`. The handle sits on the sidebar's edge.
- Below 900px the sidebar is a drawer. Closed, it is `inert`; open, the page
  behind it is. Focus goes in on opening and back on closing (F12.7-01).
- The top bar and the page share `--shell-gutter` and `--content-max`, so the
  breadcrumb and the title keep one left edge.
- The account menu holds identity, company, theme, language and sign-out.

## Accessibility

Try every change in Safari as well as Chrome: the owner uses Safari, and the
first version of the redesign was unusable there although every test passed.

Checked with axe-core on every screen, light and dark, at 1440 and 390 px
(no findings, 30 December 2026), and by keyboard. Motion is limited to short
fades and is off under `prefers-reduced-motion`. Not done: a test with real
screen-reader users.

## Tests

| File | Holds |
| --- | --- |
| `src/features/shell/guide.test.tsx` | Search, help for every route, form addresses, names of commands |
| `src/features/journey.test.tsx` | The marked stop and the next action of every document state; bars; phone tables |
| `src/features/dashboard/homeTasks.test.ts` | What counts as waiting, and in which order |
| `src/ui/theme.test.ts`, `focusContrast.test.ts`, `src/styles/tokens.test.ts` | Theme choice; contrast in both themes |
| `src/ui/visualPolishRound2–4.test.ts` | Stylesheet facts that no DOM test can see |
| `src/features/shell/AppShell.test.tsx` | Sidebar, drawer, breadcrumb, account menu |

## How it came about

**Phase 12.6** installed the brand assets, IBM Plex, the token layer, the icon
map and the first primitives.

### What Phase 12.6 changed globally, and what it deliberately did not touch

This phase is **not** "purely additive" — it changes four things everywhere
in the running application, on every existing screen:

- **Typography** — every screen now renders in IBM Plex Sans instead of
  Inter (`--font-sans: var(--font-ui)`), and technical-identifier mono text
  in IBM Plex Mono. This is a real, visible, global font-rendering change.
- **Branding** — the browser favicon and the sidebar/boot-screen brand mark
  changed (`AppIconTile` replacing the plain-text "LC" monogram).
- **Focus styling**: one focus-ring colour on every interactive element,
  through `--focus-ring`.

What did **not** change on any existing screen: **layout structure and
workflows** — sidebar layout, table layouts, forms, cards, filters, and page
headers keep their existing DOM structure, spacing, and interaction
behaviour; nothing was rearranged, added, or removed. **Shell structure
itself was not modernized** — the sidebar/topbar/breadcrumb/navigation
architecture is unchanged, and general button/link accent colour was not
swapped to the brand blue (only the focus ring was) — a whole-application
recolour belongs with Phase 12.7's shell modernization, not this token
foundation.

**Phase 12.7** rebuilt the shell (one navigation model, collapsible sidebar,
drawer on small screens, account menu) in four review rounds and one audit.
Its lasting decisions are in the sections above. Two were replaced by the
redesign: the dark sidebar is gone, and with it the separate focus ring for
dark ground that F12.7-02 had required.

**December 2026, the redesign** gave every screen the idea described at the
top, a real dark theme, the search, the help panel and the task list.

## Deferred

- A table engine (TanStack Table) until a list needs virtualisation.
- Type-ahead for units and products beyond the browser's own suggestions.
