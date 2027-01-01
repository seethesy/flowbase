import { ANNOTATED_GROUP, areaPhotoGroups, isDrinkCourse, NOT_DECIDED, rentalProviderLabels, rentalProviders, timeRange, type BeoArea, type BeoContent } from "./beo";
import { beoMoreDetails, rentalDivisionLines, restrictionBlocks, runOfShowLines } from "./beo-model";
import { beoServingLines, dishKey, otherDrinkKey, packageKey, recordsOf, servingsOf, TBD } from "./beo-servings";
import {
  cell, paragraph, text,
  type DocBlock, type DocCell, type DocImage, type DocInline, type DocModel, type DocParagraph, type DocRun, type DocSection, type DocTable, type DocTableRow,
} from "./doc-model";
import { fieldLabels, type EventPart, type FieldKey, type TemplateColors } from "./document-template";
import { servingsRate } from "./drinks";
import { eventTabLabels } from "./event-tabs";
import { formatPhone } from "./phone";
import { beoLineKey, drinkLineKeys } from "./structured-beo";
import type { BeoAreaPhoto, StructuredDocument } from "./structured-document";
import { formatBusinessDate, formatBusinessTime, formatBusinessWeekdayDate } from "./time";

// A BEO in color: a band across every page, each section under its name in a band
// of its own, and the event's records in the look that goes with them. Which
// sections print and where they stand is decided in shared/proposal-model.ts.

// --- Colors ------------------------------------------------------------------------

const channels = (hex: string) => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
const toHex = (values: number[]) => values.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0")).join("");
// A color with so much white, or black, in it.
const lighter = (hex: string, share: number) => toHex(channels(hex).map((value) => value + (255 - value) * share));
const darker = (hex: string, share: number) => toHex(channels(hex).map((value) => value * (1 - share)));
const isDark = (hex: string) => { const [r, g, b] = channels(hex); return 0.299 * r + 0.587 * g + 0.114 * b < 150; };
const onColor = (hex: string) => (isDark(hex) ? "ffffff" : "1b211e");

export type Palette = ReturnType<typeof paletteOf>;
export function paletteOf(colors: TemplateColors, accent: string) {
  const [header, heading, tint, alert, words] = [colors.header, colors.heading, colors.tint, colors.alert, accent].map((one) => one.replace(/^#/, "").toLowerCase());
  return {
    words, header, onHeader: onColor(header), heading, onHeading: onColor(heading), tint, alert,
    quiet: lighter(words, 0.32), name: darker(heading, 0.25), key: lighter(heading, 0.8), line: lighter(heading, 0.86), rail: lighter(heading, 0.5), alertTint: lighter(alert, 0.88),
  };
}

// --- Measures, in points ---------------------------------------------------------------

export const LOOK = { fontSize: 8.5, small: 6.9, caps: 7, tag: 7.5, gap: 16.6, space: 9, listIndent: 11 } as const;
const INDENT = 7;
const LINE_GAP = 2.3;
const LABEL = 75;

export type LookInput = {
  document: StructuredDocument;
  values: Partial<Record<string, string>>;
  palette: Palette;
  // The width the section has, in points.
  width: number;
  photo: (photo: { id: string }) => DocImage | undefined;
};

export class BeoLook {
  constructor(private readonly input: LookInput) {}
  private get colors() {
    return this.input.palette;
  }
  private get document() {
    return this.input.document;
  }
  private get beo() {
    return this.input.document.beo!;
  }

  // --- Pieces ------------------------------------------------------------------------

  // A text with the key that names it, so its style and place outlive its words.
  private words(key: string, value: string, style: Omit<DocRun, "kind" | "text"> = {}) {
    return text(value, { ...style, src: key, at: 0 });
  }
  private quiet(key: string, value: string, style: Omit<DocRun, "kind" | "text"> = {}) {
    return this.words(key, value, { color: this.colors.quiet, ...style });
  }
  private caps(value: string, color: string, bold = true) {
    return text(value.toUpperCase(), { bold, size: LOOK.caps, spacing: 0.7, color });
  }
  // A section's name in its band, with a word at its right end.
  band(title: string, end?: string): DocParagraph {
    const { heading, onHeading } = this.colors;
    return paragraph([this.caps(title, onHeading)], {
      heading: 2, band: { fill: heading, color: onHeading }, spaceBefore: LOOK.space, spaceAfter: 6, ...(end && { end: [this.caps(end, onHeading, false)] }),
    });
  }
  // A course's, a package's or a list's name.
  private group(key: string, title: string, detail = "", end = ""): DocParagraph {
    return paragraph([
      this.words(key, title, { bold: true, color: this.colors.name }), ...(detail ? [text(" · ", { color: this.colors.quiet }), this.quiet(`${key}:detail`, detail)] : []),
    ], {
      keepWithNext: true, spaceBefore: 5, spaceAfter: LINE_GAP, ...(end && { end: [this.words(`${key}:servings`, end, { bold: true, color: this.colors.name })] }),
    });
  }
  private tag(label: string, alert = false): DocInline {
    const { name, tint, alert: red, alertTint } = this.colors;
    return { kind: "tag", text: label, size: 6.3, plain: true, color: alert ? red : name, fill: alert ? alertTint : tint, ...(alert && { warns: true }) };
  }
  // A dish or a drink: its note and tags beside it when they all fit on its line,
  // else the note under it.
  private item(line: { key: string; name: string; note?: string; allergens?: readonly string[]; dietary?: readonly string[]; servings?: string; indent?: number }): DocParagraph {
    const tags = [...(line.allergens ?? []).map((one) => this.tag(/allergy$/i.test(one) ? one : `${one} Allergy`, true)), ...(line.dietary ?? []).map((one) => this.tag(one))]
      .flatMap((one): DocInline[] => [text("  "), one]);
    const name = this.words(line.key, line.name);
    const notes = (line.note ?? "").trim().split(/\r?\n/).map((one) => one.trim()).filter(Boolean);
    const note = (value: string) => this.quiet(`${line.key}:note`, value);
    return paragraph([name, ...tags, ...notes.flatMap((one): DocInline[] => [{ kind: "lineBreak" }, note(one)])], {
      ...(notes.length === 1 && { oneLine: [name, text(" · ", { color: this.colors.quiet }), note(notes[0]), ...tags] }),
      indent: line.indent ?? INDENT, spaceAfter: LINE_GAP, keepLines: true,
      ...(line.servings && { end: [this.words(`${line.key}:servings`, line.servings, { bold: true })] }),
    });
  }
  private lines(key: string, value: string, options: Omit<DocParagraph, "kind" | "content"> = {}, quiet = false): DocParagraph[] {
    return value.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => paragraph([this.words(`${key}:${index}`, line.trimEnd(), quiet ? { color: this.colors.quiet } : {})], { spaceAfter: LINE_GAP, ...options }));
  }
  private bullets(key: string, value: string): DocParagraph[] {
    return value.split(/\r?\n/).map((line) => line.replace(/^\s*[-•*]\s+/, "").trim()).filter(Boolean)
      .map((line, index) => paragraph([this.words(`${key}:${index}`, line)], { list: { type: "bullet", level: 0 }, spaceAfter: 1.5 }));
  }
  // A table with a light head and a thin line under each row.
  private table(head: string[], widths: number[], rows: DocTableRow[], options: Partial<DocTable> = {}): DocTable {
    const { tint, name, line } = this.colors;
    return {
      kind: "table", borders: false, widths, line, pad: { x: 5.5, y: 3.4 }, spaceBefore: 0, spaceAfter: 4, flows: true, wholeHeads: true,
      rows: [{ cells: head.map((one) => cell([paragraph([text(one.toUpperCase(), { size: 6.4, spacing: 0.6, color: name, bold: false })])], { header: true, fill: tint })) }, ...rows], ...options,
    };
  }
  private open(key: string) {
    return this.words(key, "OPEN", { bold: true, color: this.colors.alert, boxed: true });
  }
  // A picture no larger than a place for it.
  private picture(photo: BeoAreaPhoto | { id: string; caption: string }, width: number, height: number, alt = ""): DocImage | null {
    const image = this.input.photo(photo);
    if (!image) return null;
    const scale = Math.min(1, (width / 0.75) / image.width, (height / 0.75) / image.height);
    return { ...image, width: Math.round(image.width * scale), height: Math.round(image.height * scale), alt: photo.caption || image.alt || alt };
  }

  // --- The page ------------------------------------------------------------------------

  title(name: string): DocBlock[] {
    return [
      paragraph([this.caps("Banquet Event Order", this.colors.heading)], { keepWithNext: true, spaceAfter: 1 }),
      ...(name ? [paragraph([this.words("title", name, { bold: true, size: 17 })], { heading: 1, spaceBefore: 0, spaceAfter: 1 })] : []),
    ];
  }
  banner(company: string, logo: DocImage | null | undefined): NonNullable<DocModel["banner"]> {
    return { fill: this.colors.header, color: this.colors.onHeader, logo, name: company };
  }

  // --- Event Summary ---------------------------------------------------------------------

  // The twelve rows in their two columns. What the team still has to settle reads
  // TBD; another row with no value is left out.
  summaryRows(): { left: SummaryRow[]; right: SummaryRow[] } {
    const { values } = this.input;
    const records = recordsOf(this.document);
    const { event, summary } = records ?? {};
    const value = (key: string) => (values[key] ?? "").trim();
    const contact = event?.pointOfContact?.name.trim() ?? "";
    const client = value("clientName") || event?.client || "";
    const place = event ? [event.venue, event.address].map((one) => one.trim()).filter((one, index, all) => one && all.indexOf(one) === index).join(", ") : "";
    const range = (start: string | null | undefined, end: string | null | undefined) => spaced(timeRange(start ? formatBusinessTime(start) : null, end ? formatBusinessTime(end) : null)) || (start ? formatBusinessTime(start) : "");
    const kept = (rows: [string, string, string][]) => rows.flatMap(([key, label, words]): SummaryRow[] => (words ? [{ key: `summary:${key}`, label, value: words }] : []));
    return {
      left: kept([
        ["date", "Date", summary ? formatBusinessWeekdayDate(summary.date) : value("date")],
        ["address", "Address", place || value("location")],
        ["guests", "Guests", value("guestCount") || (summary?.guestCount ? String(summary.guestCount) : "") || TBD],
        ["type", "Event Type", summary ? [summary.eventType, summary.serviceType, summary.foodServiceStyle].filter(Boolean).join(" · ") : value("eventType")],
        ["components", "Components", this.beo.components.trim()],
        ["transportation", "Transportation", this.beo.transportation.trim()],
      ]),
      right: kept([
        ["client", "Client", [client, contact && contact.toLowerCase() !== client.toLowerCase() ? contact : ""].filter(Boolean).join(" · ")],
        ["contact", "Contact", value("phone") ? formatPhone(value("phone")) : value("email")],
        ["food-ready", "Food Ready By", records?.foodSetup.leavesKitchenTime ? formatBusinessTime(records.foodSetup.leavesKitchenTime) : TBD],
        ["set-up", "Set Up", range(summary?.setupStart, summary?.setupEnd) || TBD],
        ["event", "Event", range(summary?.startTime, summary?.endTime) || value("time") || TBD],
        ["breakdown", "Breakdown", range(summary?.breakdownStart, summary?.breakdownEnd) || TBD],
      ]),
    };
  }
  private grid(rows: SummaryRow[], width: number): DocTable {
    return {
      kind: "table", borders: false, widths: [LABEL, Math.max(40, width - LABEL)], pad: { x: 0, y: 1.1 }, spaceBefore: 0, spaceAfter: 0,
      rows: rows.map((row) => ({ cells: [cell([paragraph([text(row.label, { color: this.colors.quiet })])]), cell([paragraph([this.words(row.key, row.value)])])] })),
    };
  }
  // A block of fields beside the Event Summary: what it lists.
  fields(fields: readonly FieldKey[]): DocBlock[] {
    const rows = fields.flatMap((key): SummaryRow[] => { const value = (this.input.values[key] ?? "").trim(); return value ? [{ key: `field:${key}`, label: fieldLabels[key], value }] : []; });
    return rows.length ? [this.grid(rows, this.input.width)] : [];
  }
  // `whole`: across the page, the second column in line with the sections beside
  // others below it. Of the template's fields, those that aren't a row already are
  // added.
  summary(whole: boolean, fields: readonly FieldKey[] = []): DocBlock[] {
    const { left, right } = this.summaryRows();
    const { values } = this.input;
    for (const key of ["email", "duration"] as const)
      if (fields.includes(key) && values[key]?.trim() && !(key === "email" && !values.phone)) right.push({ key: `summary:${key}`, label: fieldLabels[key], value: values[key].trim() });
    const grid = (rows: SummaryRow[], width: number) => this.grid(rows, width);
    if (!whole) return [grid([...left, ...right], this.input.width)];
    const share = 0.58;
    const section = (rows: SummaryRow[], width: number): DocSection => ({ kind: "section", id: "", blocks: rows.length ? [grid(rows, width)] : [] });
    const columns = this.input.width - LOOK.gap;
    return [{ kind: "rows", gap: LOOK.gap, spaceBefore: 0, rows: [{ left: section(left, columns * share), right: section(right, columns * (1 - share)), share }] }];
  }

  // --- Food and Drinks -------------------------------------------------------------------

  // What a dish, a package or a drink says: typed by hand, else its own.
  private servings(key: string) {
    this.given ??= new Map(beoServingLines(this.document).map((line) => [line.key, line.given]));
    return servingsOf(this.document, { key, given: this.given.get(key) ?? "" });
  }
  private given: Map<string, string> | null = null;

  food(kitchenNotes: readonly { group: string; note: string }[]): DocBlock[] {
    const { beo, document } = this;
    const restrictions = beo.restrictions ? restrictionBlocks(beo.restrictions, LOOK.tag) : [];
    const event = beo.content && !beo.builtFrom ? beo.content : null;
    if (event)
      return [...restrictions, ...event.foodSetup.courses.filter((course) => !isDrinkCourse(course.course)).flatMap((course) => this.course(course))];
    const noteOf = (key: string) => (beo.lineNotes[key] ?? "").trim();
    const groups = [...new Set([...document.catering.menuItems.filter((item) => item.name.trim()).map((item) => item.group.trim()), ...kitchenNotes.map((one) => one.group.trim())])];
    return [
      ...restrictions,
      ...groups.flatMap((group): DocBlock[] => [
        ...(group ? [this.group(`course:${group}`, group)] : []),
        ...document.catering.menuItems.filter((item) => item.name.trim() && item.group.trim() === group)
          .map((item) => this.item({ key: dishKey(item), name: item.name.trim(), note: noteOf(beoLineKey.menu(item)), servings: this.servings(dishKey(item)) })),
        ...kitchenNotes.filter((one) => one.group.trim() === group)
          .map((one) => paragraph([text("Kitchen notes: ", { bold: true }), this.quiet(`kitchen:${group}`, one.note)], { indent: INDENT, spaceAfter: LINE_GAP })),
      ]),
      ...document.catering.customItems.filter((item) => item.name.trim()).map((item) => this.item({
        key: beoLineKey.custom(item), name: item.name.trim(), note: [item.details.trim(), noteOf(beoLineKey.custom(item))].filter(Boolean).join("\n"),
      })),
    ];
  }
  private course({ course, lines }: BeoContent["foodSetup"]["courses"][number]): DocBlock[] {
    return [
      ...(lines.length ? [this.group(`course:${course}`, course)] : []),
      ...lines.map((line) => this.item({
        key: dishKey(line), name: line.name, note: line.notes, allergens: line.allergens, dietary: line.dietaryTags, servings: this.servings(dishKey(line)),
      })),
    ];
  }

  // A package's servings are on its own line; the drinks under it have their notes.
  drinks(): DocBlock[] {
    const { beo, document } = this;
    const event = beo.content && !beo.builtFrom ? beo.content : null;
    const off = beo.leftOut.includes("drinks") || (event?.drinks && !event.drinks.shown);
    const none = [paragraph([this.quiet("drinks:none", "No Drinks Added")], { spaceAfter: LINE_GAP })];
    if (off) return none;
    const pack = (id: string, name: string, rate: string, items: { key: string; name: string; note: string }[]): DocBlock[] => [
      { ...this.group(packageKey({ id }), name, rate, this.servings(packageKey({ id }))), ...(!items.length && { keepWithNext: false }) },
      ...items.map((item) => this.item(item)),
    ];
    if (!event) {
      const packs = recordsOf(document)?.drinks?.packages ?? [];
      const blocks = document.drinks.filter((one) => one.name.trim() || one.lines.some((line) => line.trim())).flatMap((one) => {
        const keys = drinkLineKeys(one);
        const id = one.packageId ?? one.id;
        const rule = packs.find((other) => other.id === id)?.servings;
        return pack(id, one.name.trim(), rule ? servingsRate(rule) : "", one.lines.flatMap((line, at) =>
          (line.trim() ? [{ key: keys[at], name: line.trim(), note: (beo.lineNotes[keys[at]] ?? "").trim() }] : [])));
      });
      return blocks.length ? blocks : none;
    }
    if (!event.drinks) {
      const courses = event.foodSetup.courses.filter((course) => isDrinkCourse(course.course) && course.lines.length);
      return courses.length ? courses.flatMap((course) => this.course(course)) : none;
    }
    const { packages, others } = event.drinks;
    const blocks = [
      ...packages.flatMap((one) => pack(one.id, one.name, one.servings ? servingsRate(one.servings) : "", one.items.map((item, index) => ({
        key: `drink:${one.id}:${item.ref || `#${index}`}`, name: item.name, note: [item.backupFor ? `backup for ${item.backupFor}` : "", item.note.trim()].filter(Boolean).join(". "),
      })))),
      ...(others.length ? [this.group("others", "Other Drinks"), ...others.map((item) => this.item({ key: otherDrinkKey(item), name: item.name, servings: this.servings(otherDrinkKey(item)) }))] : []),
    ];
    return blocks.length ? blocks : none;
  }

  // --- Schedule and Staff ------------------------------------------------------------------

  schedule(): DocBlock[] {
    const { name, key: marked, rail, heading } = this.colors;
    const keys = new Set(this.beo.keyMoments);
    const listed = this.beo.timeline.filter((row) => row.time.trim() || row.what.trim() || row.who.trim());
    const rows = listed.map((row, index): DocTableRow => {
      const { day, start, end: until } = timeParts(row.time);
      // One thing ends as the next starts, unless it says so.
      const end = until === timeParts(listed[index + 1]?.time ?? "").start ? "" : until;
      const key = keys.has(row.id);
      const id = `timeline:${row.id}`;
      const detail = [end && `until ${end}`, row.who.trim()].filter(Boolean).join(" · ");
      const small = (part: string, value: string) => paragraph([this.quiet(`${id}:${part}`, value, { size: LOOK.small })]);
      return {
        dot: key ? "filled" : "open",
        cells: [
          cell([paragraph([this.words(`${id}:time`, start, { bold: true })]), ...(day ? [small("day", day)] : [])]),
          cell([
            paragraph([this.words(id, row.what.trim(), key ? { bold: true, color: name, highlight: marked } : {})]),
            ...detail.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => small(index ? `who-${index}` : "who", line)),
          ]),
        ],
      };
    });
    const after = this.beo.postEvent.trim();
    return [
      ...(rows.length ? [{ kind: "table", borders: false, widths: [50, Math.max(60, this.input.width - 67)], pad: { x: 0, y: 1.2 }, rail: { line: rail, dot: heading }, spaceBefore: 0, spaceAfter: 2, flows: true, rows } as DocTable] : []),
      ...(after ? [paragraph([text("Post Event: ", { bold: true }), ...after.split(/\r?\n/).flatMap((line, index): DocInline[] => [...(index ? [{ kind: "lineBreak" } as const] : []), this.words(`post-event:${index}`, line)])], { spaceBefore: rows.length ? 5 : 0 })] : []),
    ];
  }

  staff(): DocBlock[] {
    const { beo, document } = this;
    const event = beo.content && !beo.builtFrom ? beo.content : null;
    const row = (key: string, position: string, person: DocInline[], note = ""): DocTableRow => ({ cells: [
      cell([paragraph([this.words(`${key}:position`, position)])]),
      cell([paragraph(person), ...note.split(/\r?\n/).filter((line) => line.trim()).map((line) => paragraph([this.quiet(`${key}:note`, line.trim(), { size: LOOK.small })]))]),
    ] });
    const named = (key: string, name: string | null) => [name?.trim() ? this.words(key, name.trim(), { bold: true }) : this.open(key)];
    const table = (rows: DocTableRow[]) => (rows.length ? [this.table(["Position", "Person"], [1, 1.5], rows)] : []);
    if (!event)
      return table(document.staffing.map((line) => row(`staff:${line.id}`, line.position,
        [this.words(`staff:${line.id}`, `${line.count} ${line.count === 1 ? "person" : "people"}`, { bold: true }), text(` · ${line.hours} ${line.hours === 1 ? "hour" : "hours"}`, { color: this.colors.quiet })],
        beo.lineNotes[beoLineKey.staff(line)] ?? "")));
    const { productionLead, assistantLeads, shifts } = event.staff;
    return table([
      ...(productionLead ? [row("staff:captain", "Captain", named("staff:captain", productionLead))] : []),
      ...assistantLeads.map((name, index) => row(`staff:assistant-${index}`, "Assistant", named(`staff:assistant-${index}`, name))),
      // When a shift works and what it does, over its people.
      ...shifts.flatMap((shift, index): DocTableRow[] => [
        ...(shifts.length === 1 && shift.kind === "event_day" && !shift.activities.trim() ? [] : [{ keep: true, cells: [cell([paragraph([
          text(shift.kindLabel, { bold: true, size: LOOK.small, color: this.colors.name }),
          this.quiet(`shift:${index}`, ` · ${formatBusinessDate(shift.date)}, ${spaced(timeRange(formatBusinessTime(shift.startTime), formatBusinessTime(shift.endTime)))}`, { size: LOOK.small }),
        ]), ...shift.activities.split(/\r?\n/).filter((line) => line.trim()).map((line, at) => paragraph([this.quiet(`shift:${index}:${at}`, line.trim(), { size: LOOK.small })]))], { colSpan: 2 })] }]),
        ...shift.slots.map((slot, at) => row(`staff:${slot.id || `${index}-${at}`}`, slot.label, named(`staff:${slot.id || `${index}-${at}`}`, slot.assignee))),
      ]),
    ]);
  }

  // --- What the team packs and sets up -----------------------------------------------------

  private check(on: boolean) {
    return cell([paragraph([{ kind: "check", on }])]);
  }
  // A heading across a table, over the rows it groups.
  private heading(words: string, columns: number, key?: string): DocTableRow {
    const { header, onHeader } = this.colors;
    const name = this.caps(words, onHeader);
    return { keep: true, cells: [cell([paragraph([key ? { ...name, src: key, at: 0 } : name], { align: "center" })], { colSpan: columns, fill: header })] };
  }
  private runOfShow(rows: BeoContent["runOfShow"]["rows"]): DocBlock[] {
    const head = ["Time", "Cue", "Owner", "Notes"];
    return [this.table(head, [1, 3, 1.5, 2], runOfShowLines(rows).map((line) => (line.kind === "heading" ? this.heading(line.words, head.length)
      : { cells: line.cells.map((value, at) => cell([paragraph([this.words(at ? `${line.key}:${at}` : line.key, value)])])) })))];
  }
  // Who brings each item. A line nobody is set to bring says so across the three marks.
  private rentalDivision(rows: BeoContent["rentalDivision"]["rows"]): DocBlock[] {
    const head = ["Item", "Qty", ...rentalProviders.map((one) => rentalProviderLabels[one]), "Notes"];
    return [this.table(head, [32, 10, 10.5, 8.5, 8.5, 30.5], rentalDivisionLines(rows).map((line) => (line.kind === "heading" ? this.heading(line.words, head.length, line.key) : { cells: [
      cell([paragraph([this.words(line.key, line.item)])]), cell([paragraph([this.words(`${line.key}:quantity`, line.quantity)])]),
      ...(line.marks?.map((on) => this.check(on)) ?? [cell([paragraph([this.quiet(`${line.key}:open`, NOT_DECIDED)])], { colSpan: line.columns })]),
      cell([paragraph([this.words(`${line.key}:notes`, line.notes)])]),
    ] })))];
  }

  private quantity(line: { quantity: number | null; tbd: boolean }) {
    return line.tbd || line.quantity === null ? TBD : line.quantity.toLocaleString("en-US");
  }
  pullLists(content: BeoContent): DocBlock[] {
    const widths = [8.2, 8.4, 7.4, 63, 13];
    const head = ["Pulled", "Loaded", "Qty", "Item", "Unload"];
    const line = (key: string, on: [boolean, boolean], one: { name: string; quantity: number | null; tbd: boolean; unload: string }): DocTableRow => ({ cells: [
      this.check(on[0]), this.check(on[1]), cell([paragraph([this.words(`${key}:quantity`, this.quantity(one))])]), cell([paragraph([this.words(key, one.name)])]), cell([paragraph([this.words(`${key}:unload`, one.unload)])]),
    ] });
    if (content.pullTables.length)
      return content.pullTables.flatMap(({ list, sections }): DocBlock[] => [
        this.group(`pull-list:${list}`, pullListNames[list]),
        this.table(head, widths, sections.flatMap((section): DocTableRow[] => [
          ...(section.name ? [this.heading(section.name, head.length)] : []),
          ...section.lines.map((one) => line(`pull:${one.id}`, [one.pulled, one.loaded], one)),
        ])),
      ]);
    // A copy saved before the lists had sections: by storage location.
    return content.pullLists.flatMap((list): DocBlock[] => [
      this.group(`pull-list:${list.location}`, list.location),
      this.table(head, widths, list.lines.map((one, index) => line(`pull:${list.location}:${index}`, [one.left, one.left], one))),
    ]);
  }

  private areaPhotos(area: BeoArea, groups: readonly string[]) {
    return groups.flatMap((group) => this.beo.areaPhotos.filter((photo) => photo.areaId === area.id && photo.group === group));
  }
  // The floor plan with its notes beside it.
  layout(content: BeoContent): DocBlock[] {
    const { areas, loadInNotes, parkingNotes } = content.layout;
    const share = 0.38;
    const side = this.input.width * share - 8;
    const blocks = areas.flatMap((area): DocBlock[] => {
      const images = this.areaPhotos(area, [ANNOTATED_GROUP, ...areaPhotoGroups.layout.map((one) => one.group)]).flatMap((photo) => this.picture(photo, side, 260, area.name) ?? []);
      const notes = this.bullets(`area:${area.id}`, area.notes);
      if (!images.length && !notes.length) return [];
      const name = this.group(`area:${area.id}`, area.name);
      if (!images.length) return [name, ...notes];
      return [name, {
        kind: "table", borders: false, widths: [share, 1 - share], pad: { x: 0, y: 3 }, spaceBefore: 0, spaceAfter: 4,
        rows: images.map((image, index) => ({ cells: [cell([paragraph([image])]), cell(index ? [] : notes.length ? notes : [paragraph("")])] })),
      }];
    });
    return [
      ...blocks,
      ...(loadInNotes.trim() ? [paragraph([text("Load-in: ", { bold: true }), this.words("load-in", loadInNotes.trim())])] : []),
      ...(parkingNotes.trim() ? [paragraph([text("Parking: ", { bold: true }), this.words("parking", parkingNotes.trim())])] : []),
    ];
  }

  // Each item with its quantity, its notes and its pictures.
  setup(): DocBlock[] {
    const { beo, document } = this;
    const content = beo.content;
    const side = this.input.width * 0.2 - 11;
    const row = (key: string, name: string, quantity: string, notes: string, images: DocImage[]): DocTableRow => ({ cells: [
      cell([
        paragraph([this.words(key, name, { bold: true })], { spaceAfter: 1.5 }),
        ...(quantity ? [paragraph([this.quiet(`${key}:quantity`, quantity)], { spaceAfter: 1.5 })] : []),
        // In a list, what is over its first item says how many and where.
        ...this.lines(`${key}:about`, notes.slice(0, listAt(notes)), { spaceAfter: 1.5 }, true),
        ...this.bullets(`${key}:note`, notes.slice(listAt(notes))),
      ]),
      cell(images.length ? images.map((image) => paragraph([image], { spaceAfter: 3 })) : [paragraph("")]),
    ] });
    const rows = [
      ...document.rentals.filter((line) => line.quantity > 0).map((line) => row(beoLineKey.setup(line), line.item, [line.quantity.toLocaleString("en-US"), line.details.trim()].filter(Boolean).join(" · "), beo.lineNotes[beoLineKey.setup(line)] ?? "", [])),
      ...(content?.setupCleanup.areas ?? []).flatMap((area) => {
        const images = this.areaPhotos(area, areaPhotoGroups.setup.map((one) => one.group)).flatMap((photo) => this.picture(photo, side, 90, area.name) ?? []);
        return images.length || area.notes.trim() ? [row(`area:${area.id}`, area.name, "", area.notes, images)] : [];
      }),
    ];
    return [
      ...this.lines("setup-details", content?.setupCleanup.setupDetails ?? ""),
      ...(rows.length ? [this.table(["Item", "Photo"], [0.8, 0.2], rows)] : []),
    ];
  }

  photos(photos: readonly { id: string; caption: string }[], perRow: number): DocBlock[] {
    const width = this.input.width / perRow - 6;
    const shown = photos.flatMap((photo) => { const image = this.picture(photo, width, 220); return image ? [{ photo, image }] : []; });
    const rows: DocTableRow[] = [];
    for (let at = 0; at < shown.length; at += perRow) {
      const cells: DocCell[] = shown.slice(at, at + perRow).map(({ photo, image }) => cell([
        paragraph([image], { spaceAfter: 2 }), ...(photo.caption.trim() ? [paragraph([this.words(`photo:${photo.id}`, photo.caption.trim())])] : []),
      ]));
      while (cells.length < perRow) cells.push(cell(""));
      rows.push({ cells });
    }
    return rows.length ? [{ kind: "table", borders: false, rows, pad: { x: 3, y: 3 }, spaceBefore: 0, spaceAfter: 4, flows: true }] : [];
  }

  part(part: EventPart, content: BeoContent): DocBlock[] {
    switch (part) {
      case "pull_lists": return this.pullLists(content);
      case "layout": return this.layout(content);
      case "details": return [this.grid(beoMoreDetails(content).map((row) => ({ ...row, key: `details:${row.key}` })), this.input.width)];
      case "notes": return this.lines("notes", content.notes.additionalNotes);
      case "run_of_show": return this.runOfShow(content.runOfShow.rows);
      case "rental_division": return this.rentalDivision(content.rentalDivision.rows);
      case "cleanup": return content.setupCleanup.cleanup.filter((group) => group.items.length).flatMap((group): DocBlock[] => [
        this.group(`cleanup:${group.section}`, group.section),
        ...group.items.map((item) => paragraph([{ kind: "check", on: item.checkedAt !== null }, text("  "), this.words(`check:${item.id}`, item.label)], { indent: INDENT, spaceAfter: LINE_GAP })),
      ]);
    }
  }
}

// Where the marked items of some notes start; 0 when none is marked, so all are items.
const listAt = (notes: string) => Math.max(0, notes.search(/^\s*[-•*]\s+/m));
const pullListNames = { rental: eventTabLabels.rental, bar: eventTabLabels.bar, misc: eventTabLabels.misc };
type SummaryRow = { key: string; label: string; value: string };
const spaced = (range: string) => range.replace("–", " – ");
// "Fri, Nov 13, 2:00 PM–5:00 PM": the day when it isn't the event's, the start and the end.
export function timeParts(time: string): { day: string; start: string; end: string } {
  const match = /^(?:(.+), )?(\d{1,2}:\d{2} [AP]M)(?:\s?–\s?(\d{1,2}:\d{2} [AP]M))?$/.exec(time.trim());
  return match ? { day: match[1] ?? "", start: match[2], end: match[3] ?? "" } : { day: "", start: time.trim(), end: "" };
}
