# Page layouts

How the Admin arranges pages in live edit, and how saved layouts render. This
file describes the current behaviour only; each rule appears once, with the
FLOW ticket that introduced it for context. When a ticket changes a rule,
update the rule here in place (`docs/agents-workflow.md` §4.3).

The Admin's live edit changes page **layout** as well as wording:
blocks on the page grid, table columns and filters, field boxes, custom cards,
row items and the sidebar. There is one layout per page, shared by everyone,
saved by the same Edit Page → Save Changes session as wording. With no saved
layout a page renders exactly as its code does.

## Where things live

| Piece | Where |
| --- | --- |
| Field registry: every field a layout may show, per source, with its read rule | `shared/fields/` |
| `LayoutDoc` schema, limits, styles, contrast check, server validation (`layoutProblems`) | `shared/layout.ts`, `shared/contrast.ts` |
| Organizer presets and button sizes | `shared/card-presets.ts` |
| Page grid model, conversion of older versions, view sizing, invariants (`gridProblems`) | `shared/page-grid.ts` (track math `shared/grid-tracks.ts`, versions 1–4 `shared/page-grid-v4.ts`) |
| Grid editing operations, slot and name helpers, track editing (loaded only with the editors, so the app's first chunk stays under 500 kB) | `shared/page-grid-edit.ts`, `shared/grid-tracks-edit.ts` |
| An organizer's own grid | `shared/organizer-grid.ts`, `src/app/live-edit/organizer-grid-panel.tsx` |
| `fields=` projection and card queries | `worker/fields.ts`, `worker/card-sql.ts` |
| `GET/PUT/DELETE /api/layout/:pageKey` (`layout.edit`, Admin), audit-logged | `worker/routes/settings/layout.ts`, `worker/records/settings/layout.ts` |
| Page grid in view mode (`PageGrid`, `Block`, `useGridFrame`) | `src/app/live-edit/page-grid.tsx`, `grid-layout.tsx` |
| A phone's card carousels | `src/app/live-edit/carousel/` (`card-groups.ts` which cards share one, `card-carousel.tsx`, `card-track.ts` the moving strip, `open-cards.ts` which card is open); `src/app/open-card.ts` (`openCardOf`, `useLanding`); `stackedOnPhone` in `shared/layout.ts` |
| A page whose layout hides every card: its message and Show All Cards | `src/app/live-edit/all-cards-hidden.tsx`; `allCardsHidden` in `shared/page-grid.ts`, `showAllCards` and `lastCardProblem` in `shared/page-grid-edit.ts` |
| Page grid editor and its `PageTools` for the editor panel's tabs | `src/app/live-edit/page-grid-editor.tsx` |
| Canvas guides, dividers and row actions (page and card grids) | `src/app/live-edit/grid-canvas.tsx` |
| Card grid editor (boxes in cards and field cards) | `src/app/live-edit/card-grid-editor.tsx` |
| Editor shell: top bar, the one editor panel, zoom, undo history | `src/app/live-edit/editor-shell.tsx`, `editor-context.tsx`, `edit-history.ts` |
| The editor panel's Add and Deleted tabs (Reset Wording, saved edits that match no screen) | `src/app/live-edit/editor-panels.tsx` |
| Selecting from the outside in: organizer, then element | `src/app/live-edit/selection-step.ts` |
| The editor's Page Menu and canvas navigation | `src/app/live-edit/page-menu.tsx`, `edit-navigation.ts`, `src/app/last-record.ts` |
| Developer › Navigation and the icon library | `src/app/navigation-settings.tsx`, `src/app/nav-icons.ts`, `shared/nav-icon-names.ts` |
| Element registry: names, tabs, toolbar actions, style options | `src/app/live-edit/element-kinds.ts` |
| Shared inspector controls (`ColorField`, `SizePick`, `SpacingField`, `Stepper`, `Choice`) | `src/app/live-edit/inspector-controls.tsx`, `color-palette.tsx` |
| Style tab (`StylePanel`) and how a style renders (`styleClass`, `styleVars`) | `src/app/live-edit/layout-style.tsx`, `layout-style-view.ts` |
| Inspector tabs; Layout tab | `src/app/live-edit/inspector-tabs.tsx`; `layout-panel.tsx` |
| Card Content tab, custom cards | `src/app/live-edit/card-builder.tsx`, `src/components/custom-card.tsx` |
| Field boxes on record pages; a card's edit form in boxes | `src/app/live-edit/field-card.tsx`; `record-editing.tsx`, `src/components/layout-boxes.tsx` |
| Record pages (Option A layout, At a Glance, page-wide Edit, a card's own Edit) | `src/app/live-edit/record-page.tsx` (`RecordPageLayout`, `GlanceTiles`), `glance.tsx` (`AtAGlance`), `shared/glance.ts`; `src/components/shared/page-edit.tsx` (`usePageEdit`, `PageEditActions`); `src/components/shared/card-edit.tsx` (`CardEditActions`); `src/components/shared/record-edit.tsx` (`InfoItem`, `RecordEditActions`, `UnsavedLeaveGuard`) |
| Which blocks and tables are editable, and how | `shared/layout-editability.ts` |
| Parts of a built-in card (`CardParts`) | `src/app/live-edit/layout-row.tsx`, `card-parts.tsx` |
| Confirm dialogs (`confirmDialog`) | `src/components/shared/dialog.tsx` |
| Columns editor and layout-aware tables | `src/app/live-edit/column-picker.tsx`, `column-chrome.tsx`, `table-layout.tsx`, `DataTable` |
| Row items | `src/app/live-edit/layout-row.tsx` |
| Nothing acts while editing | `src/app/live-edit/edit-guard.ts` |

## Making a page arrangeable

Wrap the page's sections in a `PageGrid` and each section in a `Block` with a
stable id (lowercase, hyphenated). Ids are saved: renaming one needs an entry
in `shared/live-edit-renames.ts` (see `docs/live-text-editing.md`),
and `npm run live-edit:keys` must be run after adding a block. A block whose id
isn't a literal (built from a list) needs the full list in the PageGrid's
`blockIds` prop. Error and loading messages go outside the `PageGrid` or inside
a `Block`: with a saved layout only blocks render.

```tsx
<PageGrid pageKey="leads.detail" record={{ source: "leads", id: lead.id, row: lead }}>
  <Block id="contact" name="Contact" w={6} h={10}>
    <Section title={<T id="lead-detail.lead-detail.contact">Contact</T>}>…</Section>
  </Block>
</PageGrid>
```

- `pageKey` names the saved layout (`area.screen`). `record` makes "This Record"
  and related-list cards available.
- `h` sets the block's row height in the code default grid (one column, a row
  per block, 22.5 px per unit of `h`, so the default 8 is a 180 px row); `w`
  doesn't matter.
- Every routed page renders a `PageGrid`:
  `tests/settings/page-layout-coverage.test.ts` follows each router component
  through local imports and fails for a route without one. Printable, sign-in
  and offline BEO pages are exempt; redirects render no page.
- Never combine cards into one block; a block is one card.
- A built-in card becomes editable when its `pageKey/blockId` has an entry in
  `builtinCards` (`shared/layout.ts`, its code default as a card config). Only
  record lists qualify; notes, files, photos, floor plans, communications and
  planning keep Style, Hide and move.
- A table becomes layout-aware when its `DataTable` `copyKey` is listed in
  `layoutTables` and it sits inside a `PageGrid`; list its locked row controls
  and its code-only columns there. A routed `DataTable` is in either
  `layoutTables` or `fixedTables`.
- Field boxes: wrap the record's facts in a `FieldCard` and list its key under
  `recordPages`. `useShownFields` tells the record's Edit form which optional
  fields to show.
- Row items: give a `PageHeader` child or `Section` action
  a wording key or wrap it in `<LayoutItem id="<area>.<thing>" name="…">`
  (`tests/settings/layout-row-coverage.test.ts` fails otherwise). A record
  page's header buttons go through `RecordHeaderActions` (Page headers, below),
  whose `main` and `edit` are checked the same way.
- Filters: put a table's `FilterBar` inside the `<Block>` that holds the
  table, with `state` (what Clear resets and a saved view keeps) and
  `actionsOf` the table's `tableKey` when it has no layout `table` key
  (`tests/e2e/settings/filter-row.spec.ts` sweeps the pages). Wrap every
  filter in the bar, the search box too, in `<FilterItem id name keys>`: `id`
  is saved with the layout (kebab-case in a bar with a `table`), `name` shows
  in the editor's list, and `keys` are the values it sets in `state` (its id
  when left out), which go back to their defaults when the filter is off the
  bar. A control that isn't a filter (a view toggle) is a `<LayoutItem>`; a
  result count needs neither. A filter that switches the page between lists
  (Sales' Show, the Content Library's status pills) takes `view`: on a phone it
  stays on the page. A bar with nothing to Clear passes
  `clear={false}` with its `state`; `state.also` holds filters that Clear and
  saved views leave alone (the Calendar's layers). A page with a saved views
  menu of its own passes it as `savedViews`. The same coverage test
  fails on a filter the editor can't list.

## Rules

- Layouts never change permissions or data. Viewers get only fields their role
  may read: tables drop the column, field cards drop the box, `fields=` drops
  the value. Role visibility and "Show only when" are **not a security
  boundary**; the API answers by area permissions only.
- Admin-entered text is plain text. Colors are 6-digit hex only, and text
  against its background (and a button's words against its fill) must reach
  4.5:1, checked on the client and the server.
- Limits: 40 blocks and 12 custom cards per page (deleted items don't count),
  a grid of 1 to 12 columns and 1 to 40 rows, at most 100 rows in a card. The
  editor gives a row of a page's own grid **3 columns at most**
  (`MAX_PAGE_COLUMNS`): Add Column is off on a full row and says so, and a row
  added beside a wider one gets three. A row saved with more keeps its
  columns, and takes another only once it has fewer than three. A grid inside a
  card or an organizer has no such limit.
- **A page never stays blank because of its layout.** A built-in the layout
  lacks is put back (`withCodeBlocks`, under The page grid). A page whose cards
  the layout all hides, or deleted, says so ("Every card on this page is
  hidden.") with **Show All Cards**, which brings them back and saves at once;
  whoever can't edit layouts, or is under "Preview As", reads "Nothing to show
  here. Ask an Admin to check this page's layout." A hidden card counts only
  while the code has something to draw there, so a page still loading, a card
  limited to some roles, one whose "Show Only When…" isn't met and one switched
  off on this record change nothing. The editor keeps the last card on the
  page: its Hide and Delete are off with the reason (`lastCardProblem`), for a
  selection of every card too. A card is a built-in or an Admin's own
  organizer or text; a loose Divider isn't one. "Hide on phone" counts only
  while another card shows on phones.
- A stored layout no version can be read from (not a document, no blocks, no
  rows) counts as none: the page shows its code default, and the next Save
  replaces it (`readable` in `worker/records/settings/layout.ts`).
- A card never renders blank (`cardProblem`): with no source on this
  page it says "This card's source isn't available on this page."; with rows
  but no field the viewer can be shown, "None of this card's fields can be
  shown"; with no rows, "No data".
- A card costs one list query. The list endpoint runs it as the
  viewer with its own row scope and adds the card's filters, sort and
  `LIMIT take` in SQL when every filter and the sort are on plain columns
  (`cardColumns` in `worker/card-sql.ts`); otherwise it filters one page of at
  most 500 rows in memory. Related-record lists always filter in memory. The
  card is then applied again on fields the viewer may read, so a hidden field
  filters and sorts as empty.
- Editor chrome (toolbars, inspector, panels) is not wrapped in `<T>`.

## The saved document

A saved layout is `LayoutDoc` version 8. `PUT /api/layout` accepts versions 5
to 8 and stores 8; older documents convert on read (`asLatest`, on the
server in `getLayout` and in the client schema), so no SQL migration was ever
needed:

- version 1 (free placement): column edges at the blocks' left and
  right edges, row edges at their tops and bottoms, gaps as empty cells;
- version 2 (rows as shares of 100%) and 3 (rows as % of the screen):
  a share becomes that % of the screen height;
- version 4 (one set of columns, regions across rows): rows joined by a region
  become one row, its columns split into cells and stacks so every element
  keeps its place (`convertV4`); version 3 card boxes in px become card grids
  (`convertBoxes`);
- version 5 (heights as % of the screen): each height becomes
  `round(% × 900 / 100)` px (`convertV5`, a 900 px reference screen);
- version 6 (loose content, optional titles): each loose
  Heading, Text, Button, List or Note becomes a Card or Note organizer in
  place, with the same block id (so a note keeps its notes doc and pin); its
  box keeps the words, link, edit roles and look. Every organizer gets a title,
  hidden where it showed none (`organizeV6` in `shared/organizers.ts`);
- version 7 (no merges across rows, no page defaults):
  converts unchanged (`convertV7`).

Version 8 adds a row's `downs` (merged-down cells, below) and the page's own
`defaults` (Page Defaults).

Reserved keys in `ui_layout`: `app.palette` (Your colors) and
`app.navigation` (the sidebar); the page layout routes refuse them.
`gridProblems` and `layoutProblems` name the offending path in a 400
(`grid.rows.0.cols`, `blocks.3.style`, `fieldBoxes.<card>.boxes.<n>`).

## The page grid

- **Rows**: `grid.rows[i] = { height, cols, merges, stacks }`.
  Each row has its own height, a **minimum in px** (40 to 2000), and its own
  columns: shares of the content width in basis points, exactly 10000, each at
  least 1%. Changing one row never changes another. A new row is 180 px; the
  empty grid's one row is 900 px.
- **A fixed row** (`fixed: true` on a page's row): its height is exact, not a
  minimum, and what doesn't fit scrolls inside its cards. An Admin makes one by
  setting a row's height below what its content needs (dragging its lower
  edge, the arrow keys on it, or an exact px); a height at or over its
  content's, or Fit Content, lets the row grow again (`setLineHeight` and
  `resizeLine` with the content's measured height, `shared/page-grid-edit.ts`).
  Only a row with no stack can be fixed (`rowFixed`); a row that holds a stack,
  a stack's row and a card's own grid always grow. A row drawn at its
  content's height whatever height it is set to (all its cards folded, At a
  glance, the code's `fit` blocks) has nothing to scroll: a height set on it
  leaves its rule as it was (`rowContent`, `grid-canvas.tsx`). Layouts saved
  without the mark, and every code default, are unchanged.
- **Merges** join cells next to each other in one row (`{ x, w }`). A cell (or
  merged area) can be split into a **stack** (`{ x, w, rows }`), 2 to 40
  sub-rows each with its own height and columns, never split again.
- **Merge down**: a cell (or merged area) reaches down over the
  cells below it, saved on its top row as `downs: [{ x, w, h }]` (h rows,
  at least 2). Every covered row needs a cell with exactly the same edges,
  empty and not in a stack; otherwise Merge down is refused and says why.
  The element stays on the top row; it is drawn from the top row's top to the
  last row's bottom (measured, so rows still size to their own content), and
  the covered cells are left for it. Adding or removing a row inside the span
  grows or shrinks it; a column change that breaks the edges trims it to the
  rows that still line up (`fixDowns`, run after every edit). **Unmerge down**
  gives the rows back. A merged-down cell can't be split into a stack.
- **An element's place**: `y` (its row), `x`/`w` (its columns) and in a stack
  `at` (the stack's column) and `sub` (its sub-row). One element per
  cell, merged area or stack cell; empty cells stay. Hidden and deleted
  elements keep their last place only as a restore hint.
- **Operations** (`shared/page-grid-edit.ts`, each a new document or a refusal
  with its reason): move (onto a taken cell: swap), merge a block of cells
  across columns and rows and split it back, add or remove a row, column or stack row (removing a track that holds
  an element is refused), set a height or column share, drag a divider, split
  into a stack or unstack, add into an empty cell, a new row at the bottom or
  a new row between two rows, restore to the last place or a picked cell,
  merge down and unmerge down, and the whole page's Equal Columns and Fit
  content.
- **Drop rules** (`dropBlock`): dropped on an empty cell, an element
  takes it; on a taken cell, a new row with the same columns opens below that
  cell (below its merged-down span; in a stack, a new stack row) and the
  element that was there moves down into it, while the dropped one takes the
  cell; between two rows, a new row opens there. Content from the Add panel
  follows the same rules inside a new Card, so content dropped on an empty
  cell becomes a Card in that cell.
  Column math changes only the two columns beside a divider; an exact share
  rescales the others, rounded by largest remainder. A **locked** element
  (`locked: true`) can't be moved, swapped away, merged over, stacked or
  deleted until unlocked.
- **Code default** (edit mode with no saved layout): one column, a row per
  built-in block, heights from `h`. A built-in the saved layout never placed
  (added to the code after the save, or shown only on some records) joins it
  on every read (`withCodeBlocks` in `shared/page-grid.ts`), as tall as its
  `h`: at the foot of the right-most column of the main row of columns, the
  lowest row with two or more cells or merged areas (a new sub-row of that
  column's stack; an empty cell takes it; a cell holding one element becomes
  a stack with the new one under it). A block marked `ownRow` (Profile's
  Notification Preferences) takes a new full-width row at the bottom whatever
  columns the page has. With no such row of columns, when that column is
  merged across rows or its stack is full, or when the layout shows no card at
  all, it takes a new full-width row at the bottom; at the limit of 40 rows it
  takes the first row that holds nothing, and joins hidden only when every row
  holds a card. Several join in code order; nothing already placed moves or
  changes size. A removed or hidden built-in stays as it is. In the editor a
  joined card has a "New" chip in its name tag until the layout is next
  saved. One the code dropped isn't returned by `GET /api/layout` and its
  cell stays empty.
  On the Marketing pages, Staffing › Schedule, the BEO page, the proposal
  page and the Settings, Company Settings and Developer pages a built-in listed
  under removed blocks in `shared/live-edit-renames.ts`
  closes up instead (`closeUp` in `shared/page-grid.ts`): a row, column or stack
  row only it held goes, a stack left with one line joins its row, the columns
  left share 100% again, and the other cards keep their places.
  On a page listed in `pageDefaults` (`shared/page-layout-defaults.ts`: the lead
  and event pages and an event's Operations) a layout that still places such a built-in was saved before the page's
  cards were arranged anew, so it opens as the page's code default
  (`resetToDefault`): every built-in in its default place, then each card or text
  the Admin added in a full-width row of its own, in reading order and as tall as
  it was. Its field boxes and chosen At a Glance fields go with the old cards.
  The page takes its columns and each `Block`'s `h` from the same entry.
  A card that opens its page (`leadingBlocks` in the same file: Settings' General,
  the Photos of Inventory and of Bar Inventory)
  joins a layout saved without it in a row of its own at the top
  (`withLeadingBlock`), not at the foot.
- **A page with no blocks in code** (an empty state such as "Nothing here
  yet") shows that content in view mode while its saved layout shows no
  block, as it does with nothing saved.

### View mode

- `GridLayout` (`grid-layout.tsx`, shared with edit mode) draws each row as its
  own CSS grid: columns `minmax(0, <share>fr)` of the content width (at every
  width, except where a record page draws one column, below), each row
  `minmax(<px>, auto)`, so it grows to fit its tallest element and
  pushes the rows below down. A stack's sub-rows share the row's height.
  A fixed row (`data-fixed`) is exactly its height instead: every open card
  in it is as tall as the row, "Fill the Whole Space" off included, and a
  card that is its cell's whole content keeps its border and background and
  scrolls inside itself; any other content scrolls with its cell. With
  all its cards folded, or drawn at their content's height, it shrinks to
  them like any other row, and on a
  narrow record page whose cells go one under another it grows.
- **Fill**: every element stretches to its cell and the
  card inside fills it, so backgrounds, borders and corners cover the cell;
  content stays at the top. A wrapper with no look of its own (a plain `<div>`
  or `<form>`, a region around a card, the event page's section wrapper)
  passes the fill on; a table's card grows under its filter row with the pager
  at its foot (inside the card, or right under it as on Leads); an empty table's or card's empty look (`.empty-state`) centers in the
  space. A row too tall for its content
  is fixed with Fit Content, never by shrinking organizers. "Fill the Whole Space" off (`fill: false`) keeps the element its
  own height, at least its row's. On `settings.*` pages cards don't fill
  unless set to (`pageFillDefault`), and on a record page neither
  does a card in a column of the page's own grid (in a stack, or in a row of
  two or more cells or merged areas: `blockFillDefault` in
  `record-columns.ts`, `inColumn` in `shared/page-grid.ts`; a grid inside a
  card keeps the usual fill), so a short card keeps its own height beside a
  tall one. In the editor the space a row
  stretched a card by is labelled "Stretched to match row"
  (`stretch-note.tsx`): measured against what the card shows (a selected
  organizer's inner grid, else its body) and again whenever that changes, so
  the band only fills empty space under the content.
- **Absent elements** (a role that can't see it, another tab, a condition): a
  row, column or stack row holding only absent elements collapses;
  otherwise the cell stays empty so neighbours stay put. A row of the page
  that holds nothing at all takes no space either (`emptyRows` in
  `shared/page-grid.ts`); only edit mode draws it. "Hide on phone"
  (`hidePhone`) drops an element below 900 px and leaves its cell empty, unless
  no other card on the page shows there.
- **Organizers fold**: on a page grid a block's outermost
  card (a `Section`, a custom organizer) has the fold arrow; a block
  with no card that folds (a table under its filter row, a Note)
  folds as a whole (`OrganizerFold`, `notes-fold.tsx`): open, its arrow
  sits in the top right corner over the first row, which keeps room for it;
  folded, a title bar with its title and, where one is written for it, a
  one-line summary: a table's row count, or a note's first line
  (`textSummary`). The summary shows as soon as the content is there and
  follows its changes; while the content loads there is none (placeholder rows,
  and the plain words a note shows meanwhile, don't count). Any other card shows its title alone. A card that mounts later (after its
  data loads) takes the fold over. Remembered per person and organizer
  (`flowbase.card-fold.<user>.<page>.<card>`); the Admin's Starts says how it
  starts. A block whose saved **Can Collapse** is off has no arrow and always
  shows open; one with no saved setting follows its page (`cardCanFold` in
  `shared/layout.ts`). Off the page grid the screen decides. A block the code marks
  `<Block fold={false}>` (a page's only table) never folds: no arrow on it or
  on a card in it. Nor does At a Glance, whatever its saved fold says.
- **Single-row pages**: a page whose cards sit in a single row (one table,
  or one row of cards) offers no Collapse / Expand and its cards don't fold,
  since collapsing there would only hide the whole page. These are Staffing ›
  Schedule, Staff Directory and My Schedule, Sales › Time Tracking (with the
  report grids in its two sub-tabs), Leads, Proposals and a proposal's Compare
  Options, and Events › BEOs
  (`singleRowPages` in `shared/layout.ts`; a new single-row page adds its key
  there). An Admin turns either back on in live editing: the header's **Show
  collapse all** and a card's **Can Collapse**. A card someone had left
  collapsed on such a page shows open. A card of such a page pinned to a
  dashboard folds there like the dashboard's other cards. The staffing sheet's
  own Collapse All and Expand All, which fold its rows, are not part of this.
- **Content height**: a block the code marks `<Block fit>` (Marketing › Content's
  albums) ends right after its content: like At a Glance and a folded card, its
  line ignores the height set for its row, in view and while editing.
- **Empty cards**: a built-in block whose code has nothing to put in it now
  (Payment suggestions with none to suggest) draws its name and the shared
  empty look in the same place, and a Card or Note organizer with no content
  left draws the empty look under its title, so an empty card stays put
  open, folded and after a reload.
- **Collapse / Expand**: the fold-all control shows while a card on the page
  can fold, at the right end of the page's top row. The header's **Show
  collapse all** switch (Header inspector › Content, saved as
  `pageHeader.foldAll` with the page's layout, so it applies to everyone and
  is undone and redone like any layout edit) turns it off or on for a page.
  Never changed, the page's default applies (`pageFoldAllShown`): on, except
  on a single-row page and on a page whose `PageHeader` has `foldAll={false}`
  (the Marketing pages). Off, the page offers none (`NoFoldAll` in
  `card-fold.tsx`) and its cards keep their own arrows. While no card on the
  page can fold the control is hidden whatever the switch says, and the
  switch carries a note saying so.
- **Folded cards**: a block whose foldable cards are all
  folded is header height (`data-folded`). A row whose present blocks are all
  folded drops its minimum. A block moves up into space freed by folded cards
  when everything directly above it across its whole width is folded (or empty
  beside a folded card); any open card above keeps it in place, and authored
  empty space never moves anything (`liftOffsets` in `shared/fold-placement.ts`,
  applied as a negative top margin, `data-lifted`). The saved layout never
  changes; live edit shows the saved rows, except that a Note organizer is as
  tall in the editor as on the page, folded or not, and a row of only folded
  Notes shrinks there too (`GridCanvas` `folded`).
- **Nested grids**: a grid in another grid's cell (event section grids such as
  `events.closeout`, `events.beo`, `events.staff`) follows the same rules and
  keeps its own saved layout. A drag that starts in a nested grid moves only the
  nested item.
- **Record pages**: the record heading and tab bar stay above and
  the grid spans the content area's full width (`.detail-grid`). Their toolbar
  says the layout applies to every record of that type.
- **Option A record pages** (the event, client, venue, vendor, inventory
  item, recipe, SOP, order list, note, staff, task, lead and invoice pages): the page's code default is
  `PageGrid` `columns` with At a Glance in a full-width row above
  (`above: ["at-a-glance"]`, none on the note and staff pages), then a wide column and a
  rail (`weights: [2, 1]`; the event and recipe pages have two equal columns,
  `[1, 1]`, that end level, and more full-width rows `below` them).
  `RecordPageLayout` (`record-page.tsx`) wraps the
  grid: with no saved layout (`.record-default-layout`) the two columns draw
  as `minmax(0, 1fr) 320px`; in the editor the row's column guides sit on
  those drawn columns (`record-page.css`). A saved layout keeps its own grid.
  A narrow record page draws **one column**: every cell of a row goes under the
  one before it, in reading order, so the wide column's cards come first and
  the side column's follow, one card or several. The code's own columns do at
  680 px of content width and narrower, a saved arrangement at phone width
  (640 px); a merged-down cell then stands in its own place. At phone width a
  column of two or more cards is a carousel ([Cards on a phone](#cards-on-a-phone)).
  With or without one, the columns start level and each card in them is as
  tall as its own content, at least its line's height (its code height, or
  the height an Admin set), and is not stretched to the other column: a
  column's stack keeps its sub-rows at their own heights
  (`align-content: start`) and the space under the shorter column is page
  background. On a page whose columns end level (`level` in
  `shared/page-layout-defaults.ts`: the event page, its Operations page and the
  recipe and menu item pages) the
  last card of each column, one alone in its cell included, stretches to the
  bottom of the row. "Fill the Whole Space" on still stretches a card. In the code
  default a row of columns is as tall as its tallest lone card's code height
  (a column of one card), or the tallest stacked column's total when every
  column is stacked (`codeColumnsGrid`). The recipe, menu item and order list
  pages give their cards `contentHeight`, a code height no card is shorter than,
  so each card ends where its content does and the next one follows at the
  page's gap; a card that holds several cards (the order list's vendor cards)
  keeps that one gap too. Which card sits in which column is
  in each page's notes (`docs/features/`).
- **At a Glance** sits straight on the page: no visible title, card background,
  border, shadow or fold arrow (`isGlance`, `glanceStyle`: page defaults,
  presets and saved looks don't reach it), and its line is as tall as its
  tiles, so the space under it is the grid's gap. In the editor its name shows
  on its selection outline; it moves and hides like any block and has no Style
  tab and no Can Collapse or Starts setting. It is a row of tiles (section
  "At a Glance", one `.glance-tile` per fact with `data-glance="<field>"`, a
  label, a value and an optional line under it). On a page whose record has
  a field source (`recordPages`, or `glancePages` in `shared/glance.ts` for
  the lead, task, recipe and SOP pages) the tiles are `AtAGlance`: the Admin picks
  and orders up to six fields in its Content tab (saved as the layout's
  `glance`), and the code default is `glanceDefaults[source]`. A field the
  viewer can't read, or one the record doesn't have (the page passes `null`,
  as for a consumable's rental price), leaves its tile out and the rest share
  the row. The BEO, invoice and order list pages have no field source: their
  tiles are `GlanceTiles`, a fixed list in code. While a lead or event page is
  in Edit, `AtAGlance`'s `editing` gives some tiles boxes in place of their
  value and others a short line under it (`GlanceEditing`). On the lead, event, Operations, BEO and
  proposal pages each tile is as wide as what it says. On a phone (640px and narrower) the tiles are a
  label/value list, one fact per line, each label above its value under 360px
  (`glance.css`).

### Cards on a phone

At phone width (640px and narrower, `PHONE_QUERY`) a page with two or more cards
shows them one at a time in a **carousel**; wider screens keep the grid. Live
edit always shows the grid.

- **Which pages**: the Dashboard, the record pages, the Overview and report
  pages, Help, a person's own pages and an Admin's own pages. Pages of one list,
  forms, the Calendar, Schedule, Timeline and Messages, Compare Options, and the
  document pages and editors keep their cards one under another. They are named once, with the
  reason, in `stackedOnPhone` in `shared/layout.ts` (every `settings.*` and
  `imports.*` page too); a new page of that kind adds its key there. A grid
  inside a card has no carousel. A BEO's Details on a phone are a carousel of
  their own, a card for each section
  ([BEO](features/beo-print-and-offline-reading.md), Details on a phone).
- **Which cards share one** (`cardGroups`): a record page has a carousel for each
  column, in the columns' order, and one for full-width cards that follow each
  other. Rows with the same columns count as those columns going on; single cards
  side by side under a page's stacked columns (an event's marketing cards) count
  as full-width cards. A saved arrangement with three columns has three. Any
  other page has one carousel, its cards row by row, left to right (a person's
  own Dashboard: column after column). At a Glance, a loose heading, text, line
  or button and a report's toolbar are never in one: each keeps its place, and
  the cards after it start the next carousel. A card alone in its group is drawn
  plainly.
- **What isn't there isn't in it**: a card the viewer can't see, one hidden on
  phones, one switched off on this record and one with nothing to draw. A folded
  card stays, as its title bar. Collapse and Expand act on every card, also the
  ones out of view.
- **Moving**: swipe sideways, press the arrow buttons or a dot, tap the edge of
  the card before or after, or press Left or Right while the carousel has the
  focus. After the last card comes the first. More than eight cards show eight
  dots, smaller towards an end that has more. A table or chart in a card that
  scrolls sideways takes the swipe until its end. Moving never changes data and
  keeps what is typed in every card; a field that goes out of view gives up the
  focus, so the phone's keyboard closes and the action bar comes back.
- **Height**: the carousel is as tall as its open card, which is as tall as its
  content or, when an Admin set its height, at least that.
- **Screen readers and keyboard**: a group announced as "carousel", each card as
  "Card 2 of 6: Staffing". Cards out of view are `aria-hidden`, and `inert` once
  a keyboard is used, so Tab goes only through the open card. With reduced motion
  cards change without sliding.
- **Which card is open** is kept with the page's history entry (`open-cards.ts`),
  never in the address: Back, the page's own Back link, a reload and the record's
  other tabs bring it back, with the scroll position. A new visit opens the first
  card. Another card arriving or going never changes the open one; when the open
  one goes, the next opens.
- **Reaching a card out of view**: call `openCardOf(element)` before scrolling to
  or focusing an element; it opens the element's card and does nothing on a wider
  screen. Links to a part of a page do it for you: `#<id>` (an element's id or a
  block's) works on every page, `?tab=` through `useLanding` and a
  save that stops at a field (`usePageEdit`, which also unfolds the card) too. A
  part that loads after the page is still found for a few seconds, and stays
  open when a card before it loads later. A link lands once per visit: a page that follows one itself asks `hasLanded` and
  tells `setLanded`, so Back leaves the page where the person left it. What is
  brought into view stops below the top bar and the carousel's dots.
- **Turning the phone** past 640px draws the page anew, so while a field someone
  typed in still holds its text, or a card has unsaved changes or a dialog open,
  the page waits (`useSteadyPhone`).
- **On paper** every card prints, one under another.

### Who sees an element

- **Roles** (`visibleTo`): a block or box can be limited to roles,
  Admin included; a card also hides from a role that can't read its source
  area. Edit mode shows everything. A block the person editing wouldn't see on
  the page, or that no role sees, is dimmed with a "Hidden" badge listing the
  roles; one hidden only from other roles keeps its color and has a label
  above it naming them ("Hidden from Part Time Staff", or "Hidden from 3
  roles" past two), which opens its Visibility tab (`roleMark` in
  `viewer-role.ts`).
- **Show Only When…** (`shared/show-when.ts`): a block or box may carry
  `showWhen: [{ field, op, value }]` (AND, at most 10) on the page record's
  fields. Operators by kind: pipeline status (is, is not, is at or after, is
  before; Lost is off the order), choice (is, is not, is any of), yes/no,
  number and money (=, ≠, >, ≥, <, ≤; money in dollars), date (before, after,
  within the next N days, is set, is empty), text (contains, is empty, is set).
  A failing element is left out, re-checked when the record changes; a field
  the viewer can't read counts as empty. Edit mode shows a "Conditional" tag;
  Preview as evaluates it.
- **Hidden on this record**: `PageGrid`'s `hiddenHere` (the event's
  Cards menu) hides blocks on one record, closing up a row whose present blocks
  are all hidden; `onVisibleIds` reports which code blocks the viewer could
  see. Edit mode shows a "Hidden on This Event" badge.

### One piece to a cell

Every element fills or sits in its own cell; there is no depth and no free
placement. An older document may still have elements with a place of their own
inside a cell (`free`): reading it (`asLatest`, `snapPieces`) puts each in its
cell, and where a cell held several it becomes a stack with a row for each,
back to front, so none is lost or covers another. Saving stores the result.
Applies to page blocks and to boxes in cards.

## Cards, organizers and boxes

- **Organizers** (`shared/organizers.ts`) are custom-card blocks of
  four kinds: **Card** (`card.organizer: "card"`, holds Heading, Text, Button
  and List), **Note** (`organizer: "note"`, holds its notes doc), **Fields**
  (a boxes display: one record's fields, plus content) and **Table** (a table
  display; the old "Rows"). A Table organizer draws through `DataTable`
  (`organizer-table.tsx`): sortable headers where the field is
  sortable, rows per page, the Search Box and Export CSV (named after its
  title), its rows opening their records. Its Content tab's **Columns** is the
  built-in tables' Columns list, and its columns take the column settings
, saved in its own `card.display.columns` (a built-in card's in
  `data.display`); its filters, source and Row Limit are unchanged. Card and Note fetch no records (their `source` is
  an unused events list) and don't count toward the 12 custom cards. There is
  no "Display as": a Fields organizer stays Fields and a Table stays a Table.
  A Card or Note can't hold field boxes or a table (`layoutProblems`).
- **Content** is Heading, Text, Button, List and Divider (`pageTextVariants`).
  A Button opens a page of the app (`link: { page }`) or a web link
  (`link: { url }`, https only); a List has one item per line, bulleted or
  numbered; a Divider is a line across its cell. Content sits in a Card, Note
  or Fields organizer; only a Divider may be a page block. The
  server refuses other loose content ("Content must sit in an organizer").
- **Titles**: every organizer has a required title, its name in
  the editor, Structure and Deleted panels. New ones are titled by kind:
  "Card", "Note", "Fields", "Table", then "Card 2" and so on (a
  Note was "Notes")
  (`nextTitle`, case-insensitive, the page's built-in card names counted as
  taken); a numbered one says so and puts the cursor in its Title field. An
  empty title shows an error and Save Changes is off (`layoutTitleProblems`);
  the server refuses it too. Every organizer shows its title as a header bar
  by default. **Show Header** off (`style.titleHidden`, in its
  Content tab and at the top of its Style tab) hides it
  on the page and in the editor alike, so the organizer is as tall in both
; its frame and its Title field keep the name. A new Note's
  header is its one name: its notes doc shows no title of its own
  unless the layout saved a `noteTitle`, and the empty box's hint is "Double-click
  to write". A built-in card's Content tab starts the same way (
  `builtin-title.tsx`): **Title** edits the wording key of the heading the card
  draws (staged and saved with the page like any wording) and **Show Header**
  saves `style.titleHidden`, which hides that heading on the page and in the
  editor. A card with no heading shows no
  Title. A `<Block titleHidden>` (Settings' General) starts with its header off:
  the code default carries `style.titleHidden`, so its page needs `columns`,
  which draws the grid before anything is saved. A built-in card's block heading (`BlockHeading`, key
  `layout.block-heading.<page>.<block>`) shows only where the Admin renamed it.
- **Which Record** (`shared/record-picker.ts`): a Fields
  organizer over a main list of records (`source.type: "list"`, boxes; not
  Working Staff or the Settings sources, `recordPickerNouns` lists the rest;
  never a Card or Note organizer) shows one record, so its Content tab has no
  Which rows, Sort or Rows and no Preview. On its source's own record page (an
  Events Fields organizer on an Event Page) it shows that page's record and
  says so ("Shows this page's record."). Elsewhere its Content tab's **Which
  record** chooses:
  - **People Pick One** (the default, `card.record` absent): viewers see
    "Showing [record ⌄]" at the top of the organizer (`RecordPicker`,
    `src/components/record-picker.tsx`): a searchable list from the source's
    own list API as the viewer (`contains` on its `titleField`, 20 at a time),
    so it lists only records the viewer may see. The pick loads the record's
    detail with the organizer's fields. It is kept per person, page and
    organizer in `localStorage` (`flowbase.record-pick.<user>.<page>.<card>`).
    With no pick, or a pick that is gone or no longer theirs to see (404/403),
    the organizer shows "Pick an event" (`layout.record-picker.empty`).
    The old **Show a record picker** switch (`card.picker`) is retired: it is
    still read and ignored, so an organizer saved without it shows the picker
    too, never the list's first row; the next change drops it.
  - **Always the Same One** (`card.record`): the Admin picks the record in the
    Content tab; every viewer sees it, loaded as the viewer, and one who may
    not see it gets "The record this card shows is gone, or isn't yours to
    see." (`layout.custom-card.record-unavailable`).
  While editing, the organizer's boxes show real values (`useCardRows` in
  `custom-card.tsx`, shared by `CustomCard` and `OrganizerCanvas`): the chosen
  record or, when people pick, the editor's own pick else the source's first
  record by name (`recordExamplePath`), under a "Showing while you edit:
  <record>" line (`layout.custom-card.editing-example`). Other Fields
  organizers show their first row there. Each field in the Fields list has
  **Show Label** (`labelHidden`).
- **Built-in cards** that list records (`builtinCards`) edit in
  place: their Content tab saves `data` (filters, sort, rows, columns or boxes)
  on the builtin block, the card then renders through the custom-card path with
  `fields=`, and **Reset Card** drops `data`. Title and source are locked.
  Switching a custom card's source keeps the parts the new source has and names
  the ones it dropped. Every other built-in card is a **card of parts**
  (below). `shared/layout-editability.ts` lists, per `<pageKey>/<blockId>`,
  the tables and field cards a block holds (`blockParts`), the cards of parts
  with what each does (`partBlocks`, `partKinds`), and the blocks with nothing
  to change (`fixedBlocks`: none since the placeholder page went).
  `tests/settings/layout-editability.test.ts` fails for a page-grid block in
  none of these, a stale entry, any block in `fixedBlocks`, or a DataTable
  in neither `layoutTables` nor `fixedTables`.
- **Cards of parts**: what a built-in card does stays in
  code; each part of it is a row item of its parts row
  (`CardParts`): a `Section`'s body is `<heading key>.parts`, a block without
  a Section `<block id>.parts`. A lone wrapper (a card's `<form>`) is looked
  through so the form still submits; a child with parts of its own
  (`LayoutRow`, `FilterRow`, `Section` / `FoldableSections` with `ownsParts`,
  a nested `PageGrid`) stays where the code puts it. A part's id is its
  `LayoutItem id`, else its first wording key; names over 40 characters are
  cut at a word; a part repeated on every row of a list shares one item. A
  part is renamed (its wording), restyled, moved up or down, hidden, limited
  to roles, or deleted to the Deleted panel (as a "Part") and restored.
  Deleting one that acts (a button, link or submit) warns "This removes
  <name> from this card: what it does stops working here until you restore
  it."; a Note's body can be deleted too. Hiding or deleting never changes
  permissions. A heading's button has **Move Into Card**
  (`rows["<heading key>.actions"].items[id].inCard`) and **Move to Heading**.
  The Content tab says what the card does and lists its parts
  (`card-parts.tsx`). Every part is named in words, never by its
  wording key: its own name or label, else a component's `partName`
  (SearchInput is "Search Box"), else its kind ("Button", "Text Box",
  "Table"); the selection toolbar's label follows the same rule
  (`elementName`, `isCopyKey` in `element-kinds.ts`). Saved in `LayoutDoc.rows`; tests
  `tests/settings/card-parts.test.tsx`, `tests/e2e/settings/card-parts.spec.ts`.
- **Card grids**: a card's boxes (a field card's `fieldBoxes[key]`, a
  Boxes display) carry their own grid with the page grid's model, rows and
  operations, edited in the organizer's own Grid tab. A box's place is track coordinates; a restored box returns to its
  cell, else the first empty cell or a new row (`placeRestoredBox`). Phones keep
  the card's columns. Tables inside cards keep their Columns editor.
- **An organizer's own grid**: an organizer's inspector
  has a **Grid** tab, headed "Inside This Card", with Rows and Columns steppers (added or removed at the
  bottom or right; taking away one that holds a box is refused and names it),
  each column's exact % (Apply widths, totalling 100%) and the Gap, Compact /
  Fit / Spacious (6×4, 12×8, 20×14 px; `gap`, absent = Fit), then the same
  actions and layout map as the page's Grid tab, for its inner grid. While the
  organizer or a box in it is selected, the canvas draws its inner grid
  (`OrganizerCanvas`). Content clicked in the Add panel or the Content tab's
  "+ Add" goes into a selected organizer's first empty cell, else a new row at
  its bottom; a row new content lands in (new, or empty until then)
  starts at the least height (`FIT_BOX_ROW`, 40 px), so it fits its content. A
  new Heading, Text or Note has no words: its kind shows as a placeholder while
  editing, is never saved, and an empty one shows nothing on the page (a
  Button starts named "Button", a List with two items). An organizer added
  from the Add panel is selected and scrolled into view. Content dragged onto
  an organizer goes in at the insertion line (`insertBoxRow`). An organizer
  can't go inside another.
- **Field boxes on record pages**: client, venue, vendor, staff,
  inventory item and proposal pages have field cards (`client-facts`,
  `venue-facts`, `vendor-facts`, `staff-facts`, `item-facts`,
  `proposal-facts`). Hiding a box only hides it; stored data
  never changes. Every field box has Hide and Delete, `required` fields
  included: the card's edit form then doesn't show it and saving
  keeps its value, while New forms still ask for it. A box's label hides with
  "Show the Field's Label" (`labelHidden`). In live edit a field card works
  like a Fields organizer: its block's Content tab lists its fields
  (each with **Show Label**), and **+ Add a Field** and **+ Add Text** put the
  new box into the card's first empty cell at once, else a new row at its
  bottom (`field-card-content.tsx`; the card tells the page grid editor its
  default fields through `FieldCardRegistry`); **Reset Fields** is there too.
  The card's canvas has no Add menus. One press on a field box selects that
  box (`data-select-direct`, below); a press on the card's frame or header
  selects the card.
- **Page-wide Edit** (every record page but a person's profile: event, client, venue, vendor,
  SOP, inventory item, recipe, task, order list, invoice and influencer): one
  **Edit** in the header (layout item `<page key>.edit`, shown only to whoever
  may change the record) turns every
  stored field on every card into its input in place, under the same label;
  cards keep their place and size as far as the inputs allow, and no dialog
  opens. While editing, **Cancel** and **Save Changes** take Edit's place, the
  eyebrow reads "· Editing" after the page name ("Editing" alone where the
  page name starts hidden), More stays, and the title
  becomes an input when the name is a stored field. No card has its own Edit,
  Save or Cancel. Calculated values, related-record tables, history and files
  stay read-only; lists of stored rows (contacts, areas, handles) get their
  add and remove controls; actions that aren't field edits (Add Files, Archive,
  row links) work outside Edit as before. A field the viewer's role can't
  change stays a value. Every field box on the page, in the record's field
  card or in a "This Record" card, edits the same draft (`RecordEditing`
  around the page's grid with `recordFieldEditor`). **Save Changes** runs the
  page's checks in reading order: the first problem names its card and field
  ("Contacts › Contact 2 email: Enter a valid email address."), marks the input
  (`aria-invalid`) and scrolls to it, and nothing is sent. Otherwise it sends
  one update from the version Edit started on; a failed save stays in Edit
  with every typed value and says what failed, and a save refused because the
  record changed reloads it and says so. Cancel asks before dropping changes,
  and so does leaving the page (`UnsavedLeaveGuard`). Edit moves the keyboard's
  focus to the name box (else the first box of At a Glance), and Save Changes
  and Cancel move it back to Edit (`useEditFocus`). Required fields are
  marked (`InfoItem required`, `aria-required`). The shared part is
  `src/components/shared/page-edit.tsx`: `usePageEdit({ record, canEdit,
  draftOf, checks, save, load, onSaved, what })` holds the draft and returns
  `draft`, `editing`, `dirty`, `saving`, `error`, `problem`, `set`, `update`
  (a list of rows), `field` (spread on an input: `data-edit-field`,
  `aria-invalid`, `aria-required`), `start`, `cancel`, `submit` and `adopt`
  (what another control of the page, such as the lead's status menu, just saved
  becomes part of the version Edit started from); a check is
  `(draft) => { field, message } | null` (`contactsProblem` checks a contacts
  list); a save in several steps throws `PartlySaved` with the saved record
  when a later step fails. `PageEditActions` is the header's Edit, Cancel and
  Save changes with the leave guard (`save` is a page's own wording of the
  button: the lead, event and Operations pages say **Save Changes**);
  `EditingNote` is the line under the header naming the cards that save by
  themselves; `EditingMark` the eyebrow's "· Editing";
  `RecordTitleInput` the title as an input. A page wraps its contact rows in
  `.record-contact-rows`, so in a narrow card (a record page's 320px right
  column) each input takes its own line; a partner's handle rows do the same
  (platform and Remove on one line, the handle on the next). The event and
  Operations pages keep their own draft state (`useEventEdit`) for the same
  behaviour.
- **A card's own Edit** (a person's profile, `staff.detail`): each card the
  viewer may change has a pencil in its heading (its layout item is
  `staff.contact.edit`, `staff.work.edit` or `staff.proposal-bio.edit`), which
  turns that card alone into a form with **Cancel** and **Save** in its place;
  the other cards stay as they read, and the header has no Edit. Each card has
  a `usePageEdit` of its own, with a draft of only its fields, and
  `CardEditActions` (`src/components/shared/card-edit.tsx`) takes them all, so
  one card is in Edit at a time: another card's pencil closes the open one,
  asking first when it has unsaved changes. Save ends with the usual saved
  message, and leaving the page asks as page-wide Edit does. In Edit the card
  shows every field it saves, whatever boxes the Admin gave it; a "This
  record" card on the page stays read-only. A refused save marks the field the
  server names (`field` in the error answer: `parseBody` in `worker/hono.ts`
  gives the first problem's), in page-wide Edit too.
- **Fields only a list shows** (`listOnlyFields` in `shared/layout.ts`: a staff
  member's staff ID) aren't offered or shown on the record's own page, in its
  field card or a "This Record" card; lists, exports and imports keep them.

## Tables

- **One look**: every table in the app has the Data table look: a
  `--table-head-bg` (#f2f7f3) header row, 11 px header text, 12 px cells and a
  `--table-divider` line under each row (base `th`/`td` in `globals.css`);
  feature stylesheets set only spacing and behaviour. Print sheets and tables
  inside documents keep their own. The Sales Tracker (`sales.sales-tracker.table`)
  and Invoices (`invoices.table`) are `DataTable`s with sorting and the pager;
  `DataTable` takes `empty` (its empty message) and `stickyFirstColumn`
  (`.table-sticky-first`, also on the permission grids). Page defaults' table
  text and Compact rows apply to every table on the page.
- **Columns**: the shown columns to hide, drag or move,
  then **Not Shown**: checking one is the one way to add a column (no "+ Add
  column"); Reset Columns; locked columns are marked and a built-in table's
  required column stays. Each entry reads exactly as the table's header (the
  Admin's header, else the code column's header as worded now, else the
  field's label). A code column that shows a registry field (its
  `meta.field`, e.g. Events' Guests for `guestCount`, Owner for the
  salesperson) is the field's one entry, and it is readable when that field
  is. Entries that read alike ("Manager" and "Managers") get a hint, "Tasks
  field" or "This table's column", never a parenthesis (`columnPickerRows`).
  Widths are dragged at the header's handle (`role=separator`, arrow keys
  10 px) and saved as `columns[].width` (40 to 1200). Export CSV writes the
  visible columns.
- **Column settings** (`column-chrome.tsx`): in the editor a click on
  a column's header selects the column (kind `column`, inside its table: Esc
  steps back to the table; the table is still selected from its frame and
  toolbar). Its inspector has Header (empty: the default header), Width
  (Auto, S 100, M 160, L 240 or an exact px; `COLUMN_WIDTHS`), Align (Left or
  Right; numbers default right), Long Text (Wrap, or Cut to One Line with
  "…" and the full text in the cell's tooltip) and Move Left / Move Right /
  Hide (where the table's columns can be picked). Saved per column in
  `columns[]` (`header`, `width`, `align`, `longText`) with the table's
  settings, for every viewer; a renamed header shows as written and Export
  CSV uses it. A sourceless table's columns take these settings too, without
  moves or Hide. Number and date formats stay app-wide.
- **Selection bar** (`src/components/shared/selection-bar.tsx`): while rows are
  selected, a dark pill (the action bar's look) floats at the top centre of the
  page area, over the top bar. It is fixed, so it stays in view while the page
  scrolls, and it takes no room, so the table doesn't move. Left to right: the
  count in a badge and "Selected", the table's own actions, Delete (in
  `--on-dark-error`) where the table deletes rows, and **Clear Selection**
  (Esc in the bar does the same). Every `DataTable` with row selection has it
  (`useTableSelection`); Documents' photos and Marketing › Content render it
  for their check boxes. A table's actions come from `selection.actions(ids,
  clear, fail)` as `SelectionAction` (a button), `SelectionDropdown` (one choice
  from a list) or `SelectionMenu` (a panel of its own under the bar), each with
  an icon and a Start Case label; `fail(reason)` shows a reason under the bar.
  When the labels don't fit, the actions show as icons; the names stay for
  screen readers and show on hover, keyboard focus and a long press. It is a
  `toolbar` with arrow keys, and a live region says "2 selected" when the count
  changes. One selection at a time: selecting in another table clears the first.
  A table in a dialog has its bar at the top of the dialog instead (an order
  list's Add Items).
- **Phone cards** (`src/components/shared/phone-cards.tsx`): at phone width
  (`PHONE_QUERY`) a `DataTable` given `phoneCard={(row, shows) => …}` draws each
  row as a card in place of its columns, and the page doesn't scroll sideways. A
  table without one stays a table that scrolls inside its card. The table adds
  the rest itself: a check on each card when it selects rows, with the same
  selection bar; a **Sort By** control above the cards (the table's sortable
  columns, Default Order, and Ascending / Descending once one is chosen), which
  sets the table's own sort; paging, the Search Box, empty states and
  placeholders as for rows. A press on the card opens the record as the row
  does. Cells aren't edited on a card: what the table edits in place is edited on
  the record. The card is a `PhoneCard`: `picture`, `title` with `href`, `badge`
  (a status, or what needs a look), `facts` (two to four; an empty one leaves no
  dot), `links` (a phone number and an email, a finger tall) and `actions`.
  `shows("<column id>")` is false for a column hidden in the saved column set, and
  the card leaves that fact out; with nothing saved every fact shows, also one of
  a column that only starts hidden. A value the viewer may not see comes empty
  from the API and is left out too.
- **Delete column**: a table whose rows can be deleted names its
  record type in `layoutTables` (`deletable`); its Columns list offers
  **Delete** (`DELETE_COLUMN`), a trash button per row (`RowDeleteButton`) that
  asks, archives through the table's own delete and offers Undo. A viewer
  without delete permission gets no Delete column.
- **Rows Per Page**: every `DataTable` shows Rows Per Page
  (10, 25, 50, 100), kept per person and table in `localStorage`
  (`flowbase.page-size.<user>.<tableKey>`). The Admin's default is
  `tables[key].pageSize`; a person's own choice wins. API-paged lists fetch the
  next page as needed ("1–25 of 100+"); Export CSV still writes every matching
  row. A record page's own tables show every row (`allRows`).
- **Filters**: every filter bar lists its built-in filters
  (`<FilterItem id name keys>`) in its inspector: each can be hidden, shown,
  reordered and deleted, and **Add Filter…** puts a deleted one back where it
  was (a field of the same name isn't listed beside it). A filter off the bar stops filtering: its values go back to their
  defaults, whatever the address or a saved view says (`useFiltersOff`). A
  built-in the saved setup doesn't list shows where the code has it. A
  layout-aware table's bar can also add a filter on any `filterable` field the
  Admin can read, rename it and remove it. Saved in `tableFilters[tableKey]`,
  or in the bar's row (`rows["<block>.filters"]`) for a bar without a `table`.
  An added filter's control follows the field type
  (`filterControl`). Filters combine with AND; a field the viewer can't read
  doesn't filter for them (`rowMatches`). Paged lists send `tableWhere=<json>`
  (`tableWhereSql` for plain columns, the rest in memory per page).
- **Header row**: "Show the Header Row" off saves `headerHidden`.
- **One table in several cards** (`blockTableKey` in
  `shared/layout.ts`): where one page shows the same layout table in more than
  one block (`sharedTableBlocks`: the Tasks dashboard's five cards hold
  `tasks.dashboard.table`), each block's settings are saved under
  `<table key>.<block id>`, so renaming or hiding a column in one card leaves
  the others alone. Settings saved for the shared key earlier keep applying to
  every card (`tableConfigOf`) until one changes; that change first copies
  them to each card (`splitSharedTable`) and drops the shared key, so nothing
  visible moves. The server checks a block's key as its table's (`tableOfKey`).
- **Header bar** (`src/app/live-edit/table-title.tsx`): every
  built-in table shows its name on the first line inside its own card
  (`TableCardHead`: the name on the left, then its Search Box and its
  actions such as Export CSV on the right, one line that wraps only when
  narrow; with nothing in it, it takes no room): its saved `title`, else
  the name the code passes (`TableLayout title`), else the heading of the
  Section around it, else its `layoutTables` `title` (its page's list name:
  "Leads", "Events", "All Tasks"…). The bar is a group labelled by the name,
  not a page heading. In a Section (or other card with its own heading) the
  heading already names the table, so the line shows only its tools and never
  a second name (the Tasks dashboard's cards): the table's Content
  tab says to rename it with the card's Title, and its Style tab has no Show
  header. It also starts hidden when its name only repeats the
  page title, word for word ("Inventory" under Master Inventory;
  `repeatsTitle` and the title store in `src/app/live-edit/page-title.ts`).
  The bar holds the table's info tip (`DataTable tip`, how-to
  sentences such as "Click opens the page…" sit behind one "About this
  table" button) before its Search Box. The table's Content tab starts with
  **Title** (empty is the default name; another organizer's or table's name on
  the page is flagged) and **Show Header** (as an organizer's), also
  in its Style tab; `titleHidden` saves
  the choice (absent: the default). Hidden, the name still labels the table.
  The bar is separate from the column header row (`headerHidden`).
- **Search Box** (`useTableSearch` in
  `src/components/shared/index.tsx`, `table-search.ts`): a `DataTable` with
  more than 8 rows (`TABLE_SEARCH_MIN_ROWS`, counted before the search) shows
  a small Search Box on the right of its card's head line, which then has no
  name (`.layout-table-bar--search`) when the name is hidden or the table has none.
  Typing filters the rows in the browser after a 150 ms pause over the shown
  columns' text (a column's `meta.csv` text when it has one, else its value;
  a list's entries and an object's name or title, never ids), case and accent
  insensitive (`foldText`, `shared/text-search.ts`); the pager and row count
  follow, nothing matching says "No <records> match these filters." with
  Clear filters, and × or Esc restores every row. A paged table (`paging`) passes `search` (value and setter, from
  `usePagedSearch` in `src/app/paging.tsx`) and sends the text to its list
  route as `search`, so the whole list is searched (the events
  tables on Events › Overview and Sales › Past Events, All tasks, Inventory
  and Inventory › Order); there the box counts the whole list (more pages, or
  text typed) and keeps the table on screen with no match, so it can be
  cleared. A paged table that passes no `search` shows no box. `search={false}`
  on tables whose page has its own search (Clients, Venues, Vendors, recipes,
  proposals, invoices, the Sales Tracker, documents, the ingredient and bar
  lists, staff, SOPs, Recent Changes and Deleted Records, Kitchen); Leads draws its own table and keeps
  its one box. The text is never saved, in the URL or a saved view.
- **Filter row** (`src/components/filter-row.tsx`): a table's
  filters sit in one row inside its organizer (the `<Block>` that holds the
  table), never beside it, so they move, fold and style with it; folding the
  block hides the row (`.page-grid-block[data-folded] .filter-row`).
  `FilterBar` draws it: search and filters, **Clear** (greyed when nothing is
  set; resets `state`, a `useFilterSet` or `paramFilters` value, and the added
  filters), then on the right the page's `actions`, **Saved Views** and the
  `DataTable`'s Columns and Export CSV (`TableActions` portals them into the
  row named by `actionsOf`, default `table`). It wraps on narrow widths and
  carries `data-block` (its block's id). `twoRows` (Marketing › Events) puts
  the filters, the count and Clear (shown only while a filter is set) on the
  first row and the actions on a second row at the right: Saved Views, the
  table's Columns and Export CSV, then the page's `actions` last, its main
  button at the right end; on a phone that button takes the row's whole
  width. Filters that pick values are
  `MultiFilter`s: "Status" with none, "Status · 2" with two (`filterCount`);
  list APIs take repeated params (`?status=a&status=b`, `queryList` in
  `worker/hono.ts`). Saved views are kept per person and table in
  `localStorage` (`flowbase.saved-views.<user>.<table>`); Tasks, the Sales
  Tracker and the Events calendar keep theirs on the server and pass their menu
  as `savedViews`. Date windows, Mine/Everyone and free-text inputs
  stay single: a date is a `DateFilter` pill ("From" in the pill, never an
  uppercase form label) and a text filter a fixed-width `filter-search-pill`.
- **Filter row on a phone** (`src/components/phone-filters.tsx`): at phone
  width `FilterBar` draws the search box with one **Filters** button beside it
  that says how many filters are in use ("Filters 2"), so no page adds
  anything to get it. The button opens a bottom sheet (`DetailDrawer
  sheet="bottom" closeButton`) with the result count under its title, every
  filter one under the other (the Admin's added ones and their order too),
  Saved Views, the table's Columns and Export CSV, **Clear** and **Show
  Results**. The list follows each change while the sheet is open; ✕, Escape, a
  tap outside, a swipe down, Back and Show Results close it and keep the
  filters. The filters in use are chips under the search box, in one row that
  scrolls sideways: "Category: Produce", with an ✕ that removes that filter. A
  chip's words come from the filter's own control: `Dropdown`,
  `SegmentedControl`, `SearchInput` and `DateFilter` report what is chosen
  (`useFilterWords`, `src/components/filter-words.tsx`), and a new kind of
  control calls it too; a filter that reports nothing (a checkbox) shows its
  name. The search text and `state.also` filters aren't counted and have no
  chip; Clear empties the search text as on a wide screen. A table's own Search
  Box moves beside the button. The page's `actions`, a view
  toggle and a `view` filter stay on the page. A bar with no filter and no
  saved views shows a ⋯ **More** button when the table has Columns or Export
  CSV, else no button.
- **Tables fit their page** (`src/components/shared/table-scroll.tsx`):
  a plain-text cell stays on one line, cut with an ellipsis (full text on
  hover), and a stored date, instant or 24-hour time shows in the shared
  format (`formatStoredValue`, `shared/time.ts`); an empty editable choice
  shows "—". A table that still scrolls sideways fades at its right edge
  (`data-scroll-more`); the Actions column sizes to its buttons; "Rows per
  page" never wraps. An empty table says what belongs in it in one line (`DataTable
  empty={{ title, icon, action }}`, else "Nothing here yet."); while its
  filter row has a filter set (`useTableFiltering`), the Admin's added
  filters narrow it or its Search Box has text, it says "No <label> match
  these filters." with a magnifier and Clear Filters, which clears the filter
  row (`clearTableFilters`), the added filters and the search. A table with a `meta.grow` column (Marketing › Events' Event)
  fits its card: that column takes the spare width and cuts its text with
  "…", cells are a little tighter (`table-fit`), and only columns an Admin
  adds past the card's width scroll inside it.

## Page headers

The fixed page header sits above the grid, with an 84 px
minimum band, a page name, title, optional subheading, and page buttons. It cannot
be moved, deleted, or styled per page. Selecting it opens the Header inspector:
Content edits wording, enables the subheading (off by default) and holds **Show
collapse all** (the page's Collapse / Expand, above), Layout orders
buttons and chooses Left/Right and Primary/Outline/Ghost, and Visibility hides the
whole header. Left buttons follow the title by 24 px; buttons have 8 px gaps and
wrap below the title on narrow screens. A hidden header occupies no space in view
mode; in the editor its placeholder reports the hidden action count. Settings
are saved in `pageHeader` on the page layout, while existing wording keys keep
their saved overrides. Record names remain record data; record pages identify
their type in the page-name line. A page name that only repeats the title, or
that a label beside the title already says (`labelled`: a recipe's type), starts
hidden; the Content tab's **Show Page Name** (`pageNameShown`) shows
or hides it. Section tabs always sit above the title, Settings' too.

On a phone (640 px and narrower) the top bar shows the header's title, with the
Admin's wording, on two lines at most, and stays in view while the page scrolls
(`src/components/layout/phone-page-name.tsx`, `phone-chrome.css`). While the page
loads, or its title is being typed, the bar shows the page's place in the
navigation. The header then draws its buttons first and keeps the title and its
page name for screen readers only (`usePageTitle` in
`src/app/live-edit/page-title.ts`, `page-title.css`), so the page still has its
one h1. The title is drawn when it holds more than the name (a status or badge
beside it, a picture before it, the "Editing" mark, a page name an Admin turned
on), and when the name is too long for the top bar. A line under the title (a
subheading, an event's facts) always shows. The BEO and proposal editors' phone
header follows the same rule. While an Admin edits, the editor's top bar takes
the top bar's place and the header is drawn in full.

**Record page header rule** (`src/components/shared/record-header.tsx`). Every
record page's header shows, beside the title and its status (`titleAside`, not
counted as a button), at most these buttons, left to right: the page's one main
action (a filled button, such as Mark Paid or Pick Up), **Edit** (Cancel and
Save while editing), **Email** (on the lead page), the record's other page
(`page`: the event page's **Operations**, and **Open Event** there), **Documents**
(the event's Documents menu, on proposals, BEOs and invoices only) and **More**. The BEO and proposal pages have
no Edit in the header: what they edit is the document, so **Edit** is in the
Document card's title bar, before Open PDF and Print (`DocumentCard` in
`src/features/sales/document-page.tsx`). A page passes them to
`<RecordHeaderActions main edit email page documents more moreExtra />` inside its
`PageHeader`. `more` is a list of items (`{ id, label, text, kind, onSelect,
disabled, hint }`; `cond && { … }` leaves one out), and More lists them in a
stable order whatever order they come in: `navigate` first, then `cards`, then `tool` (the
default), then the destructive one last (`destructive`: Archive,
Delete, Deactivate, in red; `restore` takes Archive's place once a record is
archived). A page with nothing for More shows no More button. A greyed-out
item shows `hint` as its tooltip; `moreExtra` is what an item opens beside
More (the event's Cards list, an email draft). A page lists only the items the
viewer may use, with the checks the buttons had. PageHeader opens the rule into
one layout item per button (Email is `record-header.email`, Documents
`events.docs.menu`, More
`record-header.more`; `main` and `edit` carry their own `<T id>` or
`LayoutItem`), so the Admin can still move and style each one. The layout
editor's own controls (Edit Page in the top bar, Collapse or Expand All) are
not record actions and stay where they are. On a phone the buttons wrap under
the title, or start the page where only the top bar shows it.

## Row items

Card headings, card action rows and filter bars retain their element settings.
Their elements can be reordered, styled, hidden and deleted independently.

## Deletion

- Delete is separate from Hide. Blocks, field boxes, free text, card headings,
  tables and row items can be deleted with a named
  confirmation; the page title stays.
- Any static wording on a page (a `<T id>`) can be deleted from the word editor
  (**Delete Text**) unless it is a control's, a status pill, a table header or
  a heading with its own Delete: `texts[<key>] = { deleted }`. A card's hidden
  title (`style.titleHidden`) lists as a deleted heading.
- The **Deleted** panel lists each with its kind, who deleted it and when;
  **Restore** keeps position, size, style and roles; **Delete Forever** removes
  custom items and keeps a tombstone (`removed`) for built-ins, which only
  "Reset This Page to the Original…" brings back. Show All Cards (Rules) shows
  hidden cards and leaves deleted ones deleted, but when the page has no other
  card it brings those back too, tombstones included.
- Deleted field boxes suppress their fields in a card's edit form. Stored record
  values, SOP Content and table data never change. Layout audit snapshots
  record delete, restore and permanent delete.

## Looks: the Style tab

Every option is optional in `styleSchema` (`shared/layout.ts`); absent means
the element's default look. `styleClass` and `styleVars`
(`layout-style-view.ts`) turn a style into classes and CSS custom properties on
the element's wrapper; the look reaches the card inside (`globals.css`).

- **Organizer presets** (`shared/card-presets.ts`): four chips at the
  top of the Style tab of an organizer (Card, Note, Fields, Table) and built-in cards:
  **Soft** (white, hairline border, soft shadow, 10 px corners; the default,
  and how every card looks with no style), **Outline** (a 1.5 px border in the
  accent color, no shadow), **Stripe** (hairline border and a 4 px left edge
  in the accent color) and **Oreo** (a title band filled with the accent color,
  white title text). Saved as `preset`; the **Accent Color** (`accent`, brand
  green by default) colors whichever preset is chosen. A new organizer starts
  as Soft. Changing any option below the presets shows "Custom" and keeps the
  change; picking a preset again resets everything except the accent and
  spacing (`presetStyle`). Without a preset, `accent` is an accent stripe.
  Older saved looks render as they always did: Standard shows as Soft, the
  others (Elevated, Minimal, Plain, Highlight, Warning) as Custom (`presetOf`).
- **In Dark mode** every colour picked here keeps its hue with nothing to set:
  `styleVars` writes a Dark twin of each (`--layout-accent-dark` and so on,
  from `shared/dark-colors.ts`) and `globals.css` uses the twins while Dark is
  on. A pale background, table header or button fill becomes a dark fill of
  the same hue, a strong colour stays, coloured text gets lighter until it
  reads, and words on a fill (Oreo's title band, a table header, a filled
  button) take whichever of light or dark text reads. Light is unchanged.
- **Presets per organizer kind**: the four presets keep their names
  everywhere, but each organizer kind draws them on its own parts
  (`presetLook` in `shared/card-presets.ts`). The frame is the same on every
  kind; inside, a **Card** keeps its title and content as they are; a
  **Fields** organizer draws its boxes plain (Soft), in the accent (Outline),
  with an accent edge (Stripe) or as underlined lines under the band (Oreo); a
  **Table** shows today's table (Soft), framed in the accent (Outline), with
  zebra rows (Stripe) or with its header row as the accent band and white
  headings (Oreo); a **Note** shows the notes doc as it is, with an accent edge
  on Stripe and open under Oreo's band. `blockOrganizerKind`
  (`element-kinds.ts`) reads the kind: a custom card's kind
  (`cardOrganizerKind`: `card.organizer`, else table → Table, boxes →
  Fields), and for a built-in its card config or the tables and field cards it
  holds (`blockParts`), else Card; a Divider is none. The block's wrapper
  carries `layout-organizer-{kind}` beside `layout-preset-{preset}`, and the
  Style tab shows only that kind's four previews (`PresetPreview`). A saved
  preset is not changed, so a card saved as Stripe renders as Stripe.
- **Parts in an accordion**, one open at a time, each header previewing its
  values: **Card** (Box, Look or Around the button for other kinds):
  background, No border, border color and width (1 / 2 / 3 px), corners
  (0 / 8 / 16 px, `radiusPx`), shadow None / Soft / Lifted (`shadow` none /
  small / large; a saved None also removes the card's default shadow), and
  spacing where the element has no Layout tab. **Title** (cards): size S / M / L
  (`titleSize`) and color (`titleColor`). **Text**: text color, with a sample
  and the 4.5:1 guard. **Buttons** (organizers; a button's own is **Button**):
  see below. **Table** (a Table organizer): header color
  (`tableHeader`, its words get a readable color) and striped rows
  (`tableStripes`). **Default Look** clears the style.
- **Buttons**: shape Rounded / Pill / Square
  (`buttonShape`), size S / M / L at 28 / 34 / 40 px (`buttonSize`), style
  Filled / Outlined / Text (`buttonVariant`), color (`buttonFill`) and an
  optional text color (`buttonText`). A filled button's words get white, or the
  app's dark text where white doesn't reach 4.5:1 (`readableText`); an outlined
  or text button's words are its color, checked against the card's white. Hover
  on a fill is about 10% darker. On an organizer these are the defaults for every
  button inside it; a button's own values win (custom properties, nearest
  wins). They reach real buttons (`.btn`) and a styled row item's `<button>`,
  never edit chrome or a card's fold arrow. A button's words are edited on the
  canvas or in its Content tab. Delete buttons start red and take the
  Admin's colors like any other.
- **Colors** come only from `ColorField`: a swatch that
  opens the picker with a spectrum and hue, the app's own colors (`flowbaseColors`,
  values unchanged) in named groups (`flowbaseColorGroups`: Brand,
  Neutrals and Text, Accents with Red #a91e34, Status Backgrounds, Pastels), each
  swatch named on hover and focus and by screen readers, the groups one Tab stop
  moved through with the arrow keys (Up/Down change group, Home/End), **Your Colors** (the Admin's saved colors, shared by all Admins, up
  to 24, "+ Add Color (Hex)", ✕ to remove; staged and saved with Save Changes
  via `PUT /api/layout-palette`), a hex box and Default. A hex box appears only
  inside the picker. Escape closes it and returns focus to the swatch.
- **Text Sizes** (`shared/text-style.ts`): every text kind has S / M /
  L (heading 16/20/26, subheading 14/16/19, body 13/15/17, label 12/13/14 px) on
  its mini toolbar and Content tab, saved as `style.font`; **Default Text**
  clears it. The exact px, bold, italic, underline, strikethrough, highlight,
  align, line height and letter case moved to Page Defaults › Advanced, per
  kind of text; text saved with them before still renders them
  from its own `style.font`, and Default Text clears them.
  A heading's older `titleSize` reads as its size until changed. Button words
  are labels; the page subtitle is a subheading.
- **Spacing**: in the Layout tab of cards, Notes and boxes
  (in Style for headings, buttons and filter bars): **Compact / Fit / Spacious**
  (margin / padding 4/8 and 16/24 px, saved as `margin` and `paddingPx`; Fit is
  no spacing of its own, nothing saved, so the card lines up with the page's
  built-in cards; a card saved at the old Fit, 8/14, shows as Custom
  and keeps its look) and
  **Custom**, with − / + steppers for padding, margin and border width, border
  style and "Link Sides". Values clamp (padding and margin 0–64, border 0–8,
  corners 0–32) and padding and margin are capped at 8vw per side so nothing
  overflows a phone. A new card starts at Fit, with no style saved. On the
  Dashboard an organizer takes the built-in cards' padding (18 px) and heading
  size (16 px) (`src/features/home/dashboard.css`). An older `padding: compact |
  normal | roomy` renders as it was and the control notes "Saved earlier as …".
  While the pointer or focus is on Spacing, the canvas draws the element's
  margin (orange), border (indigo) and padding (green) with their px.

## The editor (Workspace Builder)

### Shell

- **Edit Page** (a round pencil in the header, for Admins with `copy.edit`)
  turns the header into the editor's **top bar**. Its left group
  reads **Undo** / **Redo** (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y outside
  text fields), the **Page** dropdown, about 230 px wide, showing the page
  being edited ("Staffing › Notes"; a longer name ends in "…" and shows whole
  on hover), and **Preview as…** a role (without edit chrome, until "Back to
  editing"), then the scope on record pages ("Applies to every event"). The
  center is kept for the page's quick buttons; the right
  has the zoom, **Hide Panels**, **Cancel** (discards everything, asking first
  when changes are waiting to be saved) and **Save
  changes ▾** (Save and Keep Editing / Save and Exit). When the three groups
  don't fit on one line (about 1600 px and wider they do), the center group
  takes a second line of its own, centred under the first, and the bar, the
  docked panel and the page move down with it; nothing in the bar overlaps
  (`useTopRowSplit`). There is no breadcrumb and no status line.
  Edit chrome is indigo (`#4f46e5`).
- Every edit applies at once and is one undo step (`edit-history.ts`, wording,
  layout and navigation alike, until Save or Cancel; typing into one field
  within a second is one step, and a grid action is always its own, however
  quickly the next follows). Undo and Redo leave the canvas where it is,
  scrolling only to bring the selected element back on screen (
  `stepInPlace`). The editor's messages (a refused edit, a row's new height)
  go to a screen-reader-only live region; the page toolbar under
  the page shows what an edit did for about 3 s and a refusal until the next
  message, then fades out.
  Unsaved layout changes survive a reload (`edit-draft.ts`).
- **Nothing acts while editing**: `guardPage()` stops clicks, Enter,
  Space, typing, `submit`, `change` and `beforeinput` on the page content
  (`.page-zoom`); editor chrome (listed in `EDIT_CHROME`) is exempt. A click
  selects from the outside in (below); a double click on words
  opens the word editor, and typing a key on a selected text opens it with the
  key added. Canvas texts stay read-only until then; a Note opens only on a
  double click.
- **Room to work**: there is no app sidebar while
  editing (`.shell-editing` sets `--sidebar-width: 0`); it comes back as the
  Admin left it. **Hide Panels** (Ctrl/Cmd+\) hides the editor panel, docked
  or floating. At 1280×800 the page area stays at least 780 px wide.
- **One editor panel**: every tool is in one panel, docked on the
  left under the top bar, with four tabs in this order: **Inspector**, **Add**,
  **Grid**, **Deleted**. Drag its inner (right) edge, or focus it and press
  ←/→, for 320–480 px, default 360. One **Float** button in its head floats
  the whole panel (drag it by its head); floating, **Dock** puts it back on the
  left. Selecting something on the page opens the Inspector tab (a selection
  made from inside the panel, such as an Add tile that goes in at once, keeps
  that tab); every tab stays mounted, so a tab keeps its state while another
  shows. There is no icon rail, Structure panel or Words panel: wording is
  edited on the page (double-click). Scrolling something into view
  keeps it clear of the docked panel (`scroll-padding-left`).
- **Opens fresh**: every session starts with the panel docked on
  the left at 360 px on its Inspector tab, nothing selected, zoom Fit Width,
  grid lines on. Editor layout is session state only (`EditorPrefs`),
  never stored.
- **Zoom**: the page is laid out at the width it has outside the
  editor and scaled (`usePageZoom`): **Fit Width** (default, never above 100%;
  named so it isn't confused with a row's Fit Content), 100%,
  − / + between 50% and 150%, Ctrl/Cmd+scroll, Ctrl/Cmd+0 for Fit Width. Pointer
  movement is divided by the zoom (`screenScale()`), so an edit saves the same
  at any zoom. The grid's toolbar, drawers, dialogs, popovers and panels are
  portalled and keep their size. Preview as uses the same zoom.

### Selecting and the inspector

- **From the outside in** (`selection-step.ts`): the organizers are
  the elements in a grid's cells (page blocks, an organizer's boxes); the
  elements inside them are what `Selectable` draws. The first click inside an
  organizer that isn't selected selects the **organizer**; a second click
  selects the **element** under the pointer; while the organizer (or anything
  in it) is selected, a click selects another of its elements directly. The
  same holds in a cell's stack and for an organizer in another organizer's
  grid. The exception is a record page's field card: one click on
  one of its field boxes selects that box at once (`DIRECT`). A click on empty page space (between rows, including a row's lower
  edge when it isn't dragged, or beside the grid) clears the selection: the inspector shows "Nothing selected" and the mini toolbar and
  the row's quick actions close. Keyboard: focus selects an organizer; **Enter**
  steps into the selected organizer (its first element), **Tab** / Shift+Tab
  move between its elements, **Esc** on an element steps back out to its
  organizer and Esc on an organizer clears the selection. Esc in a field of the
  panel goes back to the selected element, and with nothing selected Esc does
  what Cancel does ([Escape](features/keyboard-shortcuts.md#escape)).
- A selected element (a page block, a card's box, a heading or text, a button
  or row item, a filter bar, a layout-aware table) gets an indigo outline, a
  **mini toolbar** just above its top-left corner, so it never covers the
  element's title or words (raised over the row bar where they would
  meet; only where there is no room above, under the editor top bar or a
  scroller's edge: just under a heading's or text's frame, else inside the
  element's top-right corner; for half a second
  after it appears it lets clicks through, so a double-click still reaches the
  words under it) and the **Inspector** tab, headed with its name. What each kind offers comes from the element registry
  (`element-kinds.ts`): its name, tabs, toolbar actions and style
  options. Mini toolbars: a block or box Edit, Move, Lock, Hide, Delete (texts
  add S / M / L); a heading or text Edit Words, Style, Delete; a button or row
  item Edit, Move Left/right, Hide, Delete; a filter bar Edit, Hide; a table
  Edit, Hide, Delete.
- **Inspector tabs** (`inspector-tabs.tsx`, the last chosen tab stays while the
  next element has it): **Content** (an organizer's Title and Show Header; for
  Fields and Table: Shows, Fields, filters, sort, Row Limit, preview and one
  "+ Add"; for Card and Note: its content; a text's words; a
  Note's title and edit roles; a button's link; a table's Header, Columns,
  Filters and Rows), **Layout** (width and row height, Fill the whole
  space, Show on Phones, Locked, spacing, an organizer's inner grid, and
  Can Collapse with Starts: Open / Collapsed), **Style** (above) and
  **Visibility** (roles, "Not a security setting", Show Only When…, Hide,
  Delete). Settings that aren't complete say "Not applied yet: …".
- **Select several**: Shift-click adds or removes a block on the same
  grid, Ctrl/Cmd+A selects every block of the grid, Esc clears. Group actions:
  Lock, Hide (built-ins only), Delete, Style (differing options show
  "(Mixed)" and a change sets that option on all; a preset keeps each element's
  own spacing) and Visibility. Each is one undo step; locked blocks are skipped
  and counted.
- **Select cells**: press an empty cell, then Shift-click another, or drag from
  an empty part of a cell to another: every cell of the block between them is
  selected (`areaCells`; a merged cell counts whole, a stack with all its
  cells), on the page and in the Grid tab's map alike. A drag that starts on a
  card, or on its Move handle, moves the card. Esc clears.
- **Card folding**: `fold: { allowed, start, stamp? }` on
  a block says whether people can collapse it (**Can Collapse**, `allowed`)
  and how it starts (**Starts**, shown while it can collapse). A block with
  no `fold` follows its page: it folds, except on a single-row page. Every
  change gets a new `stamp`; a person's remembered choice counts only while
  its stamp matches, so a changed setting shows once to everyone. **Use the
  page's setting** removes the saved `fold`.

### The canvas and the Grid panel

- Over each row (in the gap above it) its columns' percentages with draggable
  dividers (arrow keys 1%, Shift 5%); in the gutter its height ("Row 1 ·
  360"), resized by dragging its lower edge in px at any zoom (arrow keys
  10 px, Shift 50). The drag starts where the edge is drawn, so a row its
  content keeps taller than its set height follows the pointer. On a page's
  grid a row made shorter than its content keeps that height (a fixed row,
  above): its cards scroll in the editor as on the page, the gutter reads
  "Row 1 · 200 · scrolls" and the editor says so. Each value is one click
  from an exact entry; these size labels are 11 px. Empty cells show "+".
- **Active row**: the row under the pointer or holding the selection
  is tinted and its **quick actions** bar (`row-actions.tsx`) offers **Add
  Row** (Above, Below), **Add Column** (Left, Right), **Delete Column**, Equal
  Columns, Fit Content, Duplicate Row and Delete Row, after Merge Down (or
  Unmerge Down) when a cell of the row is picked or selected. Add Row and Add
  Column open under the pointer, or with Enter or ↓ on them. Add Column goes
  beside the picked cell's column (for a merged cell or a stack, all the
  columns it covers); with no cell picked, Left is the row's start and Right
  its end. Delete Column removes the picked cell's column, refused while an
  element sits only in it, as Delete Row is for a row; with no cell picked or
  one column left it is off and says why. The bar
  sits flush on the row's top edge at its right end and is part of the row's
  hover area, so moving the pointer up from the row into the bar keeps it
  open (on the row's lower edge it stays closed); it draws over the column
  labels under it, whose exact values are also in the Grid tab; its text is
  13 px.
- **Grid tab** (`grid-map.tsx`): the grid of whatever is selected, under its
  name (`gridFor`): a selected organizer's own grid ("Grid: Event details"),
  the grid a selected field box or cell sits on, and with nothing selected the
  page's own ("Grid: Page grid"). **Grid Actions** on top, then the
  **Layout Map**. Actions: **Show Grid Lines**;
  the selected cells' Merge Cells (any block of cells that lines up, across
  rows and columns: `mergeArea`; off with its reason otherwise), Split Merged
  Cell (back into every cell it was made of), Merge Down / Unmerge Down
  and Unstack; the active row's exact height and column %, remove a column,
  "Split a Cell ▾", its stack rows (each with Add Column), Remove row and the
  same quick actions as its bar; one-line hints say what Merge Down
  and Split a cell do;
  "+ Add Row" (180 px). The map draws the grid small, row by row (0.14 of the
  row heights, at least 26 px), each cell showing its element's title. A click
  selects the element on the page (a selection on the page shows in the map),
  Shift-click adds one; on empty cells a click picks the cell, and Shift-click
  or a drag from it picks the block of cells between. Dragging an element onto
  a cell or between rows moves it by the drop rules, one undo step. The active
  row is the selection's or picked cell's, else the row last clicked in the map.
- **Quick Actions** (`edit-actions.tsx`): a round button at the bottom centre
  of the page, where the action bar sits outside edit mode, drawn with its
  buttons. Open, it has **Grid**, **Add Content**, **Styling**, **Delete
  Selected** and **Close**, icons only: the name shows on hover, on keyboard
  focus and to screen readers. The first three open a second bar above. The
  quick actions shortcut (Ctrl+J) opens it, and closes it with that second bar.
  Grid:
  Add Row Above / Below, Add Column Left / Right, Delete Row, Delete Column,
  Merge Cells and Split Cell (a merged cell back into its cells, else a cell
  into a stack of two), on the Grid tab's grid and the selected cells
  (`gridSteps`); with no cell selected a row goes at the top or bottom and a
  column on the first row with room. Add Content: the Add tab's pieces, into the
  selected cell, else the first empty one of the grid the Add tab adds to.
  Styling: Background, Border, Spacing and Alignment open that control of the
  selection in the Inspector (`controlTabs`; only a table's column has an
  alignment of its own). Delete Selected asks first, as every Delete does. The
  selection's inspector tells it what applies (`InspectorPortal`'s `removal`
  and tabs); what can't is dimmed, with the reason under its name. The page has
  room under it, so its last row scrolls clear.
- **Whole Page**: the top bar's center has **Fit Content** (every
  row as tall as its tallest content, measured on the canvas; a merged-down
  cell counts across its span) and **Equal Columns** (every row splits its
  width evenly; merged and merged-down cells count as one), each one undo
  step, then **Page Defaults ⌄**.
- **Page Defaults** (`page-defaults-panel.tsx`,
  `shared/page-defaults.ts`): one panel for the page's Organizer Look (Soft,
  Outline, Stripe, Oreo), Colors (Accent, Organizer Titles, Text, Field
  labels), Spacing and Corners (Between and Inside Organizers Tight / Normal /
  Roomy; Corners 0 / 6 / 10 / 16), Text Sizes (S / M / L per kind with the
  px: Page Title 24, Organizer Titles 13, Body Text 13, Field Labels 10.5,
  Table Text 12), Field Labels (Small Caps, the default, or Plain, with a
  sample), Tables (header fill, striped rows, Compact / Normal rows,
  for every table on the page), Buttons (shape, size,
  style) and, folded, **Advanced** per kind of text. The canvas updates live;
  Cancel and Save Changes cover it. Saved as the layout's `defaults`. Each
  page's set starts from the **app defaults**, stored with Your colors in
  `app.palette` (`pageDefaults`). An organizer with a look of its own (any of
  `lookKeys`) keeps it whole; spacing, text color and buttons fill in one by
  one (`organizerStyle`); the foot counts them and **Reset them to the page
  defaults** clears their own look. New organizers start with no look of their
  own. **Reset to App Defaults** drops the page's set; **Use on All Pages…**
  (confirmed) makes this page's set the app defaults, so every page without
  its own set uses it, and drops this page's own set. The **Page Title** size
  is set for all pages only (app defaults; a page's set with one is refused
  on save). Text rules are written under `:where(.page-grid[data-page-defaults])`,
  so an element's own look always wins. Organizer looks follow the
  per-type drawings.
- **Move**: drag the element or its toolbar's Move (a taken cell swaps); Space
  picks up (Enter too, for an element with nothing inside; Enter otherwise
  steps in), arrow keys move, Enter drops, Esc cancels.

### The editor panel's Add and Deleted tabs

Each page grid registers its `PageTools` (nested grids too).

- **Add**: search; All / Organizers / Content; organizers Card, Note, Fields
  and Table; content Heading, Text, Button, List and Divider. Drag an
  organizer or Divider onto a cell or between
  two rows (a new 180 px row), or click it and pick a cell or "New row at
  bottom"; an empty cell's "+" offers the same. Content goes into the selected
  or dropped-on organizer; dropped on the page it comes in a new Card ("Card
  N") placed by the drop rules (an empty cell, a new row below a taken cell,
  or between rows); with nothing selected and clicked, in a new
  bottom row. **Adding to: …** names the destination: the selected organizer,
  else the selected nested grid, else the page; Esc goes back to the page.
  The limits disable a tile and say why.
- **Deleted**: Hidden items with Show, deleted items with Restore and Delete
  forever, "Reset This Page to the Original…", **Reset Wording…** (the count
  of changed texts on this page; after a confirm, each goes back to its
  original, staged until Save and one undo step each) and the saved edits
  that no longer match a screen.

### Popovers and controls

- Popovers that remain (`FloatingPopover`) are portalled to `document.body`
  (into the dialog around their trigger when there is one, so they sit above
  it), placed under their trigger, flipped or capped to the viewport and scroll
  inside; Escape or a click outside closes them (a Dropdown list opened inside
  counts as inside). Layers come from the z-index tokens.
- Editor controls never crowd: `expectNoCrowding`
  (`tests/e2e/no-crowding.ts`) fails on a control overlapping a sibling, closer
  than 4 px to one on its line, or past its container.

## Navigation

- The sidebar's arrangement is one document, `NavLayoutDoc`
  (`shared/navigation-layout.ts`) under `app.navigation`, delivered with
  `GET /api/permissions` and saved with `PUT /api/permissions/navigation-layout`
  (`navigation.manage`, audit-logged, validated by `navLayoutProblem`). `mergeNav`
  puts its order first and appends code headings and tabs it doesn't name,
  except the ones marked `untabbed`: pages of a heading with no tab (Sales'
  Contracts, Pricing and others). Those keep their address, breadcrumb and
  "Who sees" key, are found by search, and get a tab only where the document
  names them. Developer (`developerGroup`, `fixed`) is outside the document:
  `arrangedGroups` puts it last, for a Software Engineer.
- **Developer › Navigation** (Software Engineer, `navigation.manage`) arranges
  it, out of the editor: a tree of headings and tabs dragged or arrowed into order, a
  name field per row (blank goes back to the default; a built-in's name is its
  wording `nav.<id>`), Hide/Show, "Visible to" role checks, an icon picker
  (about 45 lucide icons from `navIcons`, with search and Default) and a live
  sidebar preview, with its own Save Navigation / Discard Changes. On a phone
  each heading, with its row and its tabs, folds to its name and number of
  pages, and the preview to its name; what the person opens stays open for them
  on their device. A built-in
  tab may sit under another heading: stored there with `from: <home heading>`,
  it keeps its address, wording key and "Who sees" key (`homeKey`), and the
  breadcrumb follows. Headings fall back to their built-in icon
  (`defaultGroupIcons`; Sales is Trending Up); tabs show one
  only when chosen. **Add a Page** beside a heading's + Tab gives one of its
  pages without a tab a tab, last under the heading; **Remove Tab** on that row
  takes it away and the page stays. An Admin's own tab is a blank grid page at
  `/<heading>/p/<tab>` (`custom.<heading>.<tab>`). Tests:
  `tests/settings/navigation-settings.test.ts`,
  `tests/settings/navigation-phone.test.tsx`,
  `tests/e2e/settings/navigation-settings.spec.ts`,
  `tests/db/settings/navigation-tabs.test.ts`.
- **Hidden** means one thing: the "Who Sees This" role lists. Hide
  there puts the key on every role's list and Show takes it off every
  list, the same lists live edit's eye sets, so either place undoes the
  other. A row hidden from some roles says who sees it ("Visible to Admin,
  Sales Manager"); hidden from every role that could open it, it reads
  "Hidden for everyone" and the preview leaves it out. The document's
  `removed` flag is no longer set; a built-in removed before shows as hidden
  for everyone until Show. Company Settings always shows to Admin, so
  it has no Hide and Admin's check on it is locked (`adminAlwaysSees` in
  `shared/nav-visibility.ts`).
- Developer › Navigation re-reads both settings when either changes (in live
  edit, another tab or browser) while it has nothing unsaved (`setNavHidden`
  bumps the navigation version). Save first runs `navLayoutProblem` in the
  browser, then reads `GET /api/permissions` again: if the arrangement or
  the role lists changed since the page loaded, nothing is written and a
  notice offers Reload.
- A new tab's name, and a new name for an Admin's own tab, can't take a key a
  tab already holds (`tabKeyClash`: built-in tabs keep their home key wherever
  they sit) or a name already under that heading; the clash shows under the
  field and Add stays disabled. The name of a page without a tab is taken too:
  the message points to Add a Page.
- **Delete and rename**: only an Admin's own tabs have Delete (a
  confirm; a heading of their own keeps one tab); built-ins can be hidden, not
  deleted. Renaming an Admin's own tab gives it the new name's id: its
  address, page layout, Notes docs, page header wording
  (`page-header.custom.<heading>.<tab>.*`) and "Who sees" key move to it, and
  the old address shows Page Not Found (no forwarding).
  Renaming a built-in changes its label only. Save sends deletes and renames
  first, to `POST /api/permissions/navigation-layout/tabs` (`layout.edit`,
  `changeNavTabs`, one transaction, audit-logged); a delete removes the page
  layout row and wording, archives the page's Notes and takes the key off
  every role's list. Tabs of their own removed with the old Hide are listed
  under Hidden Tabs, with Show and Delete.
- **Who Sees This**: per role, hidden nav keys in `role_nav_hidden`
  (`GET /api/permissions/navigation`; `PUT` and live edit's eye need
  `navigation.manage`, a Software Engineer's). Keys are `copyId`s
  (`sales`, `sales.venues`). It only narrows a tab's own rule; hiding a heading
  hides its tabs. Hiding from Admin affects Admin's normal view only; live
  edit shows everything dimmed with a "Hidden" badge, and Settings, the
  Dashboard and Company Settings can't be hidden from Admin. The section tabs keep their eye
  buttons while editing. A hidden page by URL shows "Not available
  for your role" with a link to the role's first visible page.

## Editing across pages: Page Menu

- While editing, the canvas doesn't navigate: links, buttons, tabs and rows
  inside `.page-zoom` and `.section-tabs` are inert (`edit-guard.ts`), and a
  router PUSH to another path is blocked (`blocksEditorMove`). Back/forward
  and redirects still work and stay in the editor.
- The top bar's **Page** menu lists the headings and tabs the Admin can open,
  the other pages, and **Records** (Event, Client, Venue, Vendor, Staff
  member, Inventory item, Proposal), with a search box; the current page is
  checked. A record kind opens the last one viewed on this device
  (`last-record.ts`), else the newest.
- Changes stay staged across pages; the top bar reads "N pages changed" when
  more than one page has changes, and Save / Cancel cover all of them. There
  is no prompt when switching pages.
- Confirmations use `confirmDialog`, never `window.confirm`.
- Tests: `tests/settings/edit-navigation.test.ts`,
  `tests/e2e/settings/page-menu.spec.ts`.

## App-wide looks documented here

- **Red for deleting**: the app's red is `#a91e34`
  (`--error`), hover and pressed `#8a1829`. A labelled delete button is
  `variant="destructive"`; a row's Delete in a table or card is
  `destructive-outline` (red text and border, no fill); an icon
  `destructive-ghost`; disabled red buttons don't fade. Removing a filter in live edit is neutral.
  `tests/core/red-delete-buttons.test.ts` guards it.
- **Forms are centered cards** : every Add, New and
  Edit form is `FormDrawer` (or a `DetailDrawer` with `card` and
  `footer={<DrawerFooter …/>}`), a card centered over the dimmed page: title and
  hint at the top, one footer pinned to its bottom (an optional note on the
  left, then Cancel, then the primary button), ✕ in the corner. Widths: `md`
  560px (default), `lg` 760px (`wide`: two columns or tables), `xl` 960px
  (imports with a drop zone and review table); at most 90% of the window high,
  the body scrolling; the whole screen at phone width. Esc, ✕ and a click on
  the dimmed page close it, first asking "Discard your unsaved changes?" when
  something was typed (a card that knows its own unsaved work, such as an order
  list's Add Items, asks only while it holds some: `holdsWork`); focus stays
  inside and returns to the opener. Record
  previews from a table row stay side drawers (`DetailDrawer` without `card`).
  Required-field messages show only after the first Save.
- **Check boxes**: `RoundCheck` is a 16 px rounded square, the same
  box as a Dropdown's checkbox options, so a multi-select never looks like a
  single-choice radio.
- **File uploads**: `UploadDropZone` (or `UploadField` inside a
  form) is the one upload control: a dashed box to click or drop on that lists
  the chosen files. A visible raw `<input type="file">` is a test failure
  (`tests/core/row-actions-drawers.test.tsx`); a button-opened picker keeps its
  input `hidden`.
- **One look per element**: buttons, dropdowns, inputs, pills,
  badges, filter bars and cards each have one look, set only by the shared
  styles (`globals.css`, `tokens.css`, `src/components`); the two variants
  are the danger button and the segmented control (a Button keeps its shared
  `variant` and `size`). A feature may set only what a pill or status says,
  its colors (`--pill-bg`/`-fg` or a `pill--<tone>`, `--status-bg`/`-fg` or a
  `status-pill--<tone>`); `tests/core/one-look.test.ts` fails on a stylesheet
  outside the shared ones that sets a background or border on `.btn`, a pill,
  `.badge` or a card. Inputs are 12 px with 7 px corners.
- **Nothing runs past a card**: a card's head wraps, its actions
  going under the title (`.section-heading`, `.section-heading-actions`);
  a list row wraps its pills, amount and actions onto a second line (a
  proposal row wraps its title, its Budget and trash can staying beside it); a wide table scrolls inside its card (`.table-scroll`). The scroll
  box is its table's positioning container, so a column heading only screen
  readers get (`.sr-only`: Actions, Remove) scrolls with its column and never
  widens the page.
- **Field labels and values**: every field label (field boxes,
  At a glance tiles, edit forms, `InfoItem`'s `.field-label`, form fields in cards, dialogs
  and Settings, `dl` key-value lists) is small caps: 10.5 px, weight 600,
  uppercase, 0.6 px letter-spacing, `--field-label` (#7a877f); its value is
  14 px, weight 500, `--field-value` (#202c27), 4 px below. Page defaults'
  Field labels Plain turns the caps off on that page. A document's own fields
  (the structured proposal editor) keep the document's text.
- **Status is a colored bubble**: every status (an event's, an
  invoice's, an order list's, a planning hold's, `StatusBadge`, the active
  proposal, an At a Glance Status tile) is `.status-pill`: a dot and the label on the status's tint, one
  color per status across the app, in the page header's Status control, fields,
  tables, lists and the calendar alike. Pick Up, Drop and Delete on
  task rows are bare icons.
- **Loading**: a first load shows a still placeholder shaped like what is
  coming, in its own box (`src/components/shared/loading.tsx`): a table's
  header bar and real column headers over grey rows in the table's row height
  (`DataTable`'s `loading` or `paging.loading`, else `TablePlaceholder` with the
  screen's columns; as many rows as the table last showed this session, else
  a page; cards on a phone), a card's real header over lines sized like its
  content (`CardPlaceholder`, list, stat, chart or text; `LoadingSkeleton` is
  its plain form), a record page's title bar, facts row and cards placed by the
  page's own `PageGrid`, so they follow its saved layout (`RecordPlaceholder`;
  its cards carry `data-placeholder-block`, so `data-block-id` names only the
  loaded card),
  and a form's or drawer's labels over field boxes (`FormPlaceholder`). Each
  card on a page loads on its own, so one slow card never blanks the page, and
  a route change keeps the shell and placeholders only the content area. The
  shapes take their size at once and appear only after 200 ms, so a fast load
  shows nothing; one that showed stays at least 300 ms (`useLoadingHold`); they
  never move, use `--placeholder-fill` in Light and Dark, and the region has
  `aria-busy` and one "Loading…" status for screen readers. The real content,
  an empty state or an error then takes the same box. The `TopLoadingBar` runs
  while a page's first data or a placeholder is on screen, after the same
  delay, still under `prefers-reduced-motion`. Only full-page document and print
  views keep `LoadingIndicator` (a spinner and "Loading document…"), PDF views
  until pages are drawn, and buttons keep their own in-button state;
  `npm run check:loading` (in `npm run verify` and CI's static job) fails on a
  "Loading…" line, a `LoadingIndicator` or a spinner anywhere else. Only a first load is
  `loading` (`usePagedList`, `useWholeList`, `useResource`):
  loading again with rows on screen because the person asked (another filter
  or search, a reload) is `refreshing`, and a `DataTable` keeps its rows, dimmed
  (`aria-busy`), under a thin `TableRefreshBar` instead of a placeholder, from its
  `paging` or a `refreshing` prop. A background refresh (a live update, a
  reconnect, the fallback timer, renewed file links, the page shown again) is
  neither: the rows stay at full strength with no bar until its answer replaces
  them, and a failed one shows no error and keeps them
  (`src/app/refetch-causes.ts`). A `DataTable` keys its rows by record id
  (`selection.rowId`, else the row's `id`), so a refresh that adds, removes or
  reorders rows keeps scroll, selection and an open cell editor on their
  records; it goes back to page 1 only for a new list (`paging.listKey`, or a
  different first record), and an open cell editor keeps the typed text,
  showing the fresh value only once the edit ends, and saves against the row
  as it was when editing started. A `useResource` list whose key carries
  filters passes `keepPrevious`. Tables sort the rows they hold in the browser.
- **One empty look**: every empty table, card and list is `EmptyState`
  (`src/components/shared/empty-state.tsx`): an icon that fits the content
  in a soft green circle (`--empty-icon-bg`, `--empty-icon`), one line, and
  the card's or table's main action as an outline button (`action`, with
  `allowed` so only someone who may do it sees it; none on a card with
  nothing to add, such as Needs Approval), centred in the space the content
  fills, so an empty card keeps its size. `compact` is the smaller look for a
  section inside a card. A wording that explained a table moves to its ⓘ
  tip. Compact control empties (a picker's "No matches", the notifications
  list) keep their own look. `tests/core/empty-states.test.tsx` fails on the
  old empty classes.
- **Creating a record**: a create form's main button turns into a green
  check with "Added" (`ADDED_CHECK_MS`, 480 ms), the form closes, the new row
  drops into its list and glows pale green (`table-row--created`, gone after
  `CREATED_GLOW_MS`), and one toast (`ToastHost`, `showToast`,
  `src/components/shared/toast.tsx`) names it with Open for 4 seconds. A form
  returns `created({ lead, name, href, id, done })` from its submit
  (`src/components/shared/created.ts`); without `href` (a create that opens
  the record's page) the toast has no Open; `quiet` plays the check and glow
  only (a client made inside New Event). Rows that arrive by live update
  don't animate.
- **Opening the app**: `index.html` paints a dark screen with the logo and
  "Ace CRM" before any script. On every full page load (first visit,
  refresh, new tab), once the shell is ready and the saved wording has loaded
  (at most `WORDING_WAIT_MS`, about 2 s, so the sidebar never shows the
  default name before the business's own), it fades out while the sidebar
  draws down and the page fades in, about 3.5 s in all (`src/app/entrance.ts`
  `ENTRANCE_TIMINGS`, `entrance.css`). Signed out, it crossfades into the
  public home page or the sign-in page. Print and offline pages skip it. Moving between pages
  crossfades the page area through view transitions only when the path
  changes (`src/app/page-transition.ts`): the old page fades at once, and the
  new page stays hidden until its code and the data it asked for have loaded
  (cached data counts), at most `PAGE_WAIT_MS` (about 1.5 s), after which it
  fades in with its loading state. Loading on the same page (a filter, a
  card refreshing, a drawer) shows its placeholders as usual. A browser
  without view transitions just switches. Reduce motion turns all of these
  off. `onEntranceFade` and `onPageCrossfade` call back the moment the dark
  screen starts to fade and a page-change crossfade starts. Playwright specs
  switch the entrance off (`playEntrance` option in
  `tests/e2e/security-fixture.ts`).

## Tests

- Model and helpers: `tests/settings/page-grid.test.ts`, `card-grid.test.ts`,
  `snapped-pieces.test.ts`, `merge-area.test.ts` (selecting and merging a block
  of cells), `grid-for-selection.test.ts`, `cell-drag.test.tsx`, `organizer-grid.test.tsx`, `fold-placement.test.tsx`,
  `organizers.test.ts` (version 7 conversion, titles, wrapping),
  `grid-drop-merge-down.test.ts` (drop rules, merge down, Equal Columns and
  Fit content), `page-defaults.test.ts` (resolution order, own looks, saved
  Advanced text),
  `multi-select.test.ts`, `show-when.test.ts`, `layout.test.ts`,
  `layout-deletion.test.ts`, `layout-editability.test.ts`, `table-filters.test.ts`,
  `filter-bar-editing.test.tsx`,
  `navigation-layout.test.ts`, `edit-history.test.ts`,
  `all-cards-hidden.test.tsx` (the two messages, Show All Cards, the last card).
- Cards on a phone: `tests/core/card-groups.test.ts` (which cards share a
  carousel, the pages that have one), `tests/core/card-carousel.test.tsx`, and in
  a browser `tests/e2e/core/card-carousel.spec.ts`. A spec at phone width opens a
  card with `openCard` (`tests/e2e/cards.ts`) before it uses what is in it;
  `tests/e2e/record-pages.ts` seeds a page of each kind of record. The gap under
  a card: `tests/e2e/settings/record-pages-audit.spec.ts`.
- Controls and looks: `row-actions.test.tsx`, `edit-actions.test.tsx`, `element-kinds.test.tsx`, `inspector-controls.test.tsx`,
  `color-palette.test.tsx`, `card-presets.test.tsx`, `button-colors.test.ts`,
  `layout-blocks.test.ts`, `spacing-presets.test.tsx`, `layout-spacing.test.tsx`,
  `card-builder.test.tsx`, `record-edit-boxes.test.tsx`.
- Playwright (`tests/e2e/settings/`): `editor-shell.spec.ts`,
  `page-grid-render.spec.ts`, `page-grid-editor.spec.ts`,
  `row-actions.spec.ts`, `page-grid-cross-device.spec.ts`, `card-grid.spec.ts`, `page-columns.spec.ts`,
  `grid-selection.spec.ts`, `edit-actions.spec.ts`,
  `multi-select.spec.ts`, `show-when.spec.ts`, `editor-panels.spec.ts`,
  `edit-mode-content.spec.ts`, `editor-organizer-spacing-fold.spec.ts`,
  `organizers.spec.ts`, `grid-tab-batch.spec.ts` (the Grid
  tab, merge down, drop rules, Fit Content, Page Defaults), `default-styling.spec.ts` (fill, folding, the
  table look, element looks, wrapping and field labels, with a sweep of every
  routed page),
  `style-presets.spec.ts`, `color-palette.spec.ts`, `layout-every-screen.spec.ts`,
  `layout-coverage.spec.ts`, `layout-deletion.spec.ts`, `settings-tabs.spec.ts`
  (a page whose cards are all hidden), `edit-every-card.spec.ts`
  (every built-in card's and table's inspector), `nav-layout.spec.ts`. Specs use
  the helpers in `tests/e2e/live-edit.ts` (`startEditing`, `saveAndExit`,
  `select`, `tool`, `selectElement`, `inspectorTab`, `blockTab`, `styleSection`,
  `addTile`, `addCard`, `tableSettings`).
