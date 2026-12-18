# Design standards

How Flowbase's screens look and behave. Read this before you write or change any frontend code (`src/`: screens, components, stylesheets) and before you design a mockup or prototype. It describes the app as it is meant to be; where a screen disagrees, the screen is the bug unless a feature doc says otherwise.

The values themselves live in the files each row names: read them there rather than copying numbers from this page. Primary sources: `src/styles/tokens.css` (every colour, radius, shadow, spacing step and layer, light and dark), `src/styles/globals.css` (base element and component looks), `src/components/ui/` and `src/components/shared/` (the shared components), the building-blocks table in [agents workflow §4.3](agents-workflow.md#43-implement), [page layouts](page-layouts.md) and [live text editing](live-text-editing.md) (page structure and wording), and `docs/features/<area>.md` for a screen's own rules.

When something you need is not covered here, follow the closest existing screen and the shared components; don't present your choice as a rule. When a change settles a new standard, or changes one, rewrite the row here in the same PR.

## Visual Foundations

| Category | Standard |
|---|---|
| Visual identity | Calm, practical operations tool for catering and event staff: light green-tinted page, white cards with a hairline border and a soft shadow, one brand green for primary actions and selection, a dark green sidebar. No gradients, glass or decorative illustration in the app; colour carries meaning (status, record kind, editing). The live editor's indigo is reserved for editing chrome. |
| Color | Semantic tokens only: `--primary`/`--primary-hover` (brand green), `--background`, `--surface`, `--soft`, `--text`, `--muted`, `--border`, `--border-dark`, `--success`/`--warning`/`--error`/`--info` with their `--tone-*` soft fills, `--on-fill` for text on a fill. Feature colours have their own tokens (`--status-*`, `--progress-*`, `--task-*`, `--record-bubble-*`, `--lead-source-*`, `--drink-*`, `--doc-*`, `--time-*`). Editing chrome uses `--editor`, `--editor-soft`. A colour literal or raw `z-index` in app CSS is a lint error. |
| Typography | Inter (Arial fallback), 14px body, line-height 1.5, tabular numbers (`globals.css` `body`, `h1`–`h3`). Page title h1 24px semibold with tight tracking; card titles h2/h3 15–16px semibold; controls, inputs and table text 12px; labels and meta 11px; uppercase eyebrows 10px. Weight 600 for emphasis, 500 for buttons. |
| Spacing | `--space-1`…`--space-6` (4, 8, 12, 16, 24, 32 px); `--gap-control` between an icon or check and its label, `--gap-items` between items in a row. Cards pad about 18–20px. |
| Borders and shapes | `--hairline` borders (1px `--border`); `--border-dark` for outlined buttons. Radii: `--radius` for cards, 8px buttons, 7px inputs, 12px menus, `999px` pills, bubbles and select triggers. |
| Shadows and elevation | `--shadow-card` on cards, `--shadow-button` on filled buttons, a menu shadow on popovers. Layers only from the `--z-*` scale (page → sticky → dock → popover → dialog → action bar → menu → toast). |
| Icons | `lucide-react`, outline style, sized to the text (about 14–18px), `currentColor`. An action shows the Plus icon before its words, never a typed "+". Sidebar icons come from `src/app/nav-icons.ts`. |
| Imagery | Little imagery: the company logo (`public/brand/`) on the first-load screen and printed documents, Canva preview tiles, uploaded photos in the content library and documents. Mockups use invented placeholders, never real client photos or the real logo where the output goes to Linear or GitHub. |
| Theming | Light and Dark (the person's Appearance, `data-theme="dark"` on `<html>`); every colour token has its dark value in `tokens.css`, contrast at least 4.5:1 (`tests/core/dark-contrast.test.ts`). Paper (prints, PDFs, client previews, the template builder's pages) is always light (`.theme-light`). Design in Light; check Dark when the change adds colours. |

## UI Components

| Category | Standard |
|---|---|
| Component architecture | Reuse before inventing: `Button`, `Dropdown`, `SegmentedControl`, `RoundCheck`, `StatusPill`, people picker (`src/components/ui/`); `Dialog`, `FormDrawer` and the add-form pieces, `RecordBubble`, `MoreMenu`, `EmptyState`, toasts, the table pieces (`src/components/shared/`); `DataTable` and the layout tables and cards (`src/components/`). Buttons, pills, badges, status bubbles and cards have one look set by the shared styles (`tests/core/one-look.test.ts`). A new pattern extends a shared block rather than adding a one-off. |
| Buttons | Variants: primary (filled green, one main action per card or header), outline (secondary), ghost (tertiary, quiet), and red only for deleting (`destructive`, `destructive-outline` for a row's Delete, `destructive-ghost` for an icon). 38px tall, 12px medium text. Labels in sentence case (`tests/core/button-case.test.ts`). |
| Forms and inputs | One input look: hairline border, 7px corners, 38px tall, 12px text. New … forms are a `FormDrawer add` centred card: no line under the title, a Required box, hints behind ⓘ, errors under each field plus a banner only after the first press, a footer reading "Required fields filled", a chosen record as a bubble with ×. A `FormDrawer` save button is disabled while its save runs, so one press saves once. Edit and Settings forms keep their hints as text. Times use hour, minute and AM/PM boxes. |
| Cards and containers | White `--surface` card, `--radius`, hairline border, `--shadow-card`; a heading row with a light rule under it; foldable cards with an arrow and the page's Expand/Collapse control. A card keeps its size when empty. Cards sit in `PageGrid` blocks the Admin can move, hide and style. |
| Tables and lists | `DataTable` with a filter row (search, filters, Clear; Saved views, Columns, Export CSV on the right), tinted header row, 12px one-line cells cut with an ellipsis and the full value on hover, 10/25/50/100 rows per page (25 by default), row selection with a bulk bar, Delete key and Undo toast, a sideways scroll box that fades its edge. A record's name in a cell is a `RecordBubble`. At phone width lists show as cards. |
| Charts and visualization | Stat tiles (icon, number, comparison line) and simple `recharts` bar charts with a legend, filled from tokens (`--primary`, `--soft`; `--time-*` for time-tracking splits). The chart is `aria-hidden` and a `DataTable` under it carries the same numbers. |
| Overlays | `Dialog` / `confirmDialog` for every confirmation and modal (never `confirm()`); `FormDrawer` for create and edit forms; `Dropdown` menus and the record header's More menu; small ⓘ hint tips. A pop-up inside a dialog (a dropdown list, the Salespeople list, an ⓘ hint) is drawn in the dialog, above it and never clipped by its scrolling body, right under its control (above it without room); so dialogs and form cards are centred with `inset: 0` and auto margins, never a transform. Escape and the close × dismiss; focus returns to the opener. |
| Badges and indicators | `StatusPill` (solid bubble per status; status colours are settled, never restyled: each lead status has its own, and the event statuses are muted pastels with dark text, Pending `#fbe4a7`/`#463b29`, Preparation `#f3d9d5`/`#8c3a31`, Finished `#e2e8e3`/`#20543f`, Canceled the neutral pill, as tokens `--status-<status>-bg`/`-fg`); `RecordBubble` (pale green bubble with a thin green edge for a record that opens its page); skill chips, lead source bubbles, drink type tags, small counters in the sidebar. |
| Feedback components | One toast at the bottom (bold first words, the rest of the line, optional Open, ×, a draining bar); the create sequence (button turns to a check with "Added", the form closes, the new row drops in and glows, a toast with Open); `ErrorText` error lines; a thin loading bar plus still placeholders shaped like the table, card, record page or form that is coming, after a 200 ms delay and kept at least 300 ms (`TablePlaceholder`, `CardPlaceholder`, `RecordPlaceholder`, `FormPlaceholder` in `src/components/shared/loading.tsx`); only document and print views show a "Loading document…" spinner line, and buttons their in-button state. |

## Layout and Navigation

| Category | Standard |
|---|---|
| Page structure | Breadcrumb, then the page header (eyebrow where used, h1, status beside the title, buttons on the right), then tabs where the section has them, then `PageGrid` blocks of cards. Record headers show at most: the one main action, Edit (page-wide on record pages), Documents where it applies, and More for everything else, with the destructive item last (`src/components/shared/record-header.tsx`). |
| Grid and layout | `PageGrid` rows and columns of `Block`s (`docs/page-layouts.md`); content fills the area beside the sidebar, desktop frame 1280px wide for designs. |
| Navigation | Dark left sidebar with grouped sections, icons and counts (a slide-in menu on phone, where the top bar shows a back arrow and the page name); tabs under the page header for a section's pages; a breadcrumb trail and Back link; each role sees only the pages it may use. The action bar, a small dark pill centred at the bottom of every signed-in page, holds quick actions such as the pinned lead or event; it collapses to an Actions tab and stays above a page's own bottom bar ([Action bar](features/action-bar.md)). |
| Responsive behavior | Phone layout at 640px and under (`PHONE_QUERY`, `src/components/shared/use-phone.ts`); a few components step at other widths. On phone, lists become cards and drawers become bottom sheets with 44px buttons. Check designs at 1280×800 (with the live editor open when the screen is editable) and 390 wide for phone. Editors and forms must work on a phone. |
| Density | Compact business density: 12px controls and table text, 38px controls, cards padded 18–20px. The live editor's `SpacingField` offers Compact, Fit and Spacious per card. |
| Scrolling and overflow | The page scrolls, the sidebar stays fixed; sticky table headers and bars use the `--z-sticky*` layers; wide tables scroll sideways in their own box; no letter-by-letter wrapping, text wraps at words or truncates with a tooltip; controls never overlap, touch or spill out (`expectNoCrowding`). |
| Content hierarchy | The record's name and status first, then its key facts card, then detail cards; one primary action per area; secondary actions under More; progressive disclosure with folding cards and ⓘ hints. |

## Interaction and Motion

| Category | Standard |
|---|---|
| Interaction states | Hover darkens a fill (`--primary-hover`) or tints with `--soft`; focus-visible is a 3px `--focus-ring` outline offset 3px; disabled is 0.45 opacity with a not-allowed cursor; selected rows and options use the soft green; colour changes transition in about 0.16 s. |
| Animations and transitions | Short and functional: the create sequence (check, drop-in, glow, toast), the first-load entrance (logo screen crossfades, sidebar draws in, page fades in, once per tab), a crossfade between pages, the loading bar. All have a `prefers-reduced-motion` alternative that skips or stills the motion. No bouncing, parallax or decorative looping motion. |
| Microinteractions | Saves show their result at once (optimistic) instead of waiting for the server; deletes ask first and offer Undo; a button shows its result in place ("Added"). |
| Gestures | Drag to move cards, fields and columns in the live editor, always with a menu or keyboard alternative; no swipe-only actions. |
| Interaction patterns | Inline editing in tables and on record cards; bulk actions from row selection; the More menu as the contextual menu; Undo toast after deletes; every screen's layout and wording editable live by the Admin (so every text in a design is real copy that can be renamed, not baked into an image). |

## Application States and Content

| Category | Standard |
|---|---|
| Application states | One empty look (`EmptyState`: an icon in a soft green circle, one line, the main action as an outline button, centred, card keeps its size); loading bar and a placeholder in the shape of the content (no shimmer or pulse, `--placeholder-fill`, `aria-busy` with one announcement); `ErrorText` for errors; `NoAccess` for a record a role can't open (lock icon, "Ask an Admin", Back); actions a role may not use are hidden, not disabled; offline BEO reading has its own state. |
| Content and microcopy | Plain words staff use (event, lead, client, BEO, proposal), sentence case for buttons, labels and titles, short and direct; no code terms, IDs or UUIDs on screen. All screen text is live-editable copy (`docs/live-text-editing.md`). |
| Data presentation | US English, New York business time, 12-hour clock ("2:30 PM"), US dollars, phone numbers formatted (`shared/time.ts`, `shared/phone.ts`). Representative data is invented: made-up clients, venues, people and prices, never rows from the real data. |

## Accessibility and Usability

| Category | Standard |
|---|---|
| Accessibility | WCAG 2.2 AA: text and status colours at least 4.5:1 in Light and Dark, visible focus ring, every control reachable and named, ⓘ hints reachable with Tab and read as the field's description, status never shown by colour alone (a pill always has its label), toasts announced as status, reduced motion honoured. |
| Usability | 38px controls (44px buttons in phone sheets), one obvious main action, destructive actions red and confirmed, Undo where possible, forms that say what is missing only after the first press, no dead ends for a role. |

## Project-Specific Standards

| Category | Standard |
|---|---|
| Specialized patterns | Live editor (indigo chrome, inspector with `ColorField`, `SizePick`, `SpacingField`, `Choice`, `Stepper`; the element registry in `src/app/live-edit/element-kinds.ts`); structured proposal and BEO editors with their colour key (`--doc-*`); printable documents through `PrintLayout` on US Letter paper (`docs/features/printable-documents.md`); global search; the notifications bell. |
| Explicit exclusions | No colour literals or raw `z-index` in app CSS; no browser `confirm()`; no plain links for records (use `RecordBubble`); no typed "+" in labels; no second primary button in a card; no red except for deleting and errors; no restyled status colours; no description line under a New … form's title; no real business data, client names or photos in any design. |

## Tokens in code

App-wide visual defaults live as CSS custom properties in `src/styles/tokens.css`; shared components and new or touched CSS use them instead of raw values.

- **Cards** (`.panel` from `Section`, `.kpi-card`): `--surface` with `--hairline` (1 px `--border`), `--radius` (10 px) and `--shadow-card`. A card title has a thin `--title-rule` line under it.
- **Buttons** (`src/components/ui/button.tsx`): the default variant is a card's main action, filled `--primary` green with `--shadow-button`; `outline` is secondary; `destructive`/`destructive-outline`/`destructive-ghost` stay red #a91e34 for delete only. Button rows (`.page-actions`, `.form-actions`, `.panel-actions`, card heading actions) keep 8 px between buttons.
- **Tables** (every table): `--table-head-bg` header row with 11 px text, 12 px cells, a `--table-divider` line under each row, `--table-row-hover`; numeric columns are right-aligned (`meta.numeric`, a number edit, or a number as the first value).
- **Spacing**: `--space-1..6` = 4, 8, 12, 16, 24, 32 px; `--gap-control` (8 px, an icon or check and its label) and `--gap-items` (12 px, items in a row).
- **Colours**: every colour the app draws is a token in `tokens.css`, named for what it is for (`--surface`, `--on-fill` for text on a solid fill, `--tone-warning-bg`, `--calendar-shift-border`, …). `npm run lint` fails on a hex, `rgb()`/`hsl()` or named colour anywhere else in `src/**/*.css` (`flowbase-colors/no-raw-color`, `scripts/eslint-colors.mjs`) and on a colour literal in a component's inline `style` (`flowbase-colors/no-inline-color`). Allowed: `tokens.css`, the document renderers (`src/features/documents/render/`), the BEO PDF host (`src/features/beo/beo-download.tsx`), and `@media print` / `@page` rules. Printouts, PDFs and document pages use the `--paper*` tokens. Reuse a token only when its meaning matches; otherwise add a purpose-named one.
- **Dark mode**: `tokens.css` holds each colour token's Light value (`:root, .theme-light`) and its Dark value (`:root[data-theme="dark"]`, screen only, so printing stays light). A new colour token needs both. Paper tokens, the colour picker's spectrum and chrome that is already dark (sidebar, toasts) keep one value. Text and fills that share a colour in Light have separate tokens so both read in Dark: `--primary-text` and `--editor-text` for text, `--danger-fill` and `--warning-fill` for solid fills under white words. Anything that must look like paper in both modes (printouts, PDFs drawn from the page, client previews, the template builder's pages) carries the `theme-light` class, which brings back the Light values inside it. `tests/core/dark-contrast.test.ts` checks every Dark text and status colour at 4.5:1 on the page, cards and its own fill. Colours an Admin picks in the live editor get a Dark twin from `styleVars` (`shared/dark-colors.ts`: same hue, pale fills turn dark, words take whichever of light or dark reads); `globals.css` swaps the twins in while Dark is on. Third-party colours (FullCalendar's variables, Recharts' axes) are set for Dark beside their other styles.
- **Layers**: every `z-index` in `src/**/*.css` is a `--z-*` token (`tests/core/design-tokens.test.ts` fails on a raw number). Lowest to highest: in-page `--z-page*` (sticky cells, guides, tags, in-card menus), `--z-sticky*` (sidebar), `--z-lifted`, the live editor `--z-dock*`, `--z-popover`, `--z-dialog` / `--z-dialog-panel` (above the dock and floating panels), `--z-action-bar` (the action bar, over drawers and dialogs), `--z-menu` (portaled select lists and the wording editor, which open from inside dialogs) and `--z-toast`. Add a token there rather than a number.
- **Saved Admin styles win**: a block's saved fill, border, corners and shadow (live edit) sit on its wrapper and override these defaults; a saved shadow, None included, removes the default card shadow.
