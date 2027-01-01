import { z } from "zod";
import { RUN_OF_SHOW_MAX, runOfShowRowSchema } from "./beo";
import { draftValueKeys, placeholderKey, type DraftValueKey } from "./proposal-drafts";
import { cleanRich } from "./rich-text";
import { id } from "./schema-primitives";
import { documentLayoutSchema } from "./section-layout";

// Structured document templates. Proposals and BEOs made in Flowbase
// are built from an ordered list of typed blocks (locked client text, fields
// bound to the event, priced sections, The Team, a custom-section slot, photos,
// the estimated breakdown, page breaks) and style settings. The Admin keeps the
// company templates; editing makes a draft, Publish makes it the live version,
// and a proposal version keeps the template version it was made from. Anyone
// who writes proposals may keep personal proposal templates, copies of a
// company one whose style follows it.

export const documentTypes = ["proposal", "beo", "invoice"] as const;
export type DocumentType = (typeof documentTypes)[number];
export const documentTypeLabels: Record<DocumentType, string> = { proposal: "Proposal", beo: "BEO", invoice: "Invoice" };

export const pricedSections = ["catering_quote", "drinks", "staffing", "rentals", "fees"] as const;
export type PricedSection = (typeof pricedSections)[number];
export const pricedSectionLabels: Record<PricedSection, string> = {
  catering_quote: "Catering quote",
  drinks: "Drinks",
  staffing: "Staffing",
  rentals: "Rentals",
  fees: "Fees",
};

// The parts of a BEO's event that are never priced, each a section of its own.
export const eventParts = ["pull_lists", "layout", "details", "notes", "run_of_show", "rental_division", "cleanup"] as const;
export type EventPart = (typeof eventParts)[number];
export const eventPartNames: Record<EventPart, string> = {
  pull_lists: "Pull List",
  layout: "Layout",
  notes: "Additional Notes",
  details: "More Event Details",
  run_of_show: "Run of the Show",
  rental_division: "Rental Division List",
  cleanup: "Cleanup Checklist",
};

export const blockKinds = ["locked", "fields", "priced", "event", "team", "custom", "photos", "breakdown", "page_break"] as const;
export type BlockKind = (typeof blockKinds)[number];
export const blockKindLabels: Record<BlockKind, string> = {
  locked: "Locked text",
  fields: "Fields",
  priced: "Priced section",
  event: "Section from the event",
  team: "The Team",
  custom: "Custom slot",
  photos: "Photos",
  breakdown: "Estimated breakdown",
  page_break: "Page break",
};

// A block's kind is named for the document it is in. A proposal's
// priced block is a "Priced section"; a BEO or an invoice has no prices of its
// own, so there the same block is a "Section from the event", named for the
// part of the event it shows. Wording only: nothing stored changes.
export const EVENT_SECTION_LABEL = blockKindLabels.event;
export const eventPartLabels: Record<PricedSection, string> = {
  catering_quote: "Food",
  drinks: "Drinks",
  staffing: "Staff",
  rentals: "Setup and Decor List",
  fees: "Fees",
};
export const blockKindLabelFor = (kind: BlockKind, documentType: DocumentType): string =>
  kind === "priced" && documentType !== "proposal" ? EVENT_SECTION_LABEL : blockKindLabels[kind];
// What a priced block's Section setting offers, in the template's words.
export const pricedSectionLabelsFor = (documentType: DocumentType): Record<PricedSection, string> =>
  documentType === "proposal" ? pricedSectionLabels : eventPartLabels;

// --- Field tokens ---------------------------------------------------------------

// The event values a template can show: the generator's keys (shared/proposal-drafts.ts),
// so the old .docx generator and this model agree.
// Plus the salesperson's profile details, for the page header, and
// the same details of the person who generates the version (Your fields).
export const yourKeys = ["yourName", "yourTitle", "yourEmail", "yourPhone"] as const;
export const profileKeys = ["salespersonTitle", "salespersonEmail", "salespersonPhone", ...yourKeys] as const;
export type FieldKey = DraftValueKey | (typeof profileKeys)[number];
export const fieldKeys = [...draftValueKeys, ...profileKeys] as const;
export const fieldLabels: Record<FieldKey, string> = {
  eventTitle: "Event title",
  clientName: "Client",
  phone: "Phone",
  email: "Email",
  location: "Location",
  guestCount: "# of Guests",
  date: "Date",
  duration: "Duration",
  startTime: "Start time",
  endTime: "End time",
  time: "Time",
  eventType: "Event type",
  budget: "Budget",
  salesperson: "Salesperson",
  salespersonTitle: "Salesperson's title",
  salespersonEmail: "Salesperson's email",
  salespersonPhone: "Salesperson's phone",
  yourName: "Your name",
  yourTitle: "Your title",
  yourEmail: "Your email",
  yourPhone: "Your phone",
};

// {guestCount}, {# of Guests}, {event date}: a key, or a wording the generator
// knows (placeholderKey). Braces only; [square brackets] stay the Word
// generator's placeholders.
export const TOKEN = /\{([^{}\n]{1,80})\}/g;
export const tokenKey = (label: string): FieldKey | undefined =>
  (fieldKeys as readonly string[]).includes(label.trim()) ? (label.trim() as FieldKey) : placeholderKey(label);
export const tokenOf = (key: FieldKey) => `{${key}}`;

// The labels written inside braces in a text, as written.
export const tokensIn = (text: string) => Array.from(text.matchAll(TOKEN), (match) => match[1]);

// Fills each known token with its value; a token with no value prints nothing.
export const fillTokens = (text: string, values: Partial<Record<FieldKey, string>>) =>
  text.replace(TOKEN, (whole, label: string) => {
    const key = tokenKey(label);
    return key ? (values[key] ?? "").trim() : whole;
  });

// A text cut into its tokens and what is between them.
export function tokenPieces(text: string): { text: string; token: boolean }[] {
  const pieces: { text: string; token: boolean }[] = [];
  let from = 0;
  for (const match of text.matchAll(TOKEN)) {
    if (!tokenKey(match[1])) continue;
    if (match.index > from) pieces.push({ text: text.slice(from, match.index), token: false });
    pieces.push({ text: match[0], token: true });
    from = match.index + match[0].length;
  }
  return from < text.length || !pieces.length ? [...pieces, { text: text.slice(from), token: false }] : pieces;
}

// --- Rich text -------------------------------------------------------------------

// TipTap JSON (the editor's schema), kept to the blocks and styles the editors
// offer (rich-text.ts).
export type RichNode = { type: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: RichNode[] };
const richNode: z.ZodType<RichNode> = z.lazy(() =>
  z.object({
    type: z.string().min(1).max(40),
    text: z.string().max(20_000).optional(),
    attrs: z.record(z.string(), z.unknown()).optional(),
    marks: z.array(z.object({ type: z.string().min(1).max(40), attrs: z.record(z.string(), z.unknown()).optional() })).max(20).optional(),
    content: z.array(richNode).max(2000).optional(),
  }),
);
export const richDocSchema = z.object({ type: z.literal("doc"), content: z.array(richNode).max(2000).default([]) }).overwrite(cleanRich);
export type RichDoc = z.infer<typeof richDocSchema>;

export const richText = (node: { text?: string; content?: RichNode[] }): string =>
  (node.text ?? "") + (node.content ?? []).map(richText).join(node.content?.some((child) => child.type !== "text" && child.type !== "hardBreak") ? "\n" : "");

// Builders for seeded and test documents.
type Run = string | { text: string; bold?: boolean; italic?: boolean; underline?: boolean };
const runs = (parts: Run[]): RichNode[] =>
  parts.filter((part) => (typeof part === "string" ? part : part.text)).map((part) => {
    if (typeof part === "string") return { type: "text", text: part };
    const marks = [part.bold && { type: "bold" }, part.italic && { type: "italic" }, part.underline && { type: "underline" }].filter(Boolean) as { type: string }[];
    return { type: "text", text: part.text, ...(marks.length && { marks }) };
  });
export const rich = {
  doc: (...content: RichNode[]): RichDoc => ({ type: "doc", content }),
  p: (...parts: Run[]): RichNode => ({ type: "paragraph", content: runs(parts) }),
  right: (...parts: Run[]): RichNode => ({ type: "paragraph", attrs: { textAlign: "right" }, content: runs(parts) }),
  h: (level: 1 | 2 | 3, text: string, align?: "center"): RichNode => ({ type: "heading", attrs: { level, ...(align && { textAlign: align }) }, content: runs([text]) }),
  bullets: (...items: Run[][]): RichNode => ({ type: "bulletList", content: items.map((item) => ({ type: "listItem", content: [{ type: "paragraph", content: runs(item) }] })) }),
};

// --- Blocks ------------------------------------------------------------------------

const blockId = z.string().trim().min(1).max(100);
const heading = z.string().trim().max(120);

// The unknown tokens in a rich document, for the field messages.
export function unknownTokens(doc: RichDoc) {
  const found: string[] = [];
  const walk = (node: RichNode) => {
    if (node.text) for (const label of tokensIn(node.text)) if (!tokenKey(label)) found.push(label);
    node.content?.forEach(walk);
  };
  doc.content.forEach(walk);
  return found;
}

const lockedBlock = z.object({
  id: blockId,
  kind: z.literal("locked"),
  // The name in the builder and the editor's Sections list.
  name: heading.default(""),
  content: richDocSchema,
  // Printed at the top of every page (right aligned, small) instead of in the
  // body; on a BEO at the top of page 1 only.
  repeat: z.boolean().default(false),
  // Ends with the client's and the company's signature and date
  // lines (the contract), kept on one page with the last paragraph.
  signatureLines: z.boolean().optional(),
}).superRefine((block, ctx) => {
  for (const label of unknownTokens(block.content))
    ctx.addIssue({ code: "custom", path: ["content"], message: `Unknown field {${label}}. Use Insert field to pick one.` });
});

export const fieldsBlockFields = ["clientName", "phone", "email", "location", "guestCount", "date", "duration", "eventTitle", "eventType", "time", "budget"] as const satisfies readonly FieldKey[];
const fieldsBlock = z.object({
  id: blockId,
  kind: z.literal("fields"),
  name: heading.default(""),
  fields: z.array(z.enum(fieldsBlockFields)).max(fieldsBlockFields.length)
    .refine((list) => new Set(list).size === list.length, "Each field can be listed once."),
  // A gap is printed after these fields (Client, Phone, Email | Location, …).
  groupBreaks: z.array(z.enum(fieldsBlockFields)).max(fieldsBlockFields.length).default([]),
  schedule: z.boolean().default(false),
});

const pricedBlock = z.object({
  id: blockId,
  kind: z.literal("priced"),
  section: z.enum(pricedSections, { message: `A priced section is one of ${pricedSections.join(", ")}.` }),
  heading,
  // Optional sections (off by default) print only when they have lines.
  optional: z.boolean().default(false),
  // Headings the import also recognises for it (FOOD, MENU…).
  aliases: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
});

// A part of a BEO that comes from its event and has no price.
const eventBlock = z.object({
  id: blockId, kind: z.literal("event"), part: z.enum(eventParts), heading,
  // The lines a new BEO's Run of the Show starts with.
  rows: z.array(runOfShowRowSchema).max(RUN_OF_SHOW_MAX).optional(),
});

const teamBlock = z.object({ id: blockId, kind: z.literal("team"), heading: heading.default("THE TEAM") });
const customBlock = z.object({ id: blockId, kind: z.literal("custom"), name: heading.default("Custom sections") });
const photosBlock = z.object({
  id: blockId,
  kind: z.literal("photos"),
  heading: heading.default("PHOTOS"),
  maxPhotos: z.number().int().min(1).max(60).default(12),
  perRow: z.number().int().min(1).max(4).default(2),
});

export const adjustmentTypes = ["fee", "discount", "tax"] as const;
export const adjustmentSchema = z.object({
  id: blockId,
  label: z.string().trim().min(1, "Every fee, discount or tax needs a name.").max(100),
  type: z.enum(adjustmentTypes),
  mode: z.enum(["percent", "fixed"]),
  // Percent (0–100) or cents, by mode.
  amount: z.number().nonnegative().max(100_000_000_00),
  // "all", or the sections it is worked out on.
  appliesTo: z.union([z.literal("all"), z.array(z.enum(pricedSections)).min(1).max(pricedSections.length)]),
}).refine((row) => row.mode !== "percent" || row.amount <= 100, { message: "A percentage is 0 to 100.", path: ["amount"] });
export type Adjustment = z.infer<typeof adjustmentSchema>;
const breakdownBlock = z.object({
  id: blockId,
  kind: z.literal("breakdown"),
  heading: heading.default("ESTIMATED BREAKDOWN"),
  adjustments: z.array(adjustmentSchema).max(20).default([]),
});
const pageBreakBlock = z.object({ id: blockId, kind: z.literal("page_break") });

export const templateBlockSchema = z.discriminatedUnion("kind", [
  lockedBlock, fieldsBlock, pricedBlock, eventBlock, teamBlock, customBlock, photosBlock, breakdownBlock, pageBreakBlock,
], { error: (issue) => (issue.code === "invalid_union" ? `A block is one of ${blockKinds.join(", ")}.` : undefined) });
export type TemplateBlock = z.infer<typeof templateBlockSchema>;
export type TemplateBlockInput = z.input<typeof templateBlockSchema>;
export type BlockOf<K extends BlockKind> = Extract<TemplateBlock, { kind: K }>;

// --- Style -------------------------------------------------------------------------

export const templateFonts = ["Playfair Display", "Times New Roman", "Helvetica"] as const;
export type TemplateFont = (typeof templateFonts)[number];
// How a proposal's Catering quote prints its menu: the house
// format's centred dish list under one price line, or the dishes under their
// course headings. A proposal template saved before there was a choice has
// none and prints exactly as it did then; the builder saves "grouped" for it.
export const menuLayouts = ["centred", "grouped"] as const;
export type MenuLayout = (typeof menuLayouts)[number];
export const menuLayoutLabels: Record<MenuLayout, string> = { centred: "Centred list", grouped: "Grouped by course" };
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "A colour is #rrggbb.");
// Pictures are Documents attachments the Admin uploaded (ADR-27: none in the repo).
const picture = z.object({ attachmentId: id, fileName: z.string().max(300).default("") });
// The colors of a document printed with a band across its pages, its section
// headings in bands, and light tags and table heads. A template saved without them
// prints in the plain look.
export const templateColorsSchema = z.object({
  header: hex.default("#1f3a2e"),
  heading: hex.default("#2f6f55"),
  tint: hex.default("#e6f1ea"),
  // What someone has to act on: an open position, an allergy.
  alert: hex.default("#9b2c1d"),
});
export type TemplateColors = z.infer<typeof templateColorsSchema>;
export const templateStyleSchema = z.object({
  bodyFont: z.enum(templateFonts).default("Playfair Display"),
  headingFont: z.enum(templateFonts).default("Playfair Display"),
  // Body text and headings.
  accent: hex.default("#000000"),
  // Sub-heading highlight (pink in the base template).
  highlight: hex.default("#f6d6d6"),
  // Table category rows and total rows.
  categoryFill: hex.default("#fdf1cf"),
  totalFill: hex.default("#fbe39c"),
  logo: picture.nullable().default(null),
  watermark: picture.nullable().default(null),
  watermarkOpacity: z.number().min(0.02).max(1).default(0.28),
  // Proposals only; unset on templates saved before the choice.
  menuLayout: z.enum(menuLayouts).optional(),
  // BEOs only; unset, the plain look.
  colors: templateColorsSchema.optional(),
  // Page margins in inches.
  margins: z.object({
    top: z.number().min(0.2).max(2).default(0.5),
    side: z.number().min(0.2).max(2).default(0.9),
    bottom: z.number().min(0.2).max(2).default(0.55),
  }).default({ top: 0.5, side: 0.9, bottom: 0.55 }),
});
export type TemplateStyle = z.infer<typeof templateStyleSchema>;
export const defaultStyle = (): TemplateStyle => templateStyleSchema.parse({});

// --- Template content ------------------------------------------------------------

export const templateContentSchema = z.object({
  blocks: z.array(templateBlockSchema).min(1, "A template needs at least one block.").max(100),
  style: templateStyleSchema.default(defaultStyle),
  // Where its sections stand; unset, one under the other.
  layout: documentLayoutSchema.optional(),
}).superRefine((content, ctx) => {
  const seen = new Set<string>();
  content.blocks.forEach((block, index) => {
    if (seen.has(block.id)) ctx.addIssue({ code: "custom", path: ["blocks", index, "id"], message: "Each block needs its own id." });
    seen.add(block.id);
  });
  if (content.blocks.filter((block) => block.kind === "custom").length > 1)
    ctx.addIssue({ code: "custom", path: ["blocks"], message: "A template has at most one Custom slot." });
});
export type TemplateContent = z.infer<typeof templateContentSchema>;
export type TemplateContentInput = z.input<typeof templateContentSchema>;

export const templateNameSchema = z.string().trim().min(1, "Name the template.").max(120);

// POST /api/document-templates
export const templateCreateSchema = z.object({
  name: templateNameSchema,
  documentType: z.enum(documentTypes),
  // Copy another template's draft; else the base default for the type.
  copyFrom: id.optional(),
}).strict();
export type TemplateCreateInput = z.input<typeof templateCreateSchema>;

// PUT /api/document-templates/:id (the draft)
export const templateDraftSchema = z.object({
  name: templateNameSchema,
  content: templateContentSchema,
  // The draft as last read, for a stale save.
  updatedAt: z.string().datetime({ offset: true }).optional(),
}).strict();
export type TemplateDraftInput = z.input<typeof templateDraftSchema>;

export const templateVersionSchema = z.object({
  id,
  number: z.number().int().positive(),
  publishedAt: z.string(),
  publishedBy: z.string().nullable(),
  // How many proposal or BEO versions were made from it.
  usedBy: z.number().int().nonnegative(),
});
export type TemplateVersion = z.infer<typeof templateVersionSchema>;

// A personal template's owner (null: a company template), and the company
// template whose style a personal copy follows.
const templateOwnerSchema = z.object({ id, name: z.string() }).nullable();
const templateSourceSchema = z.object({ id, name: z.string() }).nullable();

export const documentTemplateSchema = z.object({
  id,
  name: z.string(),
  documentType: z.enum(documentTypes),
  isDefault: z.boolean(),
  owner: templateOwnerSchema.default(null),
  // A personal copy's style isn't editable: it follows this template.
  styleFrom: templateSourceSchema.default(null),
  // Whether the viewer may change it (the Admin reads others' personal ones).
  canEdit: z.boolean().default(true),
  // The draft being edited (the live version's content until edited).
  draft: templateContentSchema,
  // The draft differs from the live version.
  unpublished: z.boolean(),
  liveVersion: templateVersionSchema.nullable(),
  versions: z.array(templateVersionSchema),
  updatedAt: z.string(),
  // Short-lived links to the draft's logo and watermark, by attachment id.
  pictures: z.record(z.string(), z.string()).default({}),
});
export type DocumentTemplate = z.infer<typeof documentTemplateSchema>;

export const templateSummarySchema = z.object({
  id,
  name: z.string(),
  documentType: z.enum(documentTypes),
  isDefault: z.boolean(),
  owner: templateOwnerSchema.default(null),
  styleFrom: templateSourceSchema.default(null),
  // The event types whose new BEOs start from it (a company BEO template), by the
  // type's id. An event of any other type starts from the default.
  eventTypeIds: z.array(id).default([]),
  liveNumber: z.number().int().nullable(),
  unpublished: z.boolean(),
});
export type TemplateSummary = z.infer<typeof templateSummarySchema>;

// POST /api/document-templates/:id/copy (Make My Copy of a company proposal
// template, or a duplicate of one's own) and /mine (a personal one from scratch).
export const templateCopySchema = z.object({ name: templateNameSchema }).strict();
export type TemplateCopyInput = z.input<typeof templateCopySchema>;

// PUT /api/document-templates/:id/event-types: the event types whose new BEOs start
// from this one. A type that had another template has this one from now on. Answers
// with the list of templates.
export const templateEventTypesSchema = z.object({ eventTypeIds: z.array(id).max(200) }).strict();
export type TemplateEventTypesInput = z.input<typeof templateEventTypesSchema>;

// GET /api/proposals/:id/structured/templates: what New from template may start
// from, the company default first, then the other published company proposal
// templates, then the person's own.
export const proposalTemplateChoiceSchema = z.object({
  id,
  name: z.string(),
  group: z.enum(["default", "company", "mine"]),
});
export type ProposalTemplateChoice = z.infer<typeof proposalTemplateChoiceSchema>;

// A published version's content, as a structured proposal reads it.
export const publishedTemplateSchema = z.object({
  id,
  templateId: id,
  name: z.string(),
  documentType: z.enum(documentTypes),
  number: z.number().int().positive(),
  content: templateContentSchema,
});
export type PublishedTemplate = z.infer<typeof publishedTemplateSchema>;

// GET /api/events/:id/beo/templates: the templates its BEO can have, and the one a
// new BEO of the event starts from (its event type's, else the default).
export const beoTemplateChoicesSchema = z.object({
  templates: z.array(z.object({ id, name: z.string() })),
  startsFrom: id.nullable(),
});
export type BeoTemplateChoices = z.infer<typeof beoTemplateChoicesSchema>;
// GET /api/events/:id/beo/templates/:templateId: one of them as published, with
// short-lived links to its own pictures.
export const beoTemplateSchema = z.object({ template: publishedTemplateSchema, pictures: z.record(z.string(), z.string()) });
export type BeoTemplate = z.infer<typeof beoTemplateSchema>;
// POST /api/events/:id/beo: another template than the one the event's type has.
export const beoCreateSchema = z.object({ templateId: id.optional() }).strict();
export type BeoCreateInput = z.input<typeof beoCreateSchema>;

// --- Seeded base defaults ------------------------------------------------------
// Invented placeholder wording the Admin replaces (ADR-27: no real wording,
// names or images in the repository).

export const BASE_PROPOSAL_NAME = "Base default proposal";
export const BASE_BEO_NAME = "Base default BEO";
export const WEDDING_BEO_NAME = "Wedding BEO";
// The event type whose new BEOs start from it, where there is one of this name.
export const WEDDING_EVENT_TYPE = "Wedding";

// The house layout. A cover page (logo banner, title, event
// details, schedule); About Our Company and The Team; the Catering quote as a
// Centred list, then Drinks; Staffing and Rentals from a new page, then Custom
// sections and Photos; the Estimated breakdown and the Contract, each from a
// new page, the Contract ending with signature lines. Sections that can be
// empty print only when filled, and a page break with nothing before or after
// it is skipped. A migration wrote this to an unedited live template's
// draft, keeping its style and its About, Team and Contract wording.
export function baseProposalContent(): TemplateContent {
  return templateContentSchema.parse({
    style: { menuLayout: "centred" },
    blocks: [
      {
        id: "header", kind: "locked", name: "Header", repeat: true,
        content: rich.doc(
          rich.right({ text: "{salesperson} {salespersonTitle}", bold: true }),
          rich.right({ text: "{salespersonEmail}", bold: true }),
          rich.right({ text: "{salespersonPhone}", bold: true }),
        ),
      },
      {
        id: "fields", kind: "fields", name: "Event details",
        fields: ["clientName", "phone", "email", "location", "guestCount", "date", "duration"],
        groupBreaks: ["email"],
        schedule: true,
      },
      { id: "break-cover", kind: "page_break" },
      {
        id: "about", kind: "locked", name: "About Our Company",
        content: rich.doc(
          rich.h(2, "ABOUT OUR COMPANY", "center"),
          rich.p("Replace this with a few sentences about the business: who you are, how long you have been catering, and what makes an event with you special."),
        ),
      },
      { id: "team", kind: "team", heading: "THE TEAM" },
      { id: "break-team", kind: "page_break" },
      { id: "catering", kind: "priced", section: "catering_quote", heading: "CATERING QUOTE", aliases: ["FOOD", "MENU"] },
      { id: "drinks", kind: "priced", section: "drinks", heading: "DRINKS", optional: true },
      { id: "break-menu", kind: "page_break" },
      { id: "staffing", kind: "priced", section: "staffing", heading: "STAFFING", optional: true },
      { id: "rentals", kind: "priced", section: "rentals", heading: "RENTALS", aliases: ["SET UP", "RENTALS"], optional: true },
      { id: "custom", kind: "custom", name: "Custom sections" },
      { id: "photos", kind: "photos", heading: "PHOTOS", maxPhotos: 12, perRow: 2 },
      { id: "break-breakdown", kind: "page_break" },
      {
        id: "breakdown", kind: "breakdown", heading: "ESTIMATED BREAKDOWN",
        adjustments: [
          { id: "service-fee", label: "Service fee", type: "fee", mode: "percent", amount: 20, appliesTo: "all" },
          { id: "sales-tax", label: "Sales tax", type: "tax", mode: "percent", amount: 6, appliesTo: "all" },
          { id: "meal-tax", label: "Meal tax", type: "tax", mode: "percent", amount: 4, appliesTo: ["catering_quote", "drinks", "staffing"] },
        ],
      },
      { id: "break-contract", kind: "page_break" },
      {
        id: "contract", kind: "locked", name: "Contract", signatureLines: true,
        content: rich.doc(
          rich.h(2, "CONTRACT", "center"),
          rich.p("This agreement is between the caterer and {clientName} for {eventTitle} on {date} at {location} for {guestCount} guests."),
          rich.p("Replace this with your terms: deposit, final guest count deadline, cancellation and payment schedule."),
        ),
      },
    ],
  });
}

// The team reads the whole event on page 1 (Food beside Schedule, Drinks beside
// Staff), packs from page 2 and sets up from page 3. When page 1 is too full, Staff
// leaves it first and Schedule second. A migration wrote this to an unedited company
// template's draft, keeping its pictures, fonts, margins and added blocks.
export function baseBeoContent(): TemplateContent {
  return templateContentSchema.parse({
    style: {
      bodyFont: "Helvetica", headingFont: "Helvetica", accent: "#1b211e", colors: {},
      margins: { top: 0.4, side: 0.46, bottom: 0.4 },
    },
    layout: {
      sections: {
        menu: { width: "half", share: "left" }, timeline: { width: "half" }, drinks: { width: "half", share: "left" }, staff: { width: "half" },
        "pull-list": { newPage: "soft" }, layout: { split: false }, setup: { newPage: "soft" },
      },
      leaving: ["staff", "timeline"],
    },
    blocks: [
      {
        id: "header", kind: "locked", name: "Booking Manager", repeat: true,
        content: rich.doc(rich.right({ text: "Booking Manager", bold: true }), rich.right("{salesperson}"), rich.right("{salespersonPhone}"), rich.right("{salespersonEmail}")),
      },
      { id: "summary", kind: "fields", name: "Event Summary", fields: ["clientName", "phone", "location", "guestCount", "date", "time"], schedule: false },
      { id: "menu", kind: "priced", section: "catering_quote", heading: "Food", aliases: ["FOOD", "MENU"] },
      { id: "timeline", kind: "fields", name: "Schedule", fields: [], schedule: true },
      { id: "drinks", kind: "priced", section: "drinks", heading: "Drinks" },
      { id: "staff", kind: "priced", section: "staffing", heading: "Staff" },
      { id: "pull-list", kind: "event", part: "pull_lists", heading: "Pull List" },
      { id: "layout", kind: "event", part: "layout", heading: "Layout" },
      { id: "setup", kind: "priced", section: "rentals", heading: "Setup and Decor List", aliases: ["SET UP", "SETUP / DECOR", "DECOR"] },
      { id: "photos", kind: "photos", heading: "Photos of the Space", maxPhotos: 12, perRow: 3 },
      { id: "details", kind: "event", part: "details", heading: "More Event Details" },
      { id: "notes", kind: "event", part: "notes", heading: "Additional Notes" },
      { id: "custom", kind: "custom", name: "Custom sections" },
      { id: "cleanup", kind: "event", part: "cleanup", heading: "Cleanup Checklist" },
    ],
  });
}

// A wedding's program in its usual order. The times are the couple's own.
const weddingProgram = [
  "Guests Seated", "Processional", "Ceremony", "Photos of the Couple", "Cocktail Hour", "Grand Entrance", "First Dance",
  "Toasts", "Dinner Served", "Parent Dances", "Cake Cutting", "Open Dancing", "Last Song", "Send-Off",
];
// The base BEO with the program at the top of the packing pages, and who brings what
// under the Pull List. A migration wrote this for workspaces that had templates, made
// from their own default BEO template.
export function weddingBeoContent(): TemplateContent {
  const base = baseBeoContent();
  return templateContentSchema.parse({
    ...base,
    layout: { ...base.layout, sections: { ...base.layout?.sections, "run-of-show": { newPage: "soft" }, "pull-list": { newPage: "off" } } },
    blocks: base.blocks.flatMap((block): TemplateBlockInput[] => (block.id === "pull-list" ? [
      { id: "run-of-show", kind: "event", part: "run_of_show", heading: eventPartNames.run_of_show, rows: weddingProgram.map((cue, at) => ({ id: `line-${at + 1}`, cue })) },
      block,
      { id: "rental-division", kind: "event", part: "rental_division", heading: eventPartNames.rental_division },
    ] : [block])),
  });
}

// A BEO in plain black text, one section under the other: how a copy kept on a
// device from before BEOs had their own document is drawn.
export function plainBeoContent(): TemplateContent {
  return templateContentSchema.parse({
    blocks: [
      { id: "summary", kind: "fields", name: "Event summary", fields: ["eventTitle", "clientName", "phone", "location", "guestCount", "date", "time"], schedule: false },
      { id: "menu", kind: "priced", section: "catering_quote", heading: "MENU", aliases: ["FOOD"] },
      { id: "drinks", kind: "priced", section: "drinks", heading: "DRINKS" },
      { id: "staff", kind: "priced", section: "staffing", heading: "STAFF" },
      { id: "timeline", kind: "fields", name: "Timeline", fields: [], schedule: true },
      { id: "setup", kind: "priced", section: "rentals", heading: "SETUP / DECOR", aliases: ["SET UP", "DECOR"] },
      { id: "custom", kind: "custom", name: "Custom sections" },
      { id: "photos", kind: "photos", heading: "PHOTOS", maxPhotos: 12, perRow: 3 },
    ],
  });
}

export function baseInvoiceContent(): TemplateContent {
  return templateContentSchema.parse({
    style: { bodyFont: "Helvetica", headingFont: "Helvetica" },
    blocks: [
      { id: "invoice-heading", kind: "locked", name: "Invoice heading", content: rich.doc(rich.h(1, "INVOICE")) },
      { id: "invoice-details", kind: "fields", name: "Bill to", fields: ["clientName", "email", "eventTitle", "date"], schedule: false },
      ...pricedSections.map((section) => ({ id: section, kind: "priced", section, heading: pricedSectionLabels[section], optional: true })),
      { id: "invoice-custom", kind: "custom", name: "Other lines" },
      { id: "invoice-total", kind: "breakdown", heading: "Total", adjustments: [] },
    ],
  });
}

export const baseContent = (type: DocumentType) => (type === "invoice" ? baseInvoiceContent() : type === "proposal" ? baseProposalContent() : baseBeoContent());

// A fresh block of a kind, for the builder's Add block.
export function newBlock(kind: BlockKind, blockIdValue: string): TemplateBlock {
  const made: Record<BlockKind, TemplateBlockInput> = {
    locked: { id: blockIdValue, kind: "locked", name: "Locked text", content: rich.doc(rich.p("New text")) },
    fields: { id: blockIdValue, kind: "fields", name: "Fields", fields: ["clientName", "date"], schedule: false },
    priced: { id: blockIdValue, kind: "priced", section: "fees", heading: "FEES", optional: true },
    event: { id: blockIdValue, kind: "event", part: "notes", heading: eventPartNames.notes },
    team: { id: blockIdValue, kind: "team" },
    custom: { id: blockIdValue, kind: "custom" },
    photos: { id: blockIdValue, kind: "photos" },
    breakdown: { id: blockIdValue, kind: "breakdown" },
    page_break: { id: blockIdValue, kind: "page_break" },
  };
  return templateBlockSchema.parse(made[kind]);
}

// The name a block shows in lists.
export function blockTitle(block: TemplateBlock): string {
  switch (block.kind) {
    case "locked": case "fields": case "custom": return block.name || blockKindLabels[block.kind];
    case "priced": return block.heading || pricedSectionLabels[block.section];
    case "event": return block.heading || eventPartNames[block.part];
    case "team": case "photos": case "breakdown": return block.heading || blockKindLabels[block.kind];
    case "page_break": return blockKindLabels.page_break;
  }
}

// Two contents are the same (the draft is published as is).
export const sameContent = (a: TemplateContent, b: TemplateContent) => JSON.stringify(a) === JSON.stringify(b);
