import { packageCents, packageLabel } from "./food-packages";
import type { JSONContent } from "@tiptap/core";
import {
  blockTitle,
  eventPartNames,
  fillTokens,
  pricedSectionLabels,
  tokenPieces,
  type BlockOf,
  type FieldKey,
  type PricedSection,
  type PublishedTemplate,
  type RichDoc,
  type TemplateBlock,
  type TemplateStyle,
} from "./document-template";
import { breakdownRows, cateringCents, customSectionCents, drinkGroups, drinksTotalCents, pricedCustomLines, type CustomSection, type DrinkPackageCopy, type StructuredDocument } from "./structured-document";
import {
  beoCustomEmpty, beoKitchenNotes, beoPrintedSections, beoSectionId, beoSectionList, beoSectionPrints, beoWhen, isOptionalSection, onlyLabels, restrictionsInFood, type BeoSectionEntry, type BeoSectionKey,
} from "./beo-document";
import { BeoLook, LOOK, paletteOf } from "./beo-look";
import { recordsOf } from "./beo-servings";
import { beoContentBlocks, restrictionBlocks } from "./beo-model";
import { restrictionText } from "./guest-restrictions";
import { beoLineKey, drinkLineKeys } from "./structured-beo";
import { formatCents } from "./proposal-pricing";
import { flowSections, marksLines, type DrawnSection, type LineLook } from "./section-flow";
import { emptyLayout, inPairsOf, placesSections, withPlace, type DocumentLayout } from "./section-layout";
import { tiptapToModel } from "./tiptap-doc";
import {
  cell,
  paragraph,
  text,
  type DocBlock,
  type DocCell,
  type DocImage,
  type DocInline,
  type DocModel,
  type DocParagraph,
  type DocRun,
  type DocTable,
  plainText,
} from "./doc-model";
import { counted, plural } from "./plural";
import { formatBusinessWeekdayDate } from "./time";

// The client output of a structured proposal. One pure function turns
// a template version and a filled document into the shared document model,
// and the preview, the PDF and the Word file are all made from that
// model, so the three agree. Same input, same output: a sent version renders
// again exactly as sent.

export type RenderImages = {
  logo?: DocImage | null;
  watermark?: DocImage | null;
  // By the document photo's id (a BEO's area photo by its own).
  photos?: ReadonlyMap<string, DocImage>;
  // The pictures put between lines that come from the event, by their attachment.
  inserts?: ReadonlyMap<string, DocImage>;
};
export type RenderInput = {
  template: Pick<PublishedTemplate, "content">;
  document: StructuredDocument;
  // The event's values to print (the document's saved values for a saved version).
  values: Partial<Record<string, string>>;
  title: string;
  guestCount: number | null;
  salesperson?: { name: string; title: string; email: string; phone: string } | null;
  // Whoever generates the version: the Your fields.
  you?: { name: string; title: string; email: string; phone: string } | null;
  images?: RenderImages;
  // The house format without its prices: no price line, formula or
  // dollar amount in the menu or drinks (names and drink lists still print).
  // Nothing in the app sets it yet.
  hidePrices?: boolean;
  // When this copy is made, at the foot of every page: a printout that is out of
  // date can be told from the BEO as it is now.
  printedAt?: string;
  // The company's name, on a BEO's band.
  company?: string;
  // For the editor's pages.
  marks?: PageMarks;
};
// Every section and line is under its name. A text someone types is the document's
// own (its custom sections) or, in a template, the locked text.
export type PageMarks = {
  of: "document" | "template";
  // The section someone chose, which shows with nothing in it yet.
  chosen?: string | null;
  // The text and the empty line of it the cursor is in, which prints nothing.
  emptyLine?: { src: string; at: number } | null;
};
// What the editor calls a section's own text.
export const textKey = (section: string) => `text:${section}`;

// Category names in the breakdown (Food, Drinks, …).
export const breakdownLabels: Record<PricedSection, string> = {
  catering_quote: "Food",
  drinks: "Drinks",
  staffing: "Staffing",
  rentals: "Rentals",
  fees: "Fees",
};

// The headings of a BEO's sections that no template block stands for.
export const beoSectionTitles: Partial<Record<BeoSectionKey, string>> = {
  restrictions: restrictionText.title, summary: "Event summary", menu: "Menu", drinks: "Drinks", staff: "Staff", timeline: "Timeline", run_of_show: "Run of the Show", layout: "Layout",
  setup: "Setup / decor", cleanup: "Cleanup checklist", pull_lists: "Inventory pull lists", rental_division: "Rental Division List", photos: "Photos", custom: "Custom sections", notes: "Additional notes",
};

// The same in color.
const colorTitles: Partial<Record<BeoSectionKey, string>> = {
  ...eventPartNames, restrictions: "Guest Restrictions", summary: "Event Summary", menu: "Food", drinks: "Drinks", staff: "Staff", timeline: "Schedule", setup: "Setup and Decor List", photos: "Photos of the Space",
};

const pricedSectionOf: Partial<Record<BeoSectionKey, PricedSection>> = { menu: "catering_quote", drinks: "drinks", staff: "staffing", setup: "rentals" };

const PT_PER_IN = 72;
const hex = (color: string) => color.replace(/^#/, "").toLowerCase();
// A custom menu item's notes print under its name, smaller and grey.
export const CUSTOM_ITEM_NOTES_SIZE = 9;
export const CUSTOM_ITEM_NOTES_COLOR = "6b7280";
// Images are measured in CSS pixels; a point is 4/3 of a pixel.
const PX_PER_PT = 4 / 3;

// The house format's money: whole dollars without cents ($2,025),
// anything else to the cent ($12.50); counts to two decimals (1.5 servings).
export const money = (cents: number) => (Number.isInteger(cents / 100) ? formatCents(cents).replace(/\.00$/, "") : formatCents(cents));
const count = (value: number) => String(Math.round(value * 100) / 100);

// A BEO line's note, in italics, its line breaks kept.
const noteRuns = (note: string, key?: string): DocInline[] => {
  const runs = note.trim().split(/\r?\n/).flatMap((line, index): DocInline[] => [...(index ? [{ kind: "lineBreak" } as const] : []), text(line.trimEnd(), { italic: true })]);
  return key ? named(`${key}:note`, runs) : runs;
};
// The runs of a line under its name.
function named(key: string, content: DocInline[]): DocInline[] {
  let at = 0;
  return content.map((part) => {
    if (part.kind !== "text" || part.src !== undefined || !part.text) return part;
    const own = { ...part, src: key, at };
    at += part.text.length;
    return own;
  });
}
// A line with its note under it, in the same paragraph so the note lines up
// with the line's text.
const withNote = (content: DocInline[], note: string, key?: string): DocInline[] => (note ? [...content, { kind: "lineBreak" }, ...noteRuns(note, key)] : content);

// "7:00 PM" → "7pm", "6:30 PM" → "6:30pm".
export const compactTime = (time: string) => {
  const match = /^(\d{1,2}):(\d{2})\s*([AP])M$/i.exec(time.trim());
  if (!match) return time.trim();
  return `${Number(match[1])}${match[2] === "00" ? "" : `:${match[2]}`}${match[3].toLowerCase()}m`;
};
// The Duration line: the time range when there is one (7pm-11pm), else the length.
export const durationLine = (values: Partial<Record<string, string>>) =>
  values.startTime && values.endTime ? `${compactTime(values.startTime)}-${compactTime(values.endTime)}` : (values.duration ?? "");

const fieldLabel: Partial<Record<FieldKey, string>> = {
  clientName: "Client",
  phone: "Phone",
  email: "Email",
  location: "Location",
  guestCount: "# of Guests",
  date: "Date",
  duration: "Duration",
  eventTitle: "Event",
  eventType: "Event type",
  time: "Time",
  budget: "Budget",
};

function fieldValue(key: FieldKey, values: Partial<Record<string, string>>) {
  const value = (key === "duration" ? durationLine(values) : values[key] ?? "").trim();
  if (!value) return "";
  return key === "guestCount" ? `${value} ${plural(Number(value), "guest")}` : value;
}

class Builder {
  body: DocBlock[] = [];
  readonly header: DocParagraph[] = [];
  // The width there is to draw in, in points.
  private width: number;
  constructor(private readonly input: RenderInput, private readonly style: TemplateStyle, private readonly values: Partial<Record<string, string>>) {
    this.width = contentWidthPt(style);
  }
  // What a part draws, by itself, at a width.
  drawn(width: number, draw: () => void): DocBlock[] {
    const [body, before] = [this.body, this.width];
    this.body = [];
    this.width = width;
    draw();
    const own = this.body;
    this.body = body;
    this.width = before;
    return own;
  }
  // The look of a BEO whose template has colors, for the width at hand.
  get look() {
    if (!this.beo || !this.style.colors) return null;
    return new BeoLook({
      document: this.input.document, values: this.values, palette: paletteOf(this.style.colors, this.style.accent), width: this.width,
      photo: (photo) => this.input.images?.photos?.get(photo.id),
    });
  }

  // Section headings: centered, bold capitals; in color, in a band.
  // `of`: the line of a text it is.
  section(title: string, end?: string, of?: DocParagraph) {
    if (!title.trim()) return;
    if (this.look) {
      const band = this.look.band(title.trim(), end);
      const from = of?.content.find((part): part is DocRun => part.kind === "text");
      return void this.body.push(from?.src === undefined ? band : { ...band, content: band.content.map((part) => (part.kind === "text" && part.text === title.trim() ? { ...part, src: from.src, at: from.at } : part)) });
    }
    this.body.push(paragraph([text(title.toUpperCase(), { bold: true })], { heading: 2, align: "center", spaceBefore: 10 }));
  }
  get beo() {
    return this.input.document.documentType === "beo" ? this.input.document.beo : null;
  }
  // A proposal template with a menu layout prints in the house
  // format (custom items, drinks, the team); one saved before the choice
  // prints exactly as it did then.
  get house() {
    return !this.beo && this.style.menuLayout !== undefined;
  }
  get prices() {
    return !this.input.hidePrices;
  }
  get highlight() {
    return hex(this.style.highlight);
  }
  // Sub-headings: underlined with the template's highlight.
  sub(title: string) {
    this.body.push(paragraph([text(title, { underline: true, highlight: hex(this.style.highlight) })], { heading: 3, spaceBefore: 4 }));
  }
  // `key` names the line, so its style and place outlive its words.
  para(content: DocInline[] | string, options: Omit<DocParagraph, "kind" | "content"> = {}, key?: string) {
    const made = paragraph(content, options);
    this.body.push(key ? { ...made, content: named(key, made.content) } : made);
  }
  // A page break only when something printed since the last one.
  pageBreak() {
    const last = this.body.at(-1);
    if (last && last.kind !== "pageBreak") this.body.push({ kind: "pageBreak" });
  }
  // The last paragraph prints on the same page as the next one.
  keepLast() {
    const last = this.body.at(-1);
    if (last?.kind === "paragraph") this.body[this.body.length - 1] = { ...last, keepWithNext: true };
  }

  // Tables: header row with black borders, bold centered; body cells light grey
  // borders, centered; category rows light yellow; total rows darker yellow, bold.
  // A row's note prints in italics under its first cell's text.
  table(...args: Parameters<Builder["tableOf"]>) {
    this.body.push(this.tableOf(...args));
  }
  tableOf(head: string[], rows: ({ cells: string[]; kind?: "category" | "total"; note?: string; key?: string; spans?: number[] })[], widths?: number[]): DocTable {
    const center = (value: string, style: Omit<DocRun, "kind" | "text"> = {}) => [paragraph([text(value, style)], { align: "center" })];
    return {
      kind: "table",
      borders: true,
      ...(widths && { widths }),
      rows: [
        { cells: head.map((value) => ({ blocks: center(value, { bold: true }), header: true, strong: true })) },
        ...rows.map((row): { cells: DocCell[] } => {
          if (row.kind === "category" && row.cells.length === 1)
            return { cells: [{ blocks: center(row.cells[0], { bold: true }).map((one) => (row.key ? { ...one, content: named(row.key, one.content) } : one)), colSpan: head.length, fill: hex(this.style.categoryFill) }] };
          return {
            cells: row.cells.map((value, index) => ({
              blocks: (index === 0 && row.note
                ? [paragraph(withNote([text(value)], row.note, row.key), { align: "center" })]
                : center(value, row.kind === "total" ? { bold: true } : {})).map((one) => (row.key ? { ...one, content: named(index ? `${row.key}:${index}` : row.key, one.content) } : one)),
              ...((row.spans?.[index] ?? 1) > 1 && { colSpan: row.spans![index] }),
              ...(row.kind === "category" && { fill: hex(this.style.categoryFill) }),
              ...(row.kind === "total" && { fill: hex(this.style.totalFill), strong: true }),
            })),
          };
        }),
      ],
    };
  }

  // One of a proposal's blocks.
  block(block: TemplateBlock) {
    switch (block.kind) {
      case "locked": return this.locked(block);
      case "fields": return this.fields(block);
      case "team": return this.team(block);
      case "priced": return this.priced(block);
      case "custom": return this.custom();
      case "photos": return this.photos(block);
      case "breakdown": return this.breakdown(block);
      case "page_break": return this.pageBreak();
      // A part of a BEO's event.
      case "event": return;
    }
  }

  // A rich text, with its fields filled in. `own`: the editor types in it.
  private rich(section: string, content: RichDoc, own: PageMarks["of"]) {
    const { marks, images } = this.input;
    return fillRuns(tiptapToModel(content as JSONContent, {
      look: lineSizes(this.input), picture: (id) => images?.inserts?.get(id) ?? null, ...(marks?.of === own && { src: textKey(section) }),
    }), this.values);
  }

  // Locked text: the template's rich text with field tokens filled in.
  locked(block: BlockOf<"locked">) {
    const filled = this.rich(block.id, block.content, "template");
    // A line whose tokens all came out empty prints nothing.
    const kept = filled.filter((one) => one.kind !== "paragraph" || one.content.some((part) => part.kind !== "text" || part.text.trim() || this.hasCursor(part)));
    if (block.repeat) {
      if (this.look && onlyLabels(block.content, this.values)) return;
      const sized = (part: DocRun) => ({ ...part, size: this.look ? part.size ?? 7.8 : 9 });
      for (const one of kept)
        if (one.kind === "paragraph")
          this.header.push({
            ...one, heading: undefined, align: one.align ?? "right", content: one.content.map((part) => (part.kind === "text" ? sized(part) : part)), ...(this.look && { spaceAfter: 1.5 }),
          });
      return;
    }
    // Headings in locked text use the section style.
    for (const one of kept)
      if (this.look && one.kind === "paragraph" && one.heading && one.heading <= 2) this.section(plainText([one]), undefined, one);
      else this.body.push(one.kind === "paragraph" && one.heading && one.heading <= 2
        ? { ...one, heading: 2, align: one.align ?? "center", spaceBefore: 10, content: one.content.map((part) => (part.kind === "text" ? { ...part, bold: true } : part)) }
        : one);
    if (block.signatureLines && !this.beo) this.signatures();
  }

  private hasCursor(part: DocRun) {
    const line = this.input.marks?.emptyLine;
    return Boolean(line && !part.text && part.src === line.src && part.at === line.at);
  }

  // The contract's last lines: a signature and a date line for the
  // client (their name beneath) and for the company (the salesperson's name
  // beneath). They stay on one page with the contract's last paragraph.
  signatures() {
    this.keepLast();
    const sides = [["Client signature", this.values.clientName], ["Company signature", this.values.salesperson]] as const;
    sides.forEach(([label, name], index) => {
      this.para([text(`${label} `), text("_".repeat(32)), text("   Date "), text("_".repeat(14))], { spaceBefore: 26, keepWithNext: true });
      this.para([text((name ?? "").trim(), { size: 9 })], index < sides.length - 1 ? { keepWithNext: true } : {});
    });
  }

  fields(block: BlockOf<"fields">) {
    const breaks = new Set(block.groupBreaks);
    let gap = false;
    for (const key of block.fields) {
      const value = fieldValue(key, this.values);
      if (value) {
        this.para([text(`${fieldLabel[key] ?? key}: `, { bold: true }), text(value)], { list: { type: "arrow", level: 0 }, ...(gap && { spaceBefore: 8 }) }, `field:${key}`);
        gap = false;
      }
      if (breaks.has(key)) gap = true;
    }
    const rows = this.input.document.schedule.filter((row) => row.time.trim() || row.description.trim());
    if (block.schedule && rows.length) {
      this.para([text("SCHEDULE", { bold: true })], { spaceBefore: 10 }, "schedule");
      for (const row of rows)
        this.para([text(row.time.trim(), { bold: true }), ...(row.description.trim() ? [text(`${row.time.trim() ? " " : ""}${row.description.trim()}`)] : [])], {}, `schedule:${row.id}`);
    }
  }

  team(block: BlockOf<"team">) {
    const members = this.input.document.team.filter((member) => member.name.trim());
    if (!members.length) return;
    this.section(block.heading);
    for (const member of members) {
      const title = member.title.trim();
      // The house format underlines the name and title, the bio beneath.
      // The name stays on the page with the bio.
      const options = { spaceBefore: 6, ...(member.bio.trim() ? { keepWithNext: true } : {}) };
      if (this.house) this.para([text(title ? `${member.name.trim()} – ${title}` : member.name.trim(), { underline: true })], options, `team:${member.id}`);
      else this.para([text(member.name.trim(), { bold: true }), ...(title ? [text(` · ${title}`)] : [])], options, `team:${member.id}`);
      if (member.bio.trim()) this.para(member.bio.trim(), {}, `team:${member.id}:bio`);
    }
  }

  // --- a BEO's parts, never with a price --------------------------------

  // One of the sections that print (beoPrintedSections), drawn as it is: which
  // ones do isn't decided here.
  beoEntry({ key, block, details }: BeoSectionEntry, beo: NonNullable<StructuredDocument["beo"]>) {
    switch (block?.kind) {
      case "locked": return this.locked(block);
      case "fields": return this.beoFields(block, beo, details);
      case "priced": return this.beoPart(block, beo);
      case "custom": return this.custom();
      case "photos": return this.photos(block);
      case "page_break": return this.pageBreak();
      case "event":
        this.section(block.heading || eventPartNames[block.part]);
        return this.fromEvent(key, beo);
      case undefined:
      case "breakdown":
      case "team":
      default: return this.beoSection(key, beo);
    }
  }

  // The same section in color. Its name, where the template has none, is the look's.
  inColor(entry: BeoSectionEntry, beo: NonNullable<StructuredDocument["beo"]>, look: BeoLook) {
    const { key, block, details } = entry;
    const heading = (block && "heading" in block ? block.heading : block?.kind === "fields" ? block.name : "") || colorTitles[key] || "";
    const under = (blocks: DocBlock[]) => {
      this.section(heading, blocks.some((one) => one.kind === "paragraph" && one.end) ? "Servings" : undefined);
      this.body.push(...blocks);
    };
    const { content } = beo;
    switch (key) {
      case "locked": return this.beoEntry(entry, beo);
      case "custom": return this.custom();
      case "restrictions": return under(beo.restrictions ? restrictionBlocks(beo.restrictions, LOOK.tag) : []);
      case "summary": {
        const fields = block?.kind === "fields" ? block : null;
        under(details ? look.summary(this.width >= contentWidthPt(this.style) - 1, fields?.fields) : look.fields(fields?.fields ?? []));
        if (fields?.schedule) this.body.push(...look.schedule());
        return;
      }
      case "menu": return under(look.food(beoKitchenNotes(this.input.document)));
      case "drinks": return under(look.drinks());
      case "staff": return under(look.staff());
      case "timeline": return under(look.schedule());
      case "setup": return under(look.setup());
      case "photos": {
        const photos = block?.kind === "photos" ? this.input.document.photos.slice(0, block.maxPhotos) : this.input.document.photos;
        const blocks = look.photos(photos, block?.kind === "photos" ? block.perRow : 3);
        return blocks.length ? under(blocks) : undefined;
      }
      case "pull_lists": case "layout": case "details": case "notes": case "cleanup": return content ? under(look.part(key, content)) : undefined;
      case "run_of_show": case "rental_division": return under(look.part(key, recordsOf(this.input.document)!));
      case "page_break": return;
    }
  }

  // What a section takes straight from the BEO's event, drawn under the
  // section's heading. Menu, Drinks and Staff are the proposal's once the BEO is
  // built from one.
  fromEvent(key: BeoSectionKey, beo: NonNullable<StructuredDocument["beo"]>) {
    const records = isOptionalSection(key) ? recordsOf(this.input.document) : beo.content;
    if (!records || (beo.builtFrom && ["menu", "drinks", "staff"].includes(key))) return;
    const fields = new Map((this.input.template.content.blocks as TemplateBlock[]).flatMap((block) => (block.kind === "fields" ? block.fields : []))
      .flatMap((field): [string, string][] => { const value = (this.values[field] ?? "").trim(); return value ? [[field, value]] : []; }));
    this.body.push(...beoContentBlocks(key, records, beo.areaPhotos, {
      sub: (title) => paragraph([text(title, { underline: true, highlight: this.highlight })], { heading: 3, spaceBefore: 4 }),
      table: (head, rows, widths) => this.tableOf(head, rows, widths),
      photo: (photo) => this.input.images?.photos?.get(photo.id),
      width: this.width,
      fields,
    }));
  }
  // A section no template block stands for.
  beoSection(key: BeoSectionKey, beo: NonNullable<StructuredDocument["beo"]>) {
    const heading = beoSectionTitles[key] ?? "";
    const part = pricedSectionOf[key];
    if (part) return this.beoPart({ id: key, kind: "priced", section: part, heading, aliases: [], optional: false }, beo);
    if (key === "custom") return this.custom();
    if (key === "photos") return this.photos({ id: key, kind: "photos", heading, maxPhotos: this.input.document.photos.length, perRow: 3 });
    this.section(heading);
    if (key === "restrictions") this.body.push(...(beo.restrictions ? restrictionBlocks(beo.restrictions) : []));
    else if (key === "summary") this.beoSummary(beo);
    else if (key === "timeline") this.beoTimeline(beo);
    else this.fromEvent(key, beo);
  }
  beoSummary(beo: NonNullable<StructuredDocument["beo"]>) {
    for (const [label, value] of [["Transportation", beo.transportation], ["Components", beo.components]] as const)
      if (value.trim()) this.para([text(`${label}: `, { bold: true }), text(value.trim())], { list: { type: "arrow", level: 0 } }, `summary:${label.toLowerCase()}`);
    this.fromEvent("summary", beo);
  }
  beoTimeline(beo: NonNullable<StructuredDocument["beo"]>) {
    const timeline = beo.timeline.filter((row) => row.time.trim() || row.what.trim() || row.who.trim());
    if (timeline.length) this.table(["Time", "What happens", "Who / notes"], timeline.map((row) => ({ cells: [row.time.trim(), row.what.trim(), row.who.trim()], key: `timeline:${row.id}` })), [1, 3, 2]);
  }

  beoFields(block: BlockOf<"fields">, beo: NonNullable<StructuredDocument["beo"]>, details = false) {
    this.section(block.name || (block.fields.length ? "Event summary" : "Timeline"));
    for (const key of block.fields) {
      const value = fieldValue(key, this.values);
      if (value) this.para([text(`${fieldLabel[key] ?? key}: `, { bold: true }), text(value)], { list: { type: "arrow", level: 0 } }, `field:${key}`);
    }
    if (details) this.beoSummary(beo);
    if (block.schedule) this.beoTimeline(beo);
  }

  beoPart(block: BlockOf<"priced">, beo: NonNullable<StructuredDocument["beo"]>) {
    const doc = this.input.document;
    const heading = block.heading || pricedSectionLabels[block.section];
    // Each line's note, in italics under it; a line with none prints as before.
    const noteOf = (key: string) => (beo.lineNotes[key] ?? "").trim();
    switch (block.section) {
      case "catering_quote": {
        const { menuItems, customItems } = doc.catering;
        const guests = (this.values.guestCount ?? "").trim();
        this.section(guests ? `${heading} for ${guests} ${plural(Number(guests), "guest")}` : heading);
        this.fromEvent("menu", beo);
        const groups = new Map<string, { key: string; name: string; note: string }[]>();
        for (const item of menuItems)
          if (item.name.trim()) groups.set(item.group.trim(), [...(groups.get(item.group.trim()) ?? []), { key: beoLineKey.menu(item), name: item.name.trim(), note: noteOf(beoLineKey.menu(item)) }]);
        const kitchenNotes = beoKitchenNotes(doc);
        // A group's kitchen note, or the whole menu's, prints without a dish too.
        for (const { group } of kitchenNotes) if (!groups.has(group.trim())) groups.set(group.trim(), []);
        for (const [group, dishes] of groups) {
          // A group's heading stays with its first dish, and a
          // line with its note.
          if (group) {
            this.sub(group);
            this.keepLast();
          }
          for (const dish of dishes) this.para(withNote([text(dish.name)], dish.note, dish.key), { list: { type: "bullet", level: 0 }, ...(dish.note && { keepLines: true }) }, dish.key);
          for (const { note } of kitchenNotes.filter((one) => one.group.trim() === group))
            this.para([text("Kitchen notes: ", { bold: true }), text(note, { italic: true })], {}, `kitchen:${group}`);
        }
        for (const item of customItems) {
          if (!item.name.trim()) continue;
          const note = noteOf(beoLineKey.custom(item));
          this.para(withNote([text(item.name.trim(), { bold: true })], note, beoLineKey.custom(item)), { spaceBefore: 4, ...(note && { keepLines: true }) }, beoLineKey.custom(item));
          if (item.details.trim()) this.para(item.details.trim(), { list: { type: "bullet", level: 0 } }, `${beoLineKey.custom(item)}:details`);
        }
        return;
      }
      case "drinks":
        this.section(heading);
        this.fromEvent("drinks", beo);
        for (const pack of doc.drinks) {
          const keys = drinkLineKeys(pack);
          const drinks = pack.lines.flatMap((line, at) => (line.trim() ? [{ key: keys[at], name: line.trim(), note: noteOf(keys[at]) }] : []));
          // A package's name and its drinks print as one run, each
          // drink with its note.
          this.para([text(pack.name.trim(), { bold: true })], { spaceBefore: 4, ...(drinks.length > 0 && { keepWithNext: true }) }, `drink:${pack.id}`);
          drinks.forEach((drink, at) => this.para(withNote([text(drink.name)], drink.note, drink.key), {
            list: { type: "bullet", level: 0 },
            ...(at < drinks.length - 1 && { keepWithNext: true }),
            ...(drink.note && { keepLines: true }),
          }, drink.key));
        }
        return;
      case "staffing":
        this.section(heading);
        this.fromEvent("staff", beo);
        if (doc.staffing.length)
          this.table(["Position", "# of staff", "Hours"], doc.staffing.map((line) => ({ cells: [line.position, String(line.count), String(line.hours)], note: noteOf(beoLineKey.staff(line)), key: beoLineKey.staff(line) })), [3, 1, 1]);
        return;
      case "rentals": {
        const lines = doc.rentals.filter((line) => line.quantity > 0);
        this.section(heading);
        this.fromEvent("setup", beo);
        if (lines.length)
          this.table(["Item", "Details", "Qty"], lines.map((line) => ({ cells: [line.item, line.details, String(line.quantity)], note: noteOf(beoLineKey.setup(line)), key: beoLineKey.setup(line) })), [3, 3, 1]);
        return;
      }
      case "fees":
        return;
    }
  }

  priced(block: BlockOf<"priced">) {
    const doc = this.input.document;
    const has: Record<PricedSection, boolean> = {
      catering_quote: !!doc.catering.packages?.length || doc.catering.perGuestCents !== null || doc.catering.menuItems.length > 0 || doc.catering.customItems.length > 0,
      drinks: doc.drinks.length > 0,
      staffing: doc.staffing.length > 0,
      rentals: doc.rentals.some((line) => line.quantity > 0),
      fees: doc.fees.length > 0,
    };
    if (block.optional && !has[block.section]) return;
    const heading = block.heading || pricedSectionLabels[block.section];
    if (this.house && block.section === "drinks") return this.houseDrinks(heading);
    if (this.house && block.section === "catering_quote" && this.style.menuLayout === "centred") return this.centredCatering(heading);
    this.section(heading);
    switch (block.section) {
      case "catering_quote": return this.catering();
      case "drinks": return this.drinks();
      case "staffing": return this.staffing();
      case "rentals": return this.rentals();
      case "fees": return this.fees();
    }
  }

  catering() {
    const { perGuestCents, menuItems, customItems } = this.input.document.catering;
    if (perGuestCents !== null && this.prices) this.para([text(`${formatCents(perGuestCents)} per guest`, { bold: true })], { align: "center" }, "menu:price");
    // Menu items as a list (no prices), under their group's sub-heading.
    const groups = new Map<string, { key: string; name: string }[]>();
    for (const item of menuItems) if (item.name.trim()) groups.set(item.group.trim(), [...(groups.get(item.group.trim()) ?? []), { key: beoLineKey.menu(item), name: item.name.trim() }]);
    for (const [group, dishes] of groups) {
      if (group) this.sub(group);
      for (const { key, name } of dishes) this.para(name, { list: { type: "bullet", level: 0 } }, key);
    }
    this.foodPackages();
    if (this.house) return this.customItems();
    // Custom items: the name and its price (none when it has no price),
    // with the notes as a smaller grey subtitle on the item's own
    // line block.
    for (const item of customItems) {
      if (!item.name.trim()) continue;
      const notes = item.details.trim();
      this.para([
        text(item.name.trim(), { bold: true }),
        ...(item.priceCents === null ? [] : [text(` ${formatCents(item.priceCents)}`)]),
        ...(notes ? [{ kind: "lineBreak" } as const, text(notes, { size: CUSTOM_ITEM_NOTES_SIZE, color: CUSTOM_ITEM_NOTES_COLOR, src: `${beoLineKey.custom(item)}:details`, at: 0 })] : []),
      ], { spaceBefore: 4 }, beoLineKey.custom(item));
    }
  }

  drinks() {
    // Grouped by each package's type.
    for (const group of drinkGroups(this.input.document.drinks)) {
      this.sub(group.label);
      for (const pack of group.packages) {
        // The package's name stays on the page with its first drink.
        this.para([text(pack.name.trim(), { bold: true }), text(` ${formatCents(pack.priceCents)}`)],
          { spaceBefore: 4, ...(pack.lines.some((line) => line.trim()) ? { keepWithNext: true } : {}) }, `drink:${pack.id}`);
        const keys = drinkLineKeys(pack);
        pack.lines.forEach((line, at) => { if (line.trim()) this.para(line.trim(), { list: { type: "bullet", level: 0 } }, keys[at]); });
      }
    }
  }

  // --- The house format ------------------------------------------------------------

  // Centred list: the heading with the Food total, one highlighted price
  // line ("Menu $45 x 45 guests = $2,025"), then each dish on its own line in
  // the editor's order, then the custom items, all centred.
  centredCatering(heading: string) {
    const { catering } = this.input.document;
    const total = cateringCents(catering, this.input.guestCount);
    this.section(this.prices && total ? `${heading} ${money(total)}` : heading);
    if (this.prices && catering.perGuestCents !== null) {
      const per = catering.perGuestCents;
      const guests = this.input.guestCount;
      const formula = guests ? ` ${money(per)} x ${counted(guests, "guest")} = ${money(per * guests)}` : ` ${money(per)} per guest`;
      this.para([text("Menu", { bold: true, underline: true, highlight: this.highlight }), text(formula, { bold: true, highlight: this.highlight })], { align: "center", spaceBefore: 4 }, "menu:price");
    }
    for (const item of catering.menuItems) if (item.name.trim()) this.para(item.name.trim(), { align: "center" }, beoLineKey.menu(item));
    this.foodPackages("center");
    this.customItems("center");
  }

  foodPackages(align?: "center") {
    for (const pack of this.input.document.catering.packages ?? []) {
      const price = this.prices ? ` ${money(packageCents(pack, this.input.guestCount))}` : "";
      this.para(packageLabel(pack) + price, { align, keepLines: true }, `package:${pack.id}`);
    }
  }

  // A custom item: a highlighted line with its name underlined and its price
  // in bold (no price: the name alone), then its details in italics beneath.
  customItems(align?: "center") {
    let first = true;
    for (const item of this.input.document.catering.customItems) {
      if (!item.name.trim()) continue;
      const price = this.prices && item.priceCents !== null ? [text(` ${money(item.priceCents)}`, { bold: true, highlight: this.highlight })] : [];
      // The name stays on the page with its details.
      this.para([text(item.name.trim(), { bold: true, underline: true, highlight: this.highlight }), ...price],
        { ...(align && { align }), spaceBefore: first ? 10 : 6, ...(item.details.trim() ? { keepWithNext: true } : {}) }, beoLineKey.custom(item));
      if (item.details.trim()) this.para([text(item.details.trim(), { italic: true })], align ? { align } : {}, `${beoLineKey.custom(item)}:details`);
      first = false;
    }
  }

  // Only the packages on the proposal (the event's chosen ones), centred:
  // NON-ALCOHOLIC DRINKS and ALCOHOL PACKAGE, each with its total; a package
  // is its name underlined with its formula and total, then its drinks on one
  // line. Alcohol packages are numbered.
  houseDrinks(heading: string) {
    const groups = drinkGroups(this.input.document.drinks);
    if (!groups.length) return this.section(heading);
    for (const group of groups) {
      this.section(this.prices ? `${group.label} ${money(drinksTotalCents(group.packages))}` : group.label);
      group.packages.forEach((pack, index) => {
        const drinks = pack.lines.map((line) => line.trim()).filter(Boolean);
        // The package's line stays on the page with its drinks.
        this.para([
          ...(pack.alcoholic ? [text(`${index + 1}. `)] : []),
          text(pack.name.trim(), { underline: true }),
          ...this.drinkFormula(pack),
        ], { align: "center", spaceBefore: 4, ...(drinks.length > 0 && { keepWithNext: true }) }, `drink:${pack.id}`);
        if (drinks.length) this.para(drinks.join(" · "), { align: "center" }, `drink:${pack.id}:list`);
      });
    }
  }

  // " $10 per guest x 45 guests = $450", " package = $300"; nothing when the
  // package has no price or prices are hidden.
  drinkFormula(pack: DrinkPackageCopy): DocRun[] {
    const pricing = pack.pricing;
    if (!this.prices || pricing?.priceCents === null) return [];
    const guests = this.input.guestCount ?? 0;
    const price = money(pricing?.priceCents ?? 0);
    const words = !pricing || pricing.mode === "single" ? "package"
      : pricing.mode === "per_guest" ? `${price} per guest x ${counted(guests, "guest")}`
        : pricing.mode === "per_serving_hourly" ? `${price} per person x ${counted(guests, "guest")} x ${count(pricing.servingsPerGuestPerHour)} ${plural(pricing.servingsPerGuestPerHour, "serving")} per hr x ${count(pack.barHours)} ${plural(pack.barHours, "hr")}`
          : `${price} per person x ${counted(guests, "guest")} x ${count(pricing.servingsPerGuest)} ${plural(pricing.servingsPerGuest, "serving")}`;
    return [text(` ${words} = `), text(money(pack.priceCents), { bold: true })];
  }

  staffing() {
    const lines = this.input.document.staffing;
    if (!lines.length) return;
    const totals = lines.map((line) => Math.round(line.hourlyRateCents * line.hours * line.count));
    this.table(["Position", "Hourly rate", "Staff hours", "# of staff", "Total"], [
      ...lines.map((line, index) => ({ cells: [line.position, formatCents(line.hourlyRateCents), String(line.hours), String(line.count), formatCents(totals[index])], key: beoLineKey.staff(line) })),
      { cells: ["Total", "", "", "", formatCents(totals.reduce((sum, cents) => sum + cents, 0))], kind: "total" as const, key: "staffing:total" },
    ]);
  }

  rentals() {
    const lines = this.input.document.rentals.filter((line) => line.quantity > 0);
    if (!lines.length) return;
    const rows: { cells: string[]; kind?: "category" | "total"; key?: string }[] = [];
    const categories = [...new Set(lines.map((line) => line.category.trim()))];
    let total = 0;
    for (const category of categories) {
      if (category) rows.push({ cells: [category], kind: "category", key: `rentals:${category}` });
      for (const line of lines.filter((one) => one.category.trim() === category)) {
        const cents = Math.round(line.unitPriceCents * line.quantity);
        total += cents;
        rows.push({ cells: [line.item, line.details, formatCents(line.unitPriceCents), String(line.quantity), formatCents(cents)], key: beoLineKey.setup(line) });
      }
    }
    rows.push({ cells: ["Total", "", "", "", formatCents(total)], kind: "total", key: "rentals:total" });
    this.table(["Rental item", "Details", "Unit price", "Qty", "Total"], rows, [3, 3, 2, 1, 2]);
  }

  fees() {
    const lines = this.input.document.fees;
    if (!lines.length) return;
    this.table(["Fee", "Amount"], [
      ...lines.map((line) => ({ cells: [line.name, formatCents(line.amountCents)], key: `fee:${line.id}` })),
      { cells: ["Total", formatCents(lines.reduce((sum, line) => sum + line.amountCents, 0))], kind: "total" as const, key: "fees:total" },
    ]);
  }

  custom(sections = this.input.document.customSections) {
    for (const section of sections) {
      const id = customSectionId(section);
      if (this.beo && beoCustomEmpty(section, this.values) && this.input.marks?.chosen !== id) continue;
      this.section(section.title);
      this.body.push(...this.rich(id, section.content, "document"));
      const lines = section.lines.filter((line) => line.name.trim() || line.amountCents !== null);
      if (!lines.length || this.beo) continue;
      // A line with no amount has an empty amount cell; with no
      // amount on any line the section is a plain list, with no Amount column
      // or Total row.
      if (pricedCustomLines(section).length)
        this.table(["Item", "Amount"], [
          ...lines.map((line) => ({ cells: [line.name, line.amountCents === null ? "" : formatCents(line.amountCents)], key: `line:${line.id}` })),
          { cells: ["Total", formatCents(customSectionCents(section))], kind: "total" as const, key: `line:${section.id}:total` },
        ]);
      else for (const line of lines) this.para(line.name.trim(), { list: { type: "bullet", level: 0 } }, `line:${line.id}`);
    }
  }

  photos(block: BlockOf<"photos">) {
    const photos = this.input.document.photos.slice(0, block.maxPhotos)
      .map((photo) => ({ photo, image: this.input.images?.photos?.get(photo.id) }))
      .filter((entry): entry is { photo: (typeof entry)["photo"]; image: DocImage } => Boolean(entry.image));
    if (!photos.length) return;
    this.section(block.heading);
    const perRow = block.perRow;
    const cellPx = (this.width / perRow - 8) * PX_PER_PT;
    const rows: { cells: DocCell[] }[] = [];
    for (let at = 0; at < photos.length; at += perRow) {
      const cells: DocCell[] = photos.slice(at, at + perRow).map(({ photo, image }) => {
        const scale = Math.min(1, cellPx / image.width);
        return {
          blocks: [
            paragraph([{ ...image, width: Math.round(image.width * scale), height: Math.round(image.height * scale), alt: photo.caption || image.alt }], { align: "center" }),
            ...(photo.caption.trim() ? [paragraph([text(photo.caption.trim(), { italic: true, size: 9 })], { align: "center" })] : []),
          ],
        };
      });
      while (cells.length < perRow) cells.push(cell(""));
      rows.push({ cells });
    }
    this.body.push({ kind: "table", borders: false, rows });
  }

  breakdown(block: BlockOf<"breakdown">) {
    const doc = this.input.document;
    const rows = breakdownRows(doc, doc.adjustments ?? block.adjustments, breakdownLabels, this.input.guestCount);
    if (rows.length <= 1) return;
    this.section(block.heading);
    this.table(["Category", "Total"], rows.map((row) => ({
      cells: [row.label, formatCents(row.cents)], key: `breakdown:${row.label}`,
      ...(row.kind === "section" || row.kind === "custom" ? { kind: "category" as const } : row.kind === "total" ? { kind: "total" as const } : {}),
    })), [3, 2]);
  }
}

// Fills field tokens in every text run of a block list. In a text the editor types
// in, each value is a run of its own that knows the token it stands for.
function fillRuns(blocks: DocBlock[], values: Partial<Record<string, string>>): DocBlock[] {
  const apart = (run: DocRun): DocRun[] => {
    let at = run.at ?? 0;
    const parts = tokenPieces(run.text);
    if (parts.length < 2 && !parts[0]?.token) return [run];
    return parts.map(({ text: piece, token }) => {
      const from = at;
      at += piece.length;
      return { ...run, text: token ? fillTokens(piece, values) : piece, at: from, ...(token && { field: piece.length }) };
    });
  };
  const fill = (one: DocParagraph): DocParagraph => ({
    ...one,
    content: one.content.flatMap((part): DocInline[] => (part.kind !== "text" ? [part] : part.src !== undefined ? apart(part) : [{ ...part, text: fillTokens(part.text, values) }])),
  });
  return blocks.map((block) =>
    block.kind === "paragraph" ? fill(block)
      : block.kind === "table" ? { ...block, rows: block.rows.map((row) => ({ cells: row.cells.map((one) => ({ ...one, blocks: one.blocks.map(fill) })) })) }
        : block,
  );
}

export const contentWidthPt = (style: TemplateStyle) => 8.5 * PT_PER_IN - 2 * style.margins.side * PT_PER_IN;

// The values a render prints: the event's, plus the salesperson's profile and
// the profile of the person generating it (Your fields).
export function renderValues(input: Pick<RenderInput, "values" | "salesperson" | "you">) {
  return {
    ...input.values,
    ...(input.salesperson && {
      salesperson: input.salesperson.name || input.values.salesperson || "",
      salespersonTitle: input.salesperson.title,
      salespersonEmail: input.salesperson.email,
      salespersonPhone: input.salesperson.phone,
    }),
    ...(input.you && {
      yourName: input.you.name,
      yourTitle: input.you.title,
      yourEmail: input.you.email,
      yourPhone: input.you.phone,
    }),
  };
}

// What a document's layout calls one of its custom sections.
export const customSectionId = (section: { id: string }) => `custom:${section.id}`;

// A document's own layout, else its template's.
export const layoutOf = (input: Pick<RenderInput, "template" | "document">): DocumentLayout | null => input.document.layout ?? input.template.content.layout ?? null;

// One of a document's sections as its layout and its editor know it. A custom section
// is one of its own; in a template, the slot for them is.
export type DocumentSection = {
  id: string;
  name: string;
  block: TemplateBlock | null;
  entry?: BeoSectionEntry;
  custom?: CustomSection;
  pageBreak?: boolean;
  // Prints at the top of every page, so it has no place among the others.
  header?: boolean;
  // Stays where the template has it (what a client signs).
  fixed?: boolean;
};
export function documentSections(input: Pick<RenderInput, "template" | "document" | "marks">): DocumentSection[] {
  const { document } = input;
  const blocks = input.template.content.blocks as TemplateBlock[];
  const inColor = Boolean(input.template.content.style.colors);
  const of = (block: TemplateBlock | null, id: string, name: string, entry?: BeoSectionEntry): DocumentSection[] => {
    if (block?.kind === "page_break") return [{ id, name, block, pageBreak: true }];
    if ((entry ? entry.key === "custom" : block?.kind === "custom") && input.marks?.of !== "template")
      return document.customSections.map((custom) => ({ id: customSectionId(custom), name: custom.title, block, custom, ...(entry && { entry }) }));
    return [{ id, name, block, ...(entry && { entry }), ...(block?.kind === "locked" && { ...(block.repeat && { header: true }), ...(block.signatureLines && !document.beo && { fixed: true }) }) }];
  };
  if (document.documentType !== "beo") return blocks.flatMap((block) => of(block, block.id, blockTitle(block)));
  return beoSectionList(blocks, document, { inColor }).flatMap((entry) =>
    of(entry.block, beoSectionId(entry), (entry.block && entry.block.kind !== "priced" ? blockTitle(entry.block) : entry.block && "heading" in entry.block ? entry.block.heading : "")
      || (inColor && colorTitles[entry.key]) || beoSectionTitles[entry.key] || "", entry));
}

// The sections of a document, each to be drawn by itself: a custom section is one
// of its own, and takes what the template says of the slot.
function drawnSections(builder: Builder, input: RenderInput, values: Partial<Record<string, string>>): { sections: DrawnSection[]; layout: DocumentLayout | null } {
  const beo = builder.beo;
  const look = { inColor: Boolean(builder.look) };
  const own = layoutOf(input);
  const places = { ...own?.sections };
  const slot = documentSections({ ...input, marks: { of: "template" } }).find((one) => one.block?.kind === "custom" || one.entry?.key === "custom")?.id ?? "";
  const sections = documentSections(input).flatMap(({ id, block, entry, custom, pageBreak, header }): DrawnSection[] => {
    if (header && block?.kind === "locked") {
      builder.locked(block);
      return [];
    }
    if (pageBreak) return [{ id, pageBreak: true, draw: () => [] }];
    if (custom) {
      const first = input.document.customSections[0].id === custom.id;
      if (!places[id] && places[slot]) places[id] = { ...places[slot], width: "full", ...(!first && { newPage: "off" as const }) };
      return [{ id, draw: (width) => builder.drawn(width, () => builder.custom([custom])) }];
    }
    if (!entry || !beo) return block ? [{ id, draw: (width) => builder.drawn(width, () => builder.block(block)) }] : [];
    if (look.inColor && entry.key === "restrictions" && restrictionsInFood(input.template.content.blocks as TemplateBlock[], input.document, values)) return [];
    const drawn = (width: number) => builder.drawn(width, () => (builder.look ? builder.inColor(entry, beo, builder.look) : builder.beoEntry(entry, beo)));
    return [{ id, draw: (width) => (beoSectionPrints(entry, input.document, values, look) ? drawn(width) : []) }];
  });
  return { sections, layout: own && { ...own, sections: places } };
}

// Every section that prints, in the order it prints and as the pages draw it, but not
// where they put it: a screen that shows the document another way reads these. The
// `header` is what the pages have over them all. Each text has its key.
export type PrintedSection = { id: string; name: string; key: BeoSectionKey | null; blocks: DocBlock[] };
export function printedSections(input: RenderInput): { header: DocParagraph[]; sections: PrintedSection[] } {
  const { style } = input.template.content;
  const builder = new Builder(input, style, renderValues(input));
  const { sections, layout } = drawnSections(builder, input, renderValues(input));
  const known = new Map(documentSections(input).map((one) => [one.id, one]));
  const drawn = flowSections({
    sections: sections.filter((one) => !one.pageBreak), layout: layout && { ...layout, sections: {}, breaks: [] }, width: contentWidthPt(style), gap: 0,
    opening: [], dropsBreaks: true, named: true, look: lineSizes(input),
  });
  return {
    header: builder.header,
    sections: drawn.flatMap((block): PrintedSection[] => (block.kind === "section" ? [{ id: block.id, name: known.get(block.id)?.name ?? "", key: known.get(block.id)?.entry?.key ?? null, blocks: block.blocks }] : [])),
  };
}

// The layout a document has to change its sections in: what it is printed by now,
// with every section named and each page break of the template a new page of the
// section after it. One of two side by side whose other has nothing to print has the
// width of both, as it prints.
export function layoutToChange(input: RenderInput): DocumentLayout {
  const values = renderValues(input);
  const builder = new Builder(input, input.template.content.style, values);
  const { sections, layout } = drawnSections(builder, input, values);
  const own = layout ?? emptyLayout();
  if (own.order.length) return own;
  const width = contentWidthPt(input.template.content.style);
  const printed = new Set(sections.filter((one) => !one.pageBreak && one.draw(width).length).map((one) => one.id));
  let next = own;
  let breaks = false;
  for (const { left, right } of inPairsOf(sections, own)) {
    if (left.pageBreak) breaks = true;
    if (right && printed.has(left.id) !== printed.has(right.id)) next = withPlace(next, printed.has(left.id) ? left.id : right.id, { width: "full" });
    if (left.pageBreak || !(printed.has(left.id) || (right && printed.has(right.id)))) continue;
    if (breaks) next = withPlace(next, printed.has(left.id) ? left.id : right!.id, { newPage: "on" });
    breaks = false;
  }
  return { ...next, order: sections.filter((one) => !one.pageBreak).map((one) => one.id) };
}

// The sizes someone can give a line, beside the document's own.
const lineLook = (input: RenderInput, colored: boolean): LineLook => {
  const sizes = colored ? { base: LOOK.fontSize, heading: 13, subheading: 10, small: LOOK.small, indent: 12 } : { base: BASE_SIZE, heading: 16, subheading: 13, small: 9, indent: 20 };
  return { ...sizes, quiet: CUSTOM_ITEM_NOTES_COLOR, picture: (id) => input.images?.inserts?.get(id) ?? null };
};
export const lineSizes = (input: RenderInput) => lineLook(input, Boolean(input.document.documentType === "beo" && input.template.content.style.colors));
export const BASE_SIZE = 11;

export function buildProposalModel(input: RenderInput): DocModel {
  const style = input.template.content.style;
  const values: Partial<Record<string, string>> = renderValues(input);
  const builder = new Builder(input, style, values);
  let opened = false;
  // Page 1 opens with the logo banner and the event title (and a BEO's date and
  // time), before the first block that prints in the body.
  const open = () => {
    if (opened) return;
    opened = true;
    if (builder.look) return void builder.body.push(...builder.look.title(input.title.trim()));
    const logo = input.images?.logo;
    if (logo) {
      const width = Math.round(contentWidthPt(style) * PX_PER_PT);
      builder.para([{ ...logo, width, height: Math.round((logo.height * width) / logo.width), alt: logo.alt ?? "Logo" }], { align: "center" });
    }
    if (input.title.trim()) builder.para([text(input.title.trim(), { bold: true, size: 20 })], { heading: 1, align: "center", spaceBefore: 6 });
    // A BEO says when it is there, whatever else is on it.
    const when = builder.beo && beoWhen(input.document, values);
    if (when) builder.para([text(when)], { align: "center" });
  };
  const blocks = input.template.content.blocks as TemplateBlock[];
  const beo = builder.beo;
  const own = layoutOf(input);
  const colors = beo && style.colors ? paletteOf(style.colors, style.accent) : null;
  if (colors || input.marks || placesSections(own) || marksLines(own)) {
    open();
    builder.body = flowSections({
      ...drawnSections(builder, input, values), opening: builder.body, width: contentWidthPt(style), gap: colors ? LOOK.gap : 18, dropsBreaks: Boolean(beo), named: Boolean(input.marks), look: lineSizes(input),
    });
  } else if (beo) {
    open();
    for (const entry of beoPrintedSections(blocks, input.document, values)) builder.beoEntry(entry, beo);
  } else
    for (const block of blocks) {
      if (!(block.kind === "locked" && block.repeat)) open();
      builder.block(block);
    }
  open();
  // No page break at the end (nothing follows it).
  while (builder.body.at(-1)?.kind === "pageBreak") builder.body.pop();
  const inch = (value: number) => Math.round(value * PT_PER_IN * 10) / 10;
  const day = beo && recordsOf(input.document)?.summary.date;
  const date = day ? formatBusinessWeekdayDate(day) : values.date?.trim();
  const footer = colors ? ["BEO", input.title.trim(), date, input.printedAt && `Printed at ${input.printedAt}`].filter(Boolean).join(" · ") : "";
  return {
    header: builder.header,
    // A BEO's page header prints on page 1 only, but on every page in its band; a
    // proposal's repeats.
    ...(beo && !colors && { headerFirstPageOnly: true }),
    ...(builder.look && { banner: builder.look.banner(input.company?.trim() ?? "", input.images?.logo) }),
    footer: colors ? [paragraph([text(footer, { size: 7, color: colors.quiet })])]
      : input.printedAt ? [paragraph([text(`Printed at ${input.printedAt}`, { size: 9 })], { align: "right" })] : [],
    body: builder.body,
    page: {
      margins: { top: inch(style.margins.top), bottom: inch(style.margins.bottom), left: inch(style.margins.side), right: inch(style.margins.side) },
      font: style.bodyFont,
      headingFont: style.headingFont,
      fontSize: colors ? LOOK.fontSize : BASE_SIZE,
      color: hex(style.accent),
      watermark: input.images?.watermark ? { image: input.images.watermark, opacity: style.watermarkOpacity } : null,
      pageNumbers: colors ? "of" : true,
      ...(colors && { footerLine: colors.line, listIndent: LOOK.listIndent }),
    },
  };
}
