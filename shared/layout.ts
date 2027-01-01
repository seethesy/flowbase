import { z } from "zod";
import { copyKeySchema } from "./copy";
import { roleKeySchema } from "./access";
import { fieldDef, fieldRegistry, isSourceKey, sourceKeys, type SourceKey } from "./fields";
import { leadOwnedEventFields } from "./fields/events";
import { styleContrastOk } from "./contrast";
import type { DeletableEntity } from "./deletions";
import { asLatest, gridProblems, REFERENCE_SCREEN_PX, SHARE_TOTAL } from "./page-grid";
import { MAX_TABLE_FILTERS, tableFilterItemSchema } from "./table-filters";
import { conditionProblem, showWhenSchema, type Condition } from "./show-when";
import { pageDefaultsProblems, pageDefaultsSchema } from "./page-defaults";
import { glanceFieldsSchema, glancePages } from "./glance";
import { sharedTableBlocks } from "./layout-editability";

// Saved page layouts: one LayoutDoc per page, shared by everyone, live
// on Save through the same live-edit session as wording. Table column
// sets, field boxes and free-text boxes and custom cards
// are parts of the same document. With no saved document a page
// renders exactly as its code lays it out.
//
// Version 2 places page blocks on an explicit grid of rows and
// columns sized as shares, with merged regions (shared/page-grid.ts); a block's
// x, y, w and h are then track coordinates. Saved version 1 documents (free
// placement on 12 columns of 24px rows) convert on read.
//
// Version 3 makes each row its own height, a percentage of the
// screen height, and places a card's boxes in pixels (top and height) instead
// of 28px rows. Saved version 1 and 2 documents convert on read and save as
// version 3; PUT /api/layout accepts only version 3.
//
// Version 4 gives every card's boxes (a field card's, and a custom
// or built-in card's Boxes display) their own grid, like the page's: columns
// as shares of the card's width, rows as percentages of the screen height that
// grow to fit, merged areas; a box's x, y, w and h are then track coordinates.
// Version 3 boxes (pixel tops and heights on 12 columns) convert on read
// (convertBoxes).
//
// Version 5 gives each row its own columns, and replaces merging
// across rows with stacks: a cell split into sub-rows with their own heights
// and columns (shared/page-grid.ts). Card grids follow the same model. Saved
// version 1 to 4 documents convert on read (convertV4). No SQL migration.
//
// Version 6 stores every row height (page and card grids, rows and
// stack rows) as a minimum height in px, 40 to 2000, instead of a % of the
// screen height. Saved version 1 to 5 documents convert on read (convertV5:
// px = round(% × 900 / 100)); PUT accepts versions 5 and 6 and stores
// version 6. No SQL migration.
//
// Version 8 lets a cell merge down across rows (a row's `downs`),
// and holds the page's own Page defaults. Version 7 documents are
// version 8 documents as they are. PUT accepts versions 5 to 8 and stores
// version 8. No SQL migration.
//
// Version 7 builds every page from four organizers (Card,
// Note, Fields, Table; shared/organizers.ts) with a required title. Saved
// version 1 to 6 documents convert on read (organizeV6): loose content other
// than a Divider, and every Note element, become a Card or Note organizer in
// place, and untitled organizers get a hidden title. PUT accepts versions 5 to
// 7 and stores version 7. No SQL migration.

export const LAYOUT_VERSION = 8;
export const GRID_COLUMNS = 12;
// Raised from 20 for pages with many sections.
export const MAX_BLOCKS = 40;
export const MAX_CARDS = 12;
export const MAX_CARD_ROWS = 100;

// A page key, e.g. "leads.detail"; a block, table or box id, e.g. "lead-facts".
export const layoutKeySchema = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*$/, "Use a key such as leads.detail.");
const blockId = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use an id such as lead-facts.");
export const blockIdSchema = blockId;

// Layout-only lifecycle: record values never live in these tombstones.
export const deletionSchema = z.object({
  at: z.string().datetime(), by: z.string().min(1).max(200), name: z.string().min(1).max(200),
}).strict();
export const lifecycleShape = { deleted: deletionSchema.optional(), removed: z.literal(true).optional() };
export type LayoutLifecycle = { deleted?: z.infer<typeof deletionSchema>; removed?: true };
export const layoutItemGone = (item: LayoutLifecycle) => Boolean(item.deleted || item.removed);

// Only 6-digit hex colors, never raw CSS.
export const hexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a color such as #327459.")
  .transform((value) => value.toLowerCase());
// A block's or box's look (more options to come). Every option is
// optional; absent means the page's default look.
export const radiusOptions = ["none", "small", "large"] as const;
export const paddingOptions = ["compact", "normal", "roomy"] as const;
export const titleSizeOptions = ["small", "normal", "large"] as const;
// Fine spacing: padding, margin and border widths per side and a
// corner radius, in px. Values outside the range are clamped, not refused. A
// px value wins over its preset (padding, radius); the presets keep their px.
export const SPACING_MAX = { padding: 64, margin: 64, border: 8, radius: 32 } as const;
export const presetPx = {
  padding: { compact: 8, normal: 16, roomy: 28 },
  radius: { none: 0, small: 4, large: 16 },
} as const;
export const borderStyleOptions = ["solid", "dashed", "none"] as const;
// The Layout tab's spacing quick actions, margin and padding in px on
// every side. Saved as custom px (`margin`, `paddingPx`), so the older
// presets (`padding: compact | normal | roomy`) keep rendering as they did.
// Fit is no spacing of its own: the element takes the page's card
// spacing (no margin, the card's own padding), so an organizer lines up with
// the built-in cards around it. Its numbers here only describe that look.
export const spacingPresetOptions = ["compact", "fit", "spacious"] as const;
export type SpacingPreset = (typeof spacingPresetOptions)[number];
export const spacingPresets: Record<SpacingPreset, { margin: number; padding: number }> = {
  compact: { margin: 4, padding: 8 },
  fit: { margin: 0, padding: 20 },
  spacious: { margin: 16, padding: 24 },
};
const evenSides = (px: number) => ({ top: px, right: px, bottom: px, left: px });
// A quick action's style values; it drops a preset and any custom
// border. Fit clears the px spacing.
export const spacingPresetStyle = (preset: SpacingPreset) => ({
  paddingPx: preset === "fit" ? undefined : evenSides(spacingPresets[preset].padding),
  margin: preset === "fit" ? undefined : evenSides(spacingPresets[preset].margin),
  padding: undefined,
  borderWidth: undefined,
  borderStyle: undefined,
});
// Which quick action a style matches: Fit with no spacing of its own, "custom"
// for other px values, or null for a preset saved earlier.
export function spacingPresetOf(style: { padding?: string; paddingPx?: Sides; margin?: Sides; borderWidth?: Sides; borderStyle?: string } | undefined): SpacingPreset | "custom" | null {
  if (!style?.paddingPx && !style?.margin && !style?.borderWidth && !style?.borderStyle) return style?.padding ? null : "fit";
  const even = (sides: Sides | undefined) => (sides && sides.top === sides.right && sides.top === sides.bottom && sides.top === sides.left ? sides.top : null);
  if (style.borderWidth || style.borderStyle) return "custom";
  const pad = even(style.paddingPx);
  const margin = even(style.margin);
  return spacingPresetOptions.find((preset) => preset !== "fit" && spacingPresets[preset].padding === pad && spacingPresets[preset].margin === margin) ?? "custom";
}
// The gap between an organizer's inner rows and columns, in px.
export const boxGapOptions = ["compact", "fit", "spacious"] as const;
export type BoxGap = (typeof boxGapOptions)[number];
export const boxGapPx: Record<BoxGap, { col: number; row: number }> = {
  compact: { col: 6, row: 4 },
  fit: { col: 12, row: 8 },
  spacious: { col: 20, row: 14 },
};
export const boxGapOf = (gap: BoxGap | undefined) => boxGapPx[gap ?? "fit"];
// A card's shadow in the inspector's Style tab (it names
// them None / Soft / Lifted).
export const shadowOptions = ["none", "small", "large"] as const;
// An organizer's four presets, and a button's shape and style.
export const cardPresetOptions = ["soft", "outline", "stripe", "oreo"] as const;
export const buttonShapeOptions = ["rounded", "pill", "square"] as const;
export const buttonVariantOptions = ["filled", "outlined", "text"] as const;
const clampedPx = (max: number) => z.number().finite().transform((value) => Math.min(max, Math.max(0, Math.round(value))));
const sidesSchema = (max: number) =>
  z.object({ top: clampedPx(max), right: clampedPx(max), bottom: clampedPx(max), left: clampedPx(max) }).strict();
export type Sides = { top: number; right: number; bottom: number; left: number };
// A text's own look. `size` is S/M/L (px per kind of text in
// shared/text-style.ts); the rest is the inspector's Advanced section. `px`
// wins over S/M/L. Absent: the text's default look.
export const textSizeOptions = ["small", "normal", "large"] as const;
export const textAlignOptions = ["left", "center", "right"] as const;
export const TEXT_PX = { min: 8, max: 96 } as const;
export const LINE_HEIGHT = { min: 0.8, max: 3 } as const;
export const fontSchema = z
  .object({
    size: z.enum(textSizeOptions).optional(),
    px: z.number().int().min(TEXT_PX.min).max(TEXT_PX.max).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    highlight: hexColorSchema.optional(),
    align: z.enum(textAlignOptions).optional(),
    lineHeight: z.number().finite().min(LINE_HEIGHT.min).max(LINE_HEIGHT.max).optional(),
    upper: z.boolean().optional(),
  })
  .strict();
export type FontStyle = z.infer<typeof fontSchema>;
export const styleSchema = z
  .object({
    text: hexColorSchema.optional(),
    background: hexColorSchema.optional(),
    // A border color, or "none" to drop the card's border.
    border: z.union([hexColorSchema, z.literal("none")]).optional(),
    radius: z.enum(radiusOptions).optional(),
    padding: z.enum(paddingOptions).optional(),
    // The card's own title bar (its heading) shown or hidden.
    titleHidden: z.boolean().optional(),
    titleSize: z.enum(titleSizeOptions).optional(),
    // A colored stripe along the card's left edge.
    accent: hexColorSchema.optional(),
    // Custom px spacing ("Custom…" in the Style popover).
    paddingPx: sidesSchema(SPACING_MAX.padding).optional(),
    margin: sidesSchema(SPACING_MAX.margin).optional(),
    borderWidth: sidesSchema(SPACING_MAX.border).optional(),
    borderStyle: z.enum(borderStyleOptions).optional(),
    radiusPx: clampedPx(SPACING_MAX.radius).optional(),
    // A shadow under the card.
    shadow: z.enum(shadowOptions).optional(),
    // A button's fill, words and border; hover is derived (10% darker).
    buttonFill: hexColorSchema.optional(),
    buttonText: hexColorSchema.optional(),
    buttonBorder: hexColorSchema.optional(),
    // The look of the element's text.
    font: fontSchema.optional(),
    // An organizer's preset (shared/card-presets.ts); `accent` is
    // then the preset's accent color instead of a stripe.
    preset: z.enum(cardPresetOptions).optional(),
    // The card title's color, and a table's header fill and stripes.
    titleColor: hexColorSchema.optional(),
    tableHeader: hexColorSchema.optional(),
    tableStripes: z.boolean().optional(),
    // A button's shape, size (28 / 34 / 40 px) and style; on an
    // organizer, the default for the buttons inside it.
    buttonShape: z.enum(buttonShapeOptions).optional(),
    buttonSize: z.enum(textSizeOptions).optional(),
    buttonVariant: z.enum(buttonVariantOptions).optional(),
  })
  .strict();
export type BlockStyle = z.infer<typeof styleSchema>;

// The roles a dashboard or custom card is limited to; absent means
// every role. A card still hides from a role that can't read its source area.
// Stored role keys, custom roles too.
export const visibleToSchema = roleKeySchema.array().max(200);

// Admin-entered text is plain text: rendered as text, never as HTML.
const plainText = (max: number) => z.string().max(max);

const position = {
  x: z.number().int().min(0).max(GRID_COLUMNS - 1),
  y: z.number().int().min(0).max(1000),
  w: z.number().int().min(1).max(GRID_COLUMNS),
  h: z.number().int().min(1).max(200),
  // Version 5: inside the stack at column `at` of row y, on its
  // sub-row `sub`; x and w are then that sub-row's columns.
  at: z.number().int().min(0).max(GRID_COLUMNS - 1).optional(),
  sub: z.number().int().min(0).max(100).optional(),
};
const insideGrid = (value: { x: number; w: number }) => value.x + value.w <= GRID_COLUMNS;
// A place inside its cell, in basis points of the cell's width and height, with
// its stacking order: only read, from older documents. Such a piece goes into its
// cell (snapPieces, ./page-grid), so none is stored any more.
const freeSchema = z
  .object({ x: z.number().int(), y: z.number().int(), w: z.number().int(), h: z.number().int(), z: z.number().int() })
  .strict();
const gridMessage = { message: "A block must fit inside the 12 columns." };

// A rectangle of grid tracks: a merged region, or a block's cell or region.
const rectSchema = z
  .object({ x: z.number().int().min(0).max(100), y: z.number().int().min(0).max(100), w: z.number().int().min(1).max(100), h: z.number().int().min(1).max(100) })
  .strict();
// Column shares and row heights in basis points (1% = 100; rows of the screen
// height). Limits and totals are checked by gridProblems, so a 400
// names the offending path.
// Version 4 and before: one set of columns for every row, merged regions that
// may span rows. Read only; converted to version 5.
export const gridSchemaV4 = z
  .object({ cols: z.number().int().array().max(100), rows: z.number().int().array().max(100), regions: rectSchema.array().max(400).default([]) })
  .strict();
// Version 5 and 6: rows, each with its own height (version 5: % of
// the screen height in basis points; version 6: px) and its own columns (shares of the width), merged cells within a
// row, and stacks: a cell split into sub-rows with their own heights and
// columns. Limits and totals are checked by gridProblems, so a 400 names the
// offending path.
const spanSchema = z.object({ x: z.number().int().min(0).max(100), w: z.number().int().min(1).max(100) }).strict();
const lineShape = {
  height: z.number().int(),
  cols: z.number().int().array().max(100),
  merges: spanSchema.array().max(100).default([]),
};
const stackSchema = z.object({ x: z.number().int().min(0).max(100), w: z.number().int().min(1).max(100), rows: z.object(lineShape).strict().array().max(100) }).strict();
export const gridSchema = z
  .object({ rows: z.object({ ...lineShape, stacks: stackSchema.array().max(100).default([]) }).strict().array().max(100) })
  .strict();
// Version 8: a row's cells merged down into the rows below. Absent
// when a row has none, so a version 7 grid is a version 8 grid as it is.
// A row may also be `fixed`: exactly its height, its cells scrolling.
const downSchema = z.object({ x: z.number().int().min(0).max(100), w: z.number().int().min(1).max(100), h: z.number().int().min(2).max(100) }).strict();
export const gridSchemaV8 = z
  .object({
    rows: z
      .object({ ...lineShape, stacks: stackSchema.array().max(100).default([]), downs: downSchema.array().max(100).optional(), fixed: z.literal(true).optional() })
      .strict()
      .array()
      .max(100),
  })
  .strict();

// A box inside a card's inner grid: a field (label + value) or plain text. In
// version 4 its x, y, w and h are the card grid's track
// coordinates, like a page block's; in version 3 it spanned columns of 12 with
// a pixel top (y) and height (h), 28px rows before that.
export const textVariants = ["heading", "text", "note"] as const;
// A page's text blocks, plus a Divider: a plain line across its cell;
// A Button (a label that opens a Flowbase page or a web link) and a
// List (one item per line, bulleted or numbered).
export const pageTextVariants = ["heading", "text", "note", "divider", "button", "list"] as const;
// The content that can go into an organizer's own grid: every page
// text kind. A box of these kinds is plain content, never a field.
export const contentBoxKinds = pageTextVariants;
// Where an added Button goes: a Flowbase page (an app path)
// or a web link. Built-in actions stay on built-in buttons.
export const LINK_MAX = 2000;
export const buttonLinkSchema = z.union([
  z.object({ page: z.string().max(LINK_MAX).regex(/^\/(?!\/)[^\s]*$/, "Pick a page.") }).strict(),
  z.object({ url: z.string().max(LINK_MAX).regex(/^https?:\/\/[^\s]+$/i, "Use a web link starting with https://.") }).strict(),
]);
export type ButtonLink = z.infer<typeof buttonLinkSchema>;
export const listStyleOptions = ["bullet", "number"] as const;
// Shared by text blocks and content boxes: a Button's link and a List's markers.
const contentShape = {
  link: buttonLinkSchema.optional(),
  listStyle: z.enum(listStyleOptions).optional(),
};
export const MAX_BOX_TOP = 20000;
export const MAX_BOX_HEIGHT = 4000;
export const boxSchema = z
  .object({
    id: blockId,
    kind: z.enum(["field", ...contentBoxKinds]),
    field: z.string().max(60).optional(),
    text: plainText(2000).optional(),
    // A note box's notes doc settings: its title and who may edit
    // (role keys; absent on a note made before Admin only).
    noteTitle: plainText(200).optional(),
    editRoles: z.array(roleKeySchema).max(60).nullable().optional(),
    ...contentShape,
    x: z.number().int().min(0).max(100),
    y: z.number().int().min(0).max(MAX_BOX_TOP),
    w: z.number().int().min(1).max(100),
    h: z.number().int().min(1).max(MAX_BOX_HEIGHT),
    // Version 5: a box in a stack of the card's grid.
    at: z.number().int().min(0).max(100).optional(),
    sub: z.number().int().min(0).max(100).optional(),
    style: styleSchema.optional(),
    // A locked box can't be moved, resized or deleted until unlocked.
    locked: z.boolean().optional(),
    // False keeps the box its own height instead of filling its cell.
    fill: z.boolean().optional(),
    free: freeSchema.optional(),
    // A field box shows its value without its label.
    labelHidden: z.boolean().optional(),
    // Shown only when the page record meets these conditions.
    showWhen: showWhenSchema.optional(),
    ...lifecycleShape,
  })
  .strict()
  .refine((box) => (box.kind === "field" ? Boolean(box.field) : box.text !== undefined), {
    message: "A field box names a field; a text box has text.",
  });
export type LayoutBox = z.infer<typeof boxSchema>;

// A column's own settings, chosen in its inspector: its header
// (absent: the default header), width in px (absent: Auto; S, M and L are
// COLUMN_WIDTHS), alignment and long text (wrap, or cut to one line with
// "…"); absent: as the table draws it.
export const columnAligns = ["left", "right"] as const;
export const columnLongTexts = ["wrap", "cut"] as const;
export const COLUMN_WIDTHS = { small: 100, normal: 160, large: 240 } as const;
export const columnSchema = z
  .object({
    key: z.string().max(60),
    width: z.number().int().min(40).max(1200).optional(),
    header: plainText(60).optional(),
    align: z.enum(columnAligns).optional(),
    longText: z.enum(columnLongTexts).optional(),
  })
  .strict();
export type ColumnConfig = z.infer<typeof columnSchema>;
// A table's visible columns in order; its rows per page
// default (a person's own choice still wins on their device), its header row
// hidden, and the whole table hidden (Hidden items brings it back).
// Its header bar's name (absent: the table's default name) and the bar hidden;
// the bar is separate from the column header row (`headerHidden`).
export const TABLE_PAGE_SIZES = [10, 25, 50, 100] as const;
export const tableConfigSchema = z
  .object({
    columns: columnSchema.array().max(60),
    pageSize: z.union([z.literal(10), z.literal(25), z.literal(50), z.literal(100)]).optional(),
    headerHidden: z.boolean().optional(),
    hidden: z.boolean().optional(),
    title: plainText(120).optional(),
    titleHidden: z.boolean().optional(),
    ...lifecycleShape,
  })
  .strict();
export type TableConfig = z.infer<typeof tableConfigSchema>;
// A record card's field boxes and free-text boxes, on the card's
// grid. The grid is absent only in version 3 documents (pixel
// boxes); version 4 requires it (layoutProblems).
// Version 5 requires it (layoutProblems).
const fieldBoxesFor = <G extends z.ZodTypeAny>(grid: G) => z.object({ grid: grid.optional(), boxes: boxSchema.array().max(60), gap: z.enum(boxGapOptions).optional() }).strict();
export const fieldBoxesSchema = fieldBoxesFor(gridSchema);
export type FieldBoxesConfig = z.infer<typeof fieldBoxesSchema>;
// A card's boxes with their grid: a field card, or a Boxes display.
// `gap` is the space between its rows and columns (absent: Fit).
export type BoxGrid = { grid: z.infer<typeof gridSchema>; boxes: LayoutBox[]; gap?: BoxGap };
export type BoxGridV4 = { grid: z.infer<typeof gridSchemaV4>; boxes: LayoutBox[] };

// Custom cards.
export const filterOperators = [
  "is",
  "is_not",
  "contains",
  "before",
  "after",
  "within_days",
  "is_me",
  "is_empty",
] as const;
export type FilterOperator = (typeof filterOperators)[number];
export const cardFilterSchema = z
  .object({
    field: z.string().max(60),
    op: z.enum(filterOperators),
    value: z.union([z.string().max(200), z.number()]).optional(),
  })
  .strict();
export type CardFilter = z.infer<typeof cardFilterSchema>;
export const cardSourceSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("record") }).strict(),
  z.object({ type: z.literal("related"), relation: z.string().max(40) }).strict(),
  z.object({ type: z.literal("list"), list: z.enum(sourceKeys) }).strict(),
]);
export type CardSource = z.infer<typeof cardSourceSchema>;
// Whether people can collapse a card, and how it starts. `stamp`
// changes whenever the Admin changes the setting, so everyone's remembered
// fold for the card is reset once. Absent: the page decides (`cardCanFold`).
export const foldStarts = ["open", "collapsed"] as const;
export const foldSchema = z
  .object({ allowed: z.boolean(), start: z.enum(foldStarts), stamp: z.string().max(40).optional() })
  .strict();
export type CardFoldConfig = z.infer<typeof foldSchema>;
// Pages whose cards sit in a single row (one table, or one row of cards).
// Collapsing there would only hide the whole page, so such a page offers no
// Collapse / Expand and its cards don't fold, until an Admin turns either on
// in live editing. A new single-row page adds its key here.
export const singleRowPages = [
  "staffing.schedule",
  "staff.list",
  "staffing.my-schedule",
  "sales.time-tracking",
  "leads.inbox",
  "proposals.library",
  "proposals.options",
  "beos.library",
] as const;
// The grids drawn inside a single-row page (Sales › Time Tracking's two
// sub-tabs) follow their page.
const singleRowGrids: readonly string[] = [...singleRowPages, "reports.time", "reports.operations"];
export const isSingleRowPage = (pageKey: string | undefined) => singleRowGrids.includes(pageKey ?? "");
// Whether a card on a page's grid can be collapsed: the Admin's saved
// setting for its block, else the page's default.
export const cardCanFold = (pageKey: string | undefined, fold: CardFoldConfig | null | undefined) =>
  fold ? fold.allowed : !isSingleRowPage(pageKey);
// Whether a page offers Collapse / Expand: the Admin's saved switch
// (`pageHeader.foldAll`), else the page's default, which is on unless its
// code turns it off (`code`) or it is a single-row page.
export const pageFoldAllShown = (pageKey: string | undefined, saved: boolean | undefined, code = true) =>
  saved ?? (code && !isSingleRowPage(pageKey));
// On a phone a page with two or more cards shows them in a carousel
// (src/app/live-edit/carousel). These pages stay as they are, one card under
// another, by why:
export const stackedOnPhone = {
  // One list people search and filter is the page; what is beside it (filters,
  // a note, a builder) belongs to it.
  list: [
    "approvals.queue", "beos.library", "beos.list", "clients.list", "compensation.staff-hours", "documents.library", "documents.templates", "help-changelog.page", "help.guides",
    "inventory.bar", "inventory.consumables", "inventory.list", "inventory.order", "inventory.order-lists",
    "kitchen.menus", "kitchen.overview", "kitchen.packages", "kitchen.photos", "leads.contracts", "leads.inbox", "leads.payment",
    "marketing.events", "marketing.influencers", "marketing.orders", "marketing.partners", "marketing.photos", "notes.list", "production.overview",
    "proposals.library", "recipes.client-book", "recipes.list", "sales.invoices", "sales.past-events",
    "sales.pipeline", "sales.pricing", "sales.time-tracking", "sales.tracker", "sops.library", "staff.list", "staff.payroll", "tasks.all", "tasks.templates",
    "vendors.list", "venues.list",
  ],
  // Filled in from top to bottom and sent as one. Every Settings, Company
  // Settings and import page is one too (formPages).
  form: ["compensation.hours", "events.closeout", "events.trucks", "help.guide-editor", "inventory.count"],
  // A board or calendar with its own sideways swipe, and the chat.
  board: ["calendar.page", "events.timeline", "messages.page", "staffing.schedule"],
  // The document is the page: the BEO and proposal editors, what opens them, and
  // the Kitchen BEO.
  document: ["beo.detail", "beo.structured", "documents.detail", "help.guide", "kitchen.event-menu", "proposals.detail", "proposals.editor", "proposals.option-editor"],
  // Cards to choose from and the table they change.
  comparison: ["proposals.options"],
} as const;
const formPages = /^(settings|imports)\./;
const stackedPages = new Set<string>(Object.values(stackedOnPhone).flat());
export const cardsSwipeOnPhone = (pageKey: string) => !formPages.test(pageKey) && !stackedPages.has(pageKey);
// A page's own toolbar in a block: it stays above the cards it is for.
const toolbarBlocks = new Set(["reports.operations/dates", "sales.reports/actions"]);
export const isToolbarBlock = (pageKey: string, blockId: string) => toolbarBlocks.has(`${pageKey}/${blockId}`);
// The grids drawn inside a block that is the whole page (Sales › Time
// Tracking's two sub-tabs): their cards are the page's cards.
const pagesInBlocks: readonly string[] = ["reports.time", "reports.operations"];
export const isPageInBlock = (pageKey: string) => pagesInBlocks.includes(pageKey);
// Options every block has: its look and "Hide on phone". "Fit
// content" (`fit`) is read from version 1 documents only and dropped on
// conversion: rows keep their shares.
const blockOptions = {
  ...lifecycleShape,
  style: styleSchema.optional(),
  fit: z.boolean().optional(),
  hidePhone: z.boolean().optional(),
  // A locked block can't be moved, resized or deleted until unlocked.
  locked: z.boolean().optional(),
  // False keeps the card its own height instead of filling its cell.
  fill: z.boolean().optional(),
  free: freeSchema.optional(),
  // Can people collapse it, and does it start open.
  fold: foldSchema.optional(),
  // Shown only when the page record meets these conditions.
  showWhen: showWhenSchema.optional(),
};

// One item of a row and the row's saved order.
export const rowItemIdSchema = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/, "Use an id such as events.overview.new-event.");
// A row's key: the page's "page-actions", "<heading key>.actions" or "<block>.filters".
export const rowKeySchema = z
  .string()
  .max(160)
  .regex(/^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/, "Use a key such as page-actions.");
// An item can be hidden (Hidden items brings it back) and shown
// only to some roles; a whole row (a filter bar) can be hidden.
// `inCard` moves a card heading's button into the card's parts
// (a built-in card of parts, shared/layout-editability.ts).
export const rowItemSchema = z
  .object({ style: styleSchema.optional(), hidden: z.boolean().optional(), visibleTo: visibleToSchema.optional(), inCard: z.boolean().optional(), ...lifecycleShape })
  .strict();
export const layoutRowSchema = z
  .object({
    order: rowItemIdSchema.array().max(60).optional(),
    items: z.record(rowItemIdSchema, rowItemSchema).optional(),
    hidden: z.boolean().optional(),
    // A filter bar's own look.
    style: styleSchema.optional(),
  })
  .strict();
export type LayoutRow = z.infer<typeof layoutRowSchema>;

// The card, block and document schemas for one grid version: version 5's
// grid, or version 4's for documents saved before it.
function schemasFor<G extends z.ZodType>(grid: G) {
  const display = z.discriminatedUnion("type", [
    z.object({ type: z.literal("table"), columns: columnSchema.array().min(1).max(30) }).strict(),
    z.object({ type: z.literal("boxes"), grid: grid.optional(), boxes: boxSchema.array().max(30), gap: z.enum(boxGapOptions).optional() }).strict(),
  ]);
  const card = z
    .object({
      title: plainText(120),
      source: cardSourceSchema,
      filters: cardFilterSchema.array().max(10).default([]),
      sort: z.object({ field: z.string().max(60), dir: z.enum(["asc", "desc"]) }).strict().optional(),
      limit: z.number().int().min(1).max(MAX_CARD_ROWS).default(10),
      display,
      // The old "Show a record picker" switch, retired by read and
      // ignored (a Fields organizer over a main list always offers the picker
      // unless it shows one record, `record`; shared/record-picker.ts).
      picker: z.boolean().optional(),
      // Which record is Always the same one: the record shown. Absent:
      // People pick one.
      record: z.string().uuid().optional(),
      // A Card or Note organizer (content, no rows); absent: Fields
      // (a boxes display) or Table (a table display).
      organizer: z.enum(["card", "note"]).optional(),
    })
    .strict();
  // A built-in card's data override: the card builder's settings
  // without title or source, which stay the card's own.
  const builtinData = z
    .object({
      filters: cardFilterSchema.array().max(10).default([]),
      sort: z.object({ field: z.string().max(60), dir: z.enum(["asc", "desc"]) }).strict().optional(),
      limit: z.number().int().min(1).max(MAX_CARD_ROWS).default(10),
      display,
    })
    .strict();
  // A page block: one of the page's built-in sections, a custom card or a
  // free-text box. Built-ins retain tombstones until Reset page layout.
  const block = z
    .discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("builtin"),
          id: blockId,
          ...position,
          ...blockOptions,
          hidden: z.boolean().optional(),
          visibleTo: visibleToSchema.optional(),
          // What a built-in card shows: its fields, filters, sort and
          // rows, over its code default. Absent: the card as its code renders it.
          data: builtinData.optional(),
        })
        .strict(),
      z.object({ kind: z.literal("card"), id: blockId, ...position, ...blockOptions, visibleTo: visibleToSchema.optional(), card }).strict(),
      z
        .object({
          kind: z.literal("text"),
          id: blockId,
          ...position,
          ...blockOptions,
          variant: z.enum(pageTextVariants),
          text: plainText(2000),
          // A Note's notes doc settings, as on a note box.
          noteTitle: plainText(200).optional(),
          editRoles: z.array(roleKeySchema).max(60).nullable().optional(),
          ...contentShape,
        })
        .strict(),
    ])
    .refine(insideGrid, gridMessage);
  const fieldBoxes = fieldBoxesFor(grid);
  const docShape = {
    glance: glanceFieldsSchema.optional(),
    // The fixed page band is outside the grid. It can only be hidden.
    pageHeader: z.object({
      hidden: z.boolean().optional(),
      subheadingShown: z.boolean().optional(),
      // Unset, the page name shows only when it differs from the title.
      pageNameShown: z.boolean().optional(),
      // "Show collapse all": whether the page offers Collapse / Expand.
      // Unset, the page's default (`pageFoldAllShown`).
      foldAll: z.boolean().optional(),
      order: z.array(layoutKeySchema).max(100).optional(),
      buttons: z.record(layoutKeySchema, z.object({
        side: z.enum(["left", "right"]).optional(),
        variant: z.enum(["primary", "outline", "ghost"]).optional(),
      }).strict()).optional(),
    }).strict().optional(),
    // Empty: the page keeps its code order for built-in blocks.
    blocks: block.array().max(400).refine((blocks) => blocks.filter((b) => !layoutItemGone(b)).length <= MAX_BLOCKS, `A page holds at most ${MAX_BLOCKS} blocks.`).default([]),
    tables: z.record(layoutKeySchema, tableConfigSchema).default({}),
    fieldBoxes: z.record(layoutKeySchema, fieldBoxes).default({}),
    // A card heading or page heading/subtitle: deleted or restyled.
    // Shown only to some roles.
    headers: z.record(layoutKeySchema, z.object({ ...lifecycleShape, style: styleSchema.optional(), visibleTo: visibleToSchema.optional() }).strict()).optional(),
    // Buttons, toggles and filters in a row: a page's action row, a
    // card heading's actions, a filter bar. Keyed by the row's key; each item by
    // its id (its wording key, or a LayoutItem id). Order, style and deletion.
    rows: z.record(rowKeySchema, layoutRowSchema).optional(),
    // Static wording deleted from this page, by its wording key (a
    // <T id>): the text renders nothing here until restored. Never record values.
    texts: z.record(copyKeySchema, z.object({ ...lifecycleShape, style: styleSchema.optional() }).strict()).optional(),
    // Each layout-aware table's filter bar, in order. Absent: the code's.
    tableFilters: z.record(layoutKeySchema, tableFilterItemSchema.array().max(MAX_TABLE_FILTERS)).optional(),
  };
  return { display, card, builtinData, block, docShape };
}

const v8 = schemasFor(gridSchemaV8);
const v5 = schemasFor(gridSchema);
const v4 = schemasFor(gridSchemaV4);
export const cardDisplaySchema = v8.display;
export const cardConfigSchema = v8.card;
export type CardConfig = z.infer<typeof cardConfigSchema>;
// A card created with the old default title "Heading"
// and never renamed shows no heading; new cards start with none.
export const LEGACY_CARD_TITLE = "Heading";
export const cardTitle = (card: { title: string }) => (card.title.trim() === LEGACY_CARD_TITLE ? "" : card.title.trim());
export const builtinDataSchema = v8.builtinData;
export type BuiltinData = z.infer<typeof builtinDataSchema>;
export const blockSchema = v8.block;
export type LayoutBlock = z.infer<typeof blockSchema>;
export type LayoutBlockV4 = z.infer<typeof v4.block>;

// Versions 1 to 4, read from saved rows only (version 4 also on PUT).
export const layoutDocV1Schema = z.object({ version: z.literal(1), ...v4.docShape }).strict();
export type LayoutDocV1 = z.infer<typeof layoutDocV1Schema>;
export const layoutDocV2Schema = z.object({ version: z.literal(2), grid: gridSchemaV4, ...v4.docShape }).strict();
export type LayoutDocV2 = z.infer<typeof layoutDocV2Schema>;
// Version 3: pixel boxes inside cards.
export const layoutDocV3Schema = z.object({ version: z.literal(3), grid: gridSchemaV4, ...v4.docShape }).strict();
export type LayoutDocV3 = z.infer<typeof layoutDocV3Schema>;
// Version 4: every card's boxes on a grid like the page's.
export const layoutDocV4Schema = z.object({ version: z.literal(4), grid: gridSchemaV4, ...v4.docShape }).strict();
export type LayoutDocV4 = z.infer<typeof layoutDocV4Schema>;
// Version 5: rows as % of the screen height. Read, and accepted on
// PUT; converted to version 6.
export const layoutDocV5Schema = z.object({ version: z.literal(5), grid: gridSchema, ...v5.docShape }).strict();
export type LayoutDocV5 = z.infer<typeof layoutDocV5Schema>;
// Version 6: rows in px. Read, and accepted on PUT; converted to
// version 7.
export const layoutDocV6Schema = z.object({ version: z.literal(6), grid: gridSchema, ...v5.docShape }).strict();
export type LayoutDocV6 = z.infer<typeof layoutDocV6Schema>;
// Version 7: organizers. Read, and accepted on PUT; the same as
// version 8 without merged-down cells.
export const layoutDocV7Schema = z.object({ version: z.literal(7), grid: gridSchema, ...v5.docShape }).strict();
export type LayoutDocV7 = z.infer<typeof layoutDocV7Schema>;
// Version 8: cells merged down across rows, and the
// page's own Page defaults. What PUT /api/layout stores; layoutProblems
// checks the page grid, every card grid and the organizer rules.
export const layoutDocV8Schema = z
  .object({ version: z.literal(LAYOUT_VERSION), grid: gridSchemaV8, ...v8.docShape, defaults: pageDefaultsSchema.optional() })
  .strict();
export type LayoutDoc = z.infer<typeof layoutDocV8Schema>;
export type LayoutDocInput = z.input<typeof layoutDocV8Schema>;
// What PUT /api/layout reads: version 5 to 8, as version 8.
export const layoutDocSaveSchema = z
  .union([layoutDocV5Schema, layoutDocV6Schema, layoutDocV7Schema, layoutDocV8Schema])
  .transform((doc): LayoutDoc => asLatest(doc));
// A saved row: any version.
export type StoredLayoutDoc = LayoutDoc | LayoutDocV7 | LayoutDocV6 | LayoutDocV5 | LayoutDocV4 | LayoutDocV3 | LayoutDocV2 | LayoutDocV1;
// Any version, as version 8, with the grid's invariants checked: what the
// client reads.
export const layoutDocSchema = z
  .union([layoutDocV1Schema, layoutDocV2Schema, layoutDocV3Schema, layoutDocV4Schema, layoutDocV5Schema, layoutDocV6Schema, layoutDocV7Schema, layoutDocV8Schema])
  .transform((doc): LayoutDoc => asLatest(doc))
  .superRefine((doc, ctx) => {
    for (const problem of gridProblems(doc))
      ctx.addIssue({ code: "custom", path: problem.path.split("."), message: problem.message });
  });
export const emptyGrid = (): LayoutDoc["grid"] => ({ rows: [{ height: REFERENCE_SCREEN_PX, cols: [SHARE_TOTAL], merges: [], stacks: [] }] });
export const emptyLayout = (): LayoutDoc => ({ version: LAYOUT_VERSION, grid: emptyGrid(), blocks: [], tables: {}, fieldBoxes: {} });

// GET /api/layout/:pageKey: the saved document, or null for the code default.
export const savedLayoutSchema = z
  .object({ pageKey: layoutKeySchema, layout: layoutDocSchema, updatedAt: z.string(), updatedBy: z.string().nullable() })
  .nullable();
export type SavedLayout = z.infer<typeof savedLayoutSchema>;

// ---- Where tables and field-box cards take their fields from ----------------

// Each layout-aware table names its source, the columns that can't be hidden
// or moved, and the columns its code renders that aren't registry fields
// (kept by key, e.g. Leads Notes and BEO). A table whose rows aren't records of
// one source (source null) keeps only its code's columns, which the
// Admin resizes; a saved key its code no longer has is dropped when shown.
export type LayoutTable = {
  source: SourceKey | null;
  locked: string[];
  code: string[];
  // A table with no source whose code columns can be shown, hidden and
  // reordered in Columns, not only resized.
  codePicker?: boolean;
  // The record type its rows are, when they can be deleted: the
  // Admin can add the Delete column (DELETE_COLUMN), a trash button per row.
  deletable?: DeletableEntity;
  // The header bar's default name (its page's list name).
  title: string;
  // Registry fields this table never shows, nor offers as a column
  // or filter.
  hiddenFields?: string[];
};
// The Delete column's key in a table's saved column set.
export const DELETE_COLUMN = "delete";
// Whether a table's Columns menu offers the Delete column.
export const offersDeleteColumn = (tableKey: string) => Boolean(layoutTables[tableKey]?.deletable);
export const layoutTables: Record<string, LayoutTable> = {
  "leads.inbox.table": { title: "Leads", source: "leads", locked: [], code: ["notes", "latestBeo"], deletable: "lead" },
  // "archive" is the Archive button column, added from the Columns list.
  // Owner is Events › Overview's code column for the salesperson
  // field, so a column set saved there (any column setting) keeps it.
  "events.event-table": { title: "Events", source: "events", locked: [], code: ["when", "guests", "owner", "archive"] },
  "clients.client-list": { title: "Clients", source: "clients", locked: [], code: ["contact", "email", "phone", "tags"], deletable: "client" },
  "venues.venue-list": { title: "Venues", source: "venues", locked: [], code: ["areas"], deletable: "venue" },
  "vendors.vendor-list": { title: "Vendors", source: "vendors", locked: [], code: ["leadTime"], deletable: "vendor" },
  "staff.staff-directory": { title: "Staff", source: "staff", locked: [], code: [], deletable: "staff_member" },
  "settings.staff-access": { title: "Staff Access", source: "staff", locked: [], code: ["actions"] },
  "settings.compensation.position-rates": { title: "Position Pay Rates", source: null, locked: [], code: [] },
  "settings.compensation.staff-rates": { title: "Staff Pay Rates", source: null, locked: [], code: [] },
  "settings.deleted-records": { title: "Deleted Records", source: "settings-deleted", locked: [], code: ["type", "actions"] },
  "settings.settings-history": { title: "Settings History", source: "settings-history", locked: [], code: ["who"] },
  "settings.locations": { title: "Locations", source: "settings-locations", locked: [], code: ["actions"] },
  "settings.categories": { title: "Categories", source: "settings-categories", locked: [], code: ["types", "actions"] },
  "settings.import-log": { title: "Import Log", source: "settings-imports", locked: [], code: [] },
  "inventory-lists.inventory-list": {
    title: "Inventory",
    source: "inventory",
    locked: [],
    // The old Supplies and Counts pages' columns too.
    code: ["variant", "quantity", "categoryId", "typeId", "par", "stock", "storage", "vendor", "cost",
      "purchase", "packCount", "eachSize", "eachUnit", "lastCounted", "lastCountedBy"],
    deletable: "inventory_item",
    // The old free-text category (Category is categoryId).
    hiddenFields: ["category"],
  },
  // The inventory pages' other tables.
  "inventory-lists.ingredient-list": {
    title: "Ingredients",
    source: "inventory",
    locked: [],
    // Pack count, Each size and Each unit start hidden; listed here so
    // Columns can show them.
    code: ["categoryId", "typeId", "purchase", "packCount", "eachSize", "eachUnit", "recipeUnit", "cost", "vendor", "storage", "onHand"],
    deletable: "inventory_item",
    hiddenFields: ["category"],
  },
  "inventory-lists.bar-list": {
    title: "Bar",
    source: "inventory",
    locked: [],
    code: ["brand", "categoryId", "typeId", "container", "pack", "purchase", "packCount", "eachSize", "eachUnit", "distributor", "cost", "onHand", "storage"],
    deletable: "inventory_item",
  },
  // Every other data table, so an Admin can resize its columns.
  // The Done check, the title and the Pick Up, Drop and Delete icons always
  // show (locked), whatever columns are saved; Managers is a code column.
  "tasks.dashboard.table": { title: "Tasks", source: "tasks", locked: ["done", "title", "actions"], code: ["done", "managers"] },
  // Owner and Updated are Staffing › SOPs columns from code.
  "sops.library": { title: "SOPs", source: "sops", locked: [], code: ["owner", "updated"], deletable: "sop" },
  "recipes.recipe-list": { title: "Recipes", source: "recipes", locked: [], code: ["yield", "dietary", "perServing", "updated", "flags"], deletable: "recipe" },
  "documents.library": { title: "Documents", source: "documents", locked: [], code: ["file", "linked", "uploaded", "size"] },
  "lead-dashboard.by-source": { title: "By Source", source: null, locked: [], code: [] },
  "lead-dashboard.by-channel": { title: "By Channel", source: null, locked: [], code: [] },
  "lead-dashboard.by-salesperson": { title: "By Salesperson", source: null, locked: [], code: [] },
  "lead-dashboard.by-status": { title: "By Status", source: null, locked: [], code: [] },
  "time-tracking.by-event": { title: "By Event", source: null, locked: [], code: [] },
  // The People view (Workload is gone; People replaces it).
  "time-tracking.people": { title: "Time By Person", source: null, locked: [], code: [] },
  "time-tracking.by-date": { title: "By Date", source: null, locked: [], code: [] },
  "settings.analytics.automation": { title: "Automation Candidates", source: null, locked: [], code: [] },
  "settings.analytics.workflows": { title: "Workflows", source: null, locked: [], code: [] },
  // Guests, Last edited by and Saved PDF are added in Columns.
  "beo-list.table": { title: "BEOs", source: null, locked: [], code: [], codePicker: true },
  // Marketing › Influencers, its Social leads view and the
  // influencer page's Events table. Email, Phone, Total revenue and Added on
  // are left out of the Influencers table until an Admin adds them.
  "marketing.influencers": { title: "Influencers", source: null, locked: ["favorite", "name"], code: [], codePicker: true },
  "marketing.social-leads": { title: "Social Leads", source: null, locked: ["handle"], code: [], codePicker: true },
  "marketing.influencer.events": { title: "Events", source: null, locked: ["title"], code: [], codePicker: true },
  // The Sales tracker and Invoices tables moved onto DataTable.
  "sales.sales-tracker.table": { title: "Sales Tracker", source: null, locked: [], code: [] },
  "invoices.table": { title: "Invoices", source: null, locked: [], code: [] },
  "purchasing.table": { title: "Purchasing", source: null, locked: [], code: [] },
  // The Order tab's reorder tables.
  "inventory-order.reorder-master": { title: "Master Inventory", source: null, locked: [], code: [] },
  "inventory-order.reorder-bar": { title: "Bar", source: null, locked: [], code: [] },
  "inventory-order.reorder-kitchen": { title: "Kitchen", source: null, locked: [], code: [] },
  // Every other DataTable on a routed page.
  "tasks.all.table": { title: "All Tasks", source: "tasks", locked: ["done", "title", "actions"], code: ["done", "managers"] },
  // Staffing › Schedule's shift tables (columns choosable in live edit).
  "staffing.schedule.my-shifts": { title: "My Shifts", source: null, locked: [], code: [] },
  // Its columns can be picked; Serving size, Special requests and
  // Allergies left the default set (meta.defaultHidden).
  "kitchen-overview.table": { title: "Kitchen", source: null, locked: [], code: [], codePicker: true },
  // The Marketing › Events, Partners and Orders tables.
  "marketing.events-table": { title: "Events", source: null, locked: ["title"], code: [], codePicker: true },
  "marketing.partners-table": { title: "Partners", source: "vendors", locked: ["name"], code: ["handles", "email", "phone", "marketingStatus"] },
  "marketing.orders-table": { title: "Orders", source: null, locked: ["title"], code: [], codePicker: true },
  // Kitchen › Menus' Event menus.
  "kitchen-screen.event-menus": { title: "Event Menus", source: null, locked: [], code: [] },
  "payroll.pay": { title: "Staff Pay", source: null, locked: [], code: [] },
  "payroll.exceptions": { title: "Pay Exceptions", source: null, locked: [], code: [] },
  "compensation.past-paychecks": { title: "Past Paychecks", source: null, locked: [], code: [] },
  "compensation.staff-hours": { title: "Staff Hours", source: null, locked: [], code: [] },
};

// ---- A table several blocks hold -----------------------------------
// Where one page shows the same layout table in several blocks (the Tasks
// dashboard's cards), each block's table keeps its own settings, saved under
// `<table key>.<block id>`. Settings saved for the shared key earlier
// still apply to every block until one changes; that first change gives every
// block its own copy (splitSharedTable), so nothing visible moves.
export const blockTableKey = (pageKey: string, tableKey: string, blockId: string | null) =>
  blockId && sharedTableBlocks(pageKey, tableKey).includes(blockId) ? `${tableKey}.${blockId}` : tableKey;
// The layout table a saved key is the settings of: itself, or a shared table
// for one of its blocks; null for an unknown key.
export function tableOfKey(pageKey: string, key: string): string | null {
  if (layoutTables[key]) return key;
  const dot = key.lastIndexOf(".");
  const base = key.slice(0, dot);
  return dot > 0 && layoutTables[base] && sharedTableBlocks(pageKey, base).includes(key.slice(dot + 1)) ? base : null;
}
// One block's table settings: its own, else the shared ones saved earlier.
export const tableConfigOf = (doc: Pick<LayoutDoc, "tables">, pageKey: string, tableKey: string, blockId: string | null): TableConfig | undefined =>
  doc.tables[blockTableKey(pageKey, tableKey, blockId)] ?? doc.tables[tableKey];
// Gives each block holding a shared table its own copy of the settings saved
// for the shared key, and drops that key.
export function splitSharedTable<D extends Pick<LayoutDoc, "tables">>(doc: D, pageKey: string, tableKey: string): D {
  const blocks = sharedTableBlocks(pageKey, tableKey);
  const shared = doc.tables[tableKey];
  if (!blocks.length || !shared) return doc;
  const tables = { ...doc.tables };
  delete tables[tableKey];
  for (const id of blocks) tables[`${tableKey}.${id}`] ??= shared;
  return { ...doc, tables };
}
// Pseudo-columns a table renders that aren't registry fields (locked controls).
export const controlColumns = new Set(["actions"]);

// Record pages: the page's record source ("This record" for cards) and its
// field-box cards (the event and proposal pages have none).
export const recordPages: Record<string, { source: SourceKey; fieldCards: string[] }> = {
  "events.detail": { source: "events", fieldCards: [] },
  "events.operations": { source: "events", fieldCards: [] },
  "clients.detail": { source: "clients", fieldCards: ["client-facts"] },
  "venues.detail": { source: "venues", fieldCards: ["venue-facts"] },
  "vendors.detail": { source: "vendors", fieldCards: ["vendor-facts"] },
  "staff.detail": { source: "staff", fieldCards: ["staff-facts"] },
  "inventory.detail": { source: "inventory", fieldCards: ["item-facts"] },
  "proposals.detail": { source: "proposals", fieldCards: [] },
};

// Settings form grids have field boxes but no record source or generic record
// endpoint. Their values remain in the Settings forms.
export const settingsFieldCards: Record<string, string[]> = {
  "settings.company": ["company", "invoices"],
  "settings.defaults": ["tasks", "rentals", "time-tracking", "reminders", "readiness", "beo", "payment-terms"],
  "settings.sms": ["sms-settings"],
  "settings.sms-outbox": ["text-limit"],
  "settings.inventory": ["ratio-defaults", "pull-list-buffer"],
};

// Fields another card of the same Settings page holds: a field grid saved for
// this card that still places one reads without it, and the field shows on the
// card it belongs to.
const fieldsOfOtherCards: Record<string, readonly string[]> = {
  "settings.company/company": ["invoice-payment-text", "invoice-email", "invoice-due-days"],
};

// Built-in cards whose values the Admin can edit, keyed
// "<pageKey>/<blockId>": the card's code default as a card config, which the
// card builder starts from with the source locked. A saved `data` override on
// the builtin block renders the card through the custom-card path (fields=
// projection) instead of its code. Cards that aren't record lists (notes,
// files, photos, planning) have no entry and keep Style, Hide and move only.
export const builtinCards: Record<string, CardConfig> = {
  "dashboard.home/working-staff": {"title": "Working Staff", "source": {"type": "list", "list": "working-staff"}, "filters": [], "sort": {"field": "since", "dir": "asc"}, "limit": 20, "display": {"type": "table", "columns": [{"key": "name"}, {"key": "position"}, {"key": "since"}]}},
  "vendors.detail/vendor-items": {"title": "Items", "source": {"type": "related", "relation": "items"}, "filters": [], "sort": {"field": "name", "dir": "asc"}, "limit": 20, "display": {"type": "table", "columns": [{"key": "name"}, {"key": "code"}, {"key": "kind"}, {"key": "subtype"}]}},
  "venues.detail/event-history": {"title": "Event History", "source": {"type": "related", "relation": "events"}, "filters": [], "sort": {"field": "date", "dir": "asc"}, "limit": 20, "display": {"type": "table", "columns": [{"key": "title"}, {"key": "date"}, {"key": "status"}, {"key": "guestCount"}]}},

  "dashboard.home/my-leads": {
    title: "My Leads",
    source: { type: "list", list: "leads" },
    // A lead with the viewer among its salespeople.
    filters: [{ field: "salespeople", op: "is_me" }],
    sort: { field: "eventDate", dir: "asc" },
    limit: 10,
    display: { type: "table", columns: [{ key: "name" }, { key: "eventName" }, { key: "eventDate" }, { key: "status" }] },
  },
  "dashboard.home/upcoming-events": {
    title: "Upcoming Events",
    source: { type: "list", list: "events" },
    filters: [{ field: "date", op: "within_days", value: 30 }],
    sort: { field: "date", dir: "asc" },
    limit: 10,
    display: { type: "table", columns: [{ key: "date" }, { key: "title" }, { key: "venue" }, { key: "guestCount" }] },
  },
  // The dashboard's task cards.
  "dashboard.home/my-tasks": {
    title: "My Tasks",
    source: { type: "list", list: "tasks" },
    filters: [{ field: "assignees", op: "is_me" }, { field: "status", op: "is_not", value: "done" }],
    sort: { field: "dueAt", dir: "asc" },
    limit: 10,
    display: { type: "table", columns: [{ key: "title" }, { key: "dueAt" }, { key: "eventTitle" }] },
  },
  "dashboard.home/all-tasks": {
    title: "All Tasks",
    source: { type: "list", list: "tasks" },
    filters: [{ field: "status", op: "is_not", value: "done" }],
    sort: { field: "dueAt", dir: "asc" },
    limit: 20,
    display: { type: "table", columns: [{ key: "title" }, { key: "assignees" }, { key: "dueAt" }, { key: "status" }] },
  },
  "clients.detail/events": {
    title: "Events",
    source: { type: "related", relation: "events" },
    filters: [],
    sort: { field: "date", dir: "desc" },
    limit: 20,
    display: { type: "table", columns: [{ key: "title" }, { key: "date" }, { key: "status" }, { key: "guestCount" }] },
  },
  // Documents › Overview's default card.
  "documents.overview/recent-documents": {
    title: "Recent Documents",
    source: { type: "list", list: "documents" },
    filters: [],
    sort: { field: "updatedAt", dir: "desc" },
    limit: 10,
    display: { type: "table", columns: [{ key: "name" }, { key: "docType" }, { key: "updatedAt" }] },
  },
};
export const builtinCardKey = (pageKey: string, blockId: string) => `${pageKey}/${blockId}`;
// A built-in card with its saved override applied: the card's own title and
// source, the override's filters, sort, rows and fields.
export function builtinCard(pageKey: string, blockId: string, data: BuiltinData | undefined): CardConfig | null {
  const base = builtinCards[builtinCardKey(pageKey, blockId)];
  if (!base) return null;
  return data ? { ...base, filters: data.filters, sort: data.sort, limit: data.limit, display: data.display } : base;
}

// Fields taken out of the field registry for good. A saved layout that
// still names one reads without it: its filters, sort, table columns, field
// boxes, show-when rules and At a glance drop the field, so the page shows and
// its next Save passes.
export const removedFields: Partial<Record<SourceKey, readonly string[]>> = {
  tasks: ["priority"],
  // The lead's fields: on the Leads source, no longer on an event.
  events: leadOwnedEventFields,
  // A proposal's notes are its Notes card's, and its status is its lead's.
  proposals: ["approvalStatus", "notes", "stage"],
  "settings-fields": ["beo-approval-warning", "beo-key-fields", "invite-email", "invite-mobile", "invite-role", "monthly-sms-cap"],
};

// Fields a record type keeps for its lists, exports and imports and never shows
// on the record's own page, to anyone: its boxes and "This record" cards leave
// them out and don't offer them.
export const listOnlyFields: Partial<Record<SourceKey, readonly string[]>> = { staff: ["employeeId"] };

// Fields another one took the place of, with the same values: a saved card's
// filters, sort and columns read the new one.
const replacedFields: Partial<Record<SourceKey, Record<string, string>>> = {
  proposals: { stage: "leadStatus" },
};
function withReplacedFields<C extends CardParts>(card: C, replaced: Record<string, string> | undefined): C {
  if (!replaced) return card;
  const now = (field: string) => replaced[field] ?? field;
  return {
    ...card,
    filters: card.filters.map((filter) => ({ ...filter, field: now(filter.field) })),
    sort: card.sort && { ...card.sort, field: now(card.sort.field) },
    display: card.display.type === "table"
      ? { ...card.display, columns: card.display.columns.map((column) => ({ ...column, key: now(column.key) })) }
      : card.display,
  };
}

type Gone = readonly string[];
const withoutFieldBoxes = <B extends { kind?: string; field?: string }>(boxes: B[], gone: Gone): B[] =>
  boxes.filter((box) => !(box.kind === "field" && box.field !== undefined && gone.includes(box.field)));
// A show-when rule on a removed field no longer holds anything back.
const withoutConditions = <T extends { showWhen?: Condition[] }>(item: T, gone: Gone): T =>
  item.showWhen?.some((condition) => gone.includes(condition.field))
    ? { ...item, showWhen: item.showWhen.filter((condition) => !gone.includes(condition.field)) }
    : item;
type CardParts = { filters: { field: string }[]; sort?: { field: string }; display: CardConfig["display"] };
// `recordGone`: the removed fields of the page's record, which a box's
// show-when rule reads.
function withoutFields<C extends CardParts>(card: C, gone: Gone, recordGone: Gone): C {
  const display = card.display.type === "table"
    ? (() => {
        const columns = card.display.columns.filter((column) => !gone.includes(column.key));
        return columns.length ? { ...card.display, columns } : card.display;
      })()
    : { ...card.display, boxes: withoutFieldBoxes(card.display.boxes, gone).map((box) => withoutConditions(box, recordGone)) };
  return {
    ...card,
    filters: card.filters.filter((filter) => !gone.includes(filter.field)),
    sort: card.sort && gone.includes(card.sort.field) ? undefined : card.sort,
    display,
  };
}
export function withoutRemovedFields<D extends Pick<LayoutDoc, "blocks" | "glance"> & Partial<Pick<LayoutDoc, "tables" | "fieldBoxes" | "tableFilters">>>(pageKey: string, doc: D): D {
  const recordSource = recordPages[pageKey]?.source ?? null;
  const goneIn = (source: SourceKey | null | undefined): Gone =>
    source ? [...(removedFields[source] ?? []), ...(source === recordSource ? listOnlyFields[source] ?? [] : [])] : [];
  const recordGone = goneIn(recordSource);
  const listSource = (card: CardConfig): SourceKey | null => {
    if (card.source.type === "list") return card.source.list;
    if (card.source.type === "record") return recordSource;
    const relation = card.source.relation;
    return recordSource ? fieldRegistry[recordSource].relations?.find((each) => each.key === relation)?.source ?? null : null;
  };
  const blocks = doc.blocks.map((each) => {
    const block = recordGone.length ? withoutConditions(each, recordGone) : each;
    if (block.kind === "card") {
      const source = listSource(block.card);
      const gone = goneIn(source);
      const card = withReplacedFields(block.card, source ? replacedFields[source] : undefined);
      return gone.length || recordGone.length ? { ...block, card: withoutFields(card, gone, recordGone) } : block;
    }
    if (block.kind === "builtin" && block.data) {
      const base = builtinCards[builtinCardKey(pageKey, block.id)];
      const gone = base ? goneIn(listSource(base)) : [];
      return gone.length ? { ...block, data: withoutFields(block.data, gone, recordGone) } : block;
    }
    return block;
  });
  const glanceGone = goneIn(recordSource ?? glancePages[pageKey] ?? null);
  const glance = doc.glance && glanceGone.length ? doc.glance.filter((field) => !glanceGone.includes(field)) : doc.glance;
  const next = { ...doc, blocks, glance };
  // The record's field cards, and those of a Settings tab.
  if (doc.fieldBoxes)
    next.fieldBoxes = Object.fromEntries(Object.entries(doc.fieldBoxes).map(([key, card]) => {
      const gone = recordSource ? recordGone : settingsFieldCards[pageKey]?.includes(key)
        ? [...goneIn("settings-fields"), ...(fieldsOfOtherCards[`${pageKey}/${key}`] ?? [])] : [];
      return [key, gone.length ? { ...card, boxes: withoutFieldBoxes(card.boxes, gone).map((box) => withoutConditions(box, gone)) } : card];
    }));
  // A table's columns and added filters; a column the table draws in code stays.
  const tableGone = (key: string): { gone: Gone; code: readonly string[] } => {
    const target = layoutTables[tableOfKey(pageKey, key) ?? ""];
    return { gone: goneIn(target?.source), code: target?.code ?? [] };
  };
  if (doc.tables)
    next.tables = Object.fromEntries(Object.entries(doc.tables).map(([key, table]) => {
      const { gone, code } = tableGone(key);
      return [key, gone.length ? { ...table, columns: table.columns.filter((column) => code.includes(column.key) || !gone.includes(column.key)) } : table];
    }));
  if (doc.tableFilters)
    next.tableFilters = Object.fromEntries(Object.entries(doc.tableFilters).map(([key, items]) => {
      const gone = goneIn(layoutTables[key]?.source);
      return [key, gone.length ? items.filter((item) => item.field === undefined || !gone.includes(item.field)) : items];
    }));
  return next;
}

// ---- Contrast: shared/contrast.ts -------------------------------------------

export { contrastRatio, DEFAULT_BACKGROUND, DEFAULT_TEXT, MIN_CONTRAST, styleContrastOk } from "./contrast";

// ---- Server-side validation beyond the schema ----------------------------------

export type LayoutProblem = { path: string; message: string };

// A card's grid: required in version 4, with the page grid's
// invariants (tracks, merged areas, one box per cell or merged area).
function checkBoxGrid(container: { grid?: BoxGrid["grid"]; boxes: LayoutBox[] }, path: string, problems: LayoutProblem[]) {
  if (!container.grid) {
    problems.push({ path: `${path}.grid`, message: "A card's boxes need their grid." });
    return;
  }
  for (const problem of gridProblems({ grid: container.grid, blocks: container.boxes }))
    problems.push({ path: `${path}.${problem.path.replace(/^blocks\./, "boxes.")}`, message: problem.message });
}

// Conditions name the page record's fields; only on a record page.
function checkShowWhen(conditions: Condition[] | undefined, recordSource: SourceKey | null, path: string, problems: LayoutProblem[]) {
  if (!conditions?.length) return;
  if (!recordSource) {
    problems.push({ path, message: "Conditions only work on a record's page." });
    return;
  }
  conditions.forEach((condition, i) => {
    const problem = conditionProblem(recordSource, condition);
    if (problem) problems.push({ path: `${path}.${i}.${problem.path}`, message: problem.message });
  });
}

function checkBoxes(boxes: LayoutBox[], source: SourceKey | null, path: string, problems: LayoutProblem[], recordSource: SourceKey | null) {
  boxes.forEach((box, index) => {
    if (!styleContrastOk(box.style))
      problems.push({ path: `${path}.${index}.style`, message: "Text and background colors are too close." });
    checkShowWhen(box.showWhen, recordSource, `${path}.${index}.showWhen`, problems);
    if (box.kind !== "field") return;
    if (!source || !fieldDef(source, box.field!))
      problems.push({ path: `${path}.${index}.field`, message: `Unknown field "${box.field}".` });
  });
}

// Rejects unknown fields, sources, relations and operators, low-contrast
// colors, duplicate ids and too many cards. The page key says which record a
// "This record" or related-list card reads.
export function layoutProblems(pageKey: string, doc: LayoutDoc): LayoutProblem[] {
  // The page grid's invariants.
  const problems: LayoutProblem[] = gridProblems(doc);
  // A page's own defaults never set the Page title's size.
  for (const message of pageDefaultsProblems(doc.defaults)) problems.push({ path: "defaults.texts.pageTitle", message });
  const recordSource = recordPages[pageKey]?.source ?? null;
  const glanceSource = recordSource ?? glancePages[pageKey] ?? null;
  if (doc.glance) for (const field of doc.glance) {
    if (!glanceSource || !fieldDef(glanceSource, field)) problems.push({ path: "glance", message: `Unknown glance field "${field}".` });
  }
  const ids = new Set<string>();
  let cards = 0;
  const checkCard = (card: CardConfig, path: string) => {
    let source: SourceKey | null = null;
    if (card.source.type === "list") source = card.source.list;
    else if (card.source.type === "record") {
      source = recordSource;
      if (!source) problems.push({ path: `${path}.source`, message: "This page has no record." });
    } else {
      const relation = recordSource
        ? fieldRegistry[recordSource].relations?.find((r) => r.key === (card.source as { relation: string }).relation)
        : undefined;
      if (!relation) problems.push({ path: `${path}.source`, message: "Unknown related list." });
      else source = relation.source;
    }
    if (!source) return;
    if (source.startsWith("settings-")) {
      problems.push({ path: `${path}.source`, message: "Settings layout sources cannot be used by custom cards." });
      return;
    }
    for (const [i, filter] of card.filters.entries()) {
      const def = fieldDef(source, filter.field);
      if (!def?.filterable) problems.push({ path: `${path}.filters.${i}`, message: `Can't filter on "${filter.field}".` });
      else if (!operatorsFor(def.type).includes(filter.op))
        problems.push({ path: `${path}.filters.${i}.op`, message: `"${filter.op}" doesn't apply to ${def.label}.` });
    }
    if (card.sort && !fieldDef(source, card.sort.field)?.sortable)
      problems.push({ path: `${path}.sort`, message: `Can't sort on "${card.sort.field}".` });
    if (card.display.type === "table")
      card.display.columns.forEach((column, i) => {
        if (!fieldDef(source!, column.key))
          problems.push({ path: `${path}.display.columns.${i}`, message: `Unknown field "${column.key}".` });
      });
    else {
      checkBoxGrid(card.display, `${path}.display`, problems);
      checkBoxes(card.display.boxes, source, `${path}.display.boxes`, problems, recordSource);
    }
  };
  // Validate lifecycle combinations even for direct callers, not only HTTP parsing.
  const lifecycle = (value: unknown, path: string) => {
    if (!value || typeof value !== "object") return;
    const state = value as LayoutLifecycle;
    if (state.deleted && (!deletionSchema.safeParse(state.deleted).success || state.removed))
      problems.push({ path, message: "Invalid deleted state: use valid metadata or a permanent tombstone, not both." });
    if (state.removed !== undefined && state.removed !== true)
      problems.push({ path, message: "Invalid permanent removal state." });
    for (const [key, child] of Object.entries(value)) if (key !== "deleted") lifecycle(child, `${path}.${key}`);
  };
  lifecycle(doc, "layout");
  doc.blocks.forEach((block, index) => {
    const path = `blocks.${index}`;
    if (ids.has(block.id)) problems.push({ path: `${path}.id`, message: `Two blocks are named "${block.id}".` });
    ids.add(block.id);
    if (!styleContrastOk(block.style))
      problems.push({ path: `${path}.style`, message: "Text and background colors are too close." });
    checkShowWhen(block.showWhen, recordSource, `${path}.showWhen`, problems);
    // Content sits in an organizer; only a Divider sits between rows.
    if (block.kind === "text" && block.variant !== "divider" && !layoutItemGone(block))
      problems.push({ path, message: "Content must sit in an organizer: put it in a Card." });
    if (block.kind === "card") {
      // Every organizer has a title (it can be hidden, not left empty).
      if (!block.card.title.trim()) problems.push({ path: `${path}.card.title`, message: "Give this organizer a title." });
      // A Card or Note holds content, never a record's fields; a Note holds its notes doc.
      if (block.card.organizer) {
        const boxes = block.card.display.type === "boxes" ? block.card.display.boxes : null;
        if (!boxes) problems.push({ path: `${path}.card.display`, message: "A Card or Note shows content, not a table." });
        else if (boxes.some((box) => box.kind === "field"))
          problems.push({ path: `${path}.card.display.boxes`, message: "A Card or Note holds content, not fields: use a Fields organizer." });
        if (block.card.organizer === "note" && !boxes?.some((box) => box.kind === "note" && !layoutItemGone(box)))
          problems.push({ path: `${path}.card.display.boxes`, message: "A Note holds its notes doc." });
      }
    }
    if (block.kind === "builtin") {
      if (!block.data) return;
      const card = builtinCard(pageKey, block.id, block.data);
      if (!card) problems.push({ path: `${path}.data`, message: "This block's values can't be edited." });
      else checkCard(card, `${path}.data`);
      return;
    }
    if (block.kind !== "card") return;
    // Card and Note organizers read no rows and don't count.
    if (!layoutItemGone(block) && !block.card.organizer) cards += 1;
    checkCard(block.card, `${path}.card`);
  });
  if (cards > MAX_CARDS) problems.push({ path: "blocks", message: `A page holds at most ${MAX_CARDS} custom cards.` });
  for (const [key, table] of Object.entries(doc.tables)) {
    // A block's own settings of a table several blocks hold.
    const target = layoutTables[tableOfKey(pageKey, key) ?? ""];
    if (!target) {
      problems.push({ path: `tables.${key}`, message: `Unknown table "${key}".` });
      continue;
    }
    table.columns.forEach((column, i) => {
      // Delete only on a table whose records can be deleted.
      if (column.key === DELETE_COLUMN) {
        if (!target.deletable)
          problems.push({ path: `tables.${key}.columns.${i}`, message: "This table's rows can't be deleted from it." });
        return;
      }
      if (target.source && !controlColumns.has(column.key) && !target.code.includes(column.key) && !fieldDef(target.source, column.key))
        problems.push({ path: `tables.${key}.columns.${i}`, message: `Unknown field "${column.key}".` });
    });
    const keys = table.columns.map((column) => column.key);
    if (new Set(keys).size !== keys.length) problems.push({ path: `tables.${key}`, message: "A column is listed twice." });
    // Locked columns aren't required in a saved set: the table always shows
    // them (withLocked), so a set saved before a column was locked still saves.
    for (const field of target.source ? fieldRegistry[target.source].fields.filter((f) => f.required) : [])
      if (!keys.includes(field.key))
        problems.push({ path: `tables.${key}`, message: `${field.label} can't be hidden.` });
  }
  // Table filters: a known table; an added filter names a
  // filterable field of its source; each id once.
  for (const [key, items] of Object.entries(doc.tableFilters ?? {})) {
    const target = layoutTables[key];
    if (!target) {
      problems.push({ path: `tableFilters.${key}`, message: `Unknown table "${key}".` });
      continue;
    }
    const ids = items.map((item) => item.id);
    if (new Set(ids).size !== ids.length) problems.push({ path: `tableFilters.${key}`, message: "A filter is listed twice." });
    items.forEach((item, i) => {
      if (item.field === undefined) return;
      if (!target.source || !fieldDef(target.source, item.field)?.filterable)
        problems.push({ path: `tableFilters.${key}.${i}.field`, message: `Can't filter this table on "${item.field}".` });
    });
  }
  for (const [key, boxes] of Object.entries(doc.fieldBoxes)) {
    const source = recordSource && recordPages[pageKey].fieldCards.includes(key)
      ? recordSource : settingsFieldCards[pageKey]?.includes(key) ? "settings-fields" : null;
    if (!source) {
      problems.push({ path: `fieldBoxes.${key}`, message: `Unknown field card "${key}".` });
      continue;
    }
    checkBoxGrid(boxes, `fieldBoxes.${key}`, problems);
    checkBoxes(boxes.boxes, source, `fieldBoxes.${key}.boxes`, problems, recordSource);
    // A required field's box can be hidden or deleted too; the
    // record keeps its value and the New form still asks for it.
  }
  // Heading and row-item colors stay readable.
  for (const [key, header] of Object.entries(doc.headers ?? {}))
    if (!styleContrastOk(header.style))
      problems.push({ path: `headers.${key}.style`, message: "Text and background colors are too close." });
  for (const [key, text] of Object.entries(doc.texts ?? {}))
    if (!styleContrastOk(text.style))
      problems.push({ path: `texts.${key}.style`, message: "Text and background colors are too close." });
  for (const [key, row] of Object.entries(doc.rows ?? {})) {
    if (!styleContrastOk(row.style))
      problems.push({ path: `rows.${key}.style`, message: "Text and background colors are too close." });
    for (const [id, item] of Object.entries(row.items ?? {}))
      if (!styleContrastOk(item.style))
        problems.push({ path: `rows.${key}.items.${id}.style`, message: "Text and background colors are too close." });
    if (row.order && new Set(row.order).size !== row.order.length)
      problems.push({ path: `rows.${key}.order`, message: "An item is listed twice." });
  }
  return problems;
}

// Filter operators per field type.
export function operatorsFor(type: string): FilterOperator[] {
  switch (type) {
    case "date":
    case "datetime":
      return ["before", "after", "within_days", "is_empty"];
    case "number":
    case "money":
      return ["is", "is_not", "before", "after", "is_empty"];
    case "person":
      return ["is", "is_not", "is_me", "is_empty"];
    case "status":
    case "boolean":
      return ["is", "is_not", "is_empty"];
    default:
      return ["is", "is_not", "contains", "is_empty"];
  }
}

export const isLayoutSource = isSourceKey;
