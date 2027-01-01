import { rentalProviderLabels, rentalProviders } from "./beo";
import { beoWhen, type BeoSectionKey } from "./beo-document";
import { paletteOf, timeParts } from "./beo-look";
import { recordsOf, TBD } from "./beo-servings";
import { listNumbers, numberLabel, plainText, rowSections, type DocBlock, type DocCell, type DocImage, type DocInline, type DocParagraph, type DocRun, type DocTable } from "./doc-model";
import { eventTabLabels } from "./event-tabs";
import type { GuestRestrictions } from "./guest-restrictions";
import { formatPhone } from "./phone";
import { printedSections, renderValues, type RenderInput } from "./proposal-model";
import type { PullListKey } from "./pull-list";
import type { TagTone } from "./restriction-icons";
import type { StructuredDocument } from "./structured-document";
import { addLocalDays, formatBusinessDate, formatBusinessWeekdayDate, parseTimeText, utcToBusinessTime, withoutYear } from "./time";

// A BEO's Details, for a phone: a card for each section of its document, with the
// document's own lines as rows that are read on a small screen. The lines come from
// the blocks the pages are drawn from, so the two always say the same.

export type DetailText = { text: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; link?: string; quiet?: boolean; open?: boolean };
// `lead` is the label of a fact or the time of a moment, `end` what stands at the
// right (a dish's servings), `under` the smaller lines below.
export type DetailLine = {
  kind: "fact" | "group" | "line" | "moment";
  key: string;
  lead: string;
  text: DetailText[];
  under: DetailText[][];
  end: string;
  // A plain one says who brings a rental.
  tags: { label: string; tone: TagTone | "plain" }[];
  check: boolean | null;
  // What a list has before it: a bullet, or its number.
  mark: string;
  level: number;
};
export type DetailPicture = { image: DocImage; caption: string };
export type DetailRow = DetailLine | { kind: "pictures"; pictures: DetailPicture[] } | { kind: "rule" };

export type DetailMoment = { id: string; day: string; time: string; until: string; what: string; under: string[]; marked: boolean; from: string | null; to: string | null };
export type DetailPullLine = { id: string | null; name: string; quantity: string; place: string; pulled: boolean; loaded: boolean };
export type DetailPullList = { list: PullListKey | null; name: string; sections: { name: string; lines: DetailPullLine[] }[] };
export type DetailPeople = {
  venue: { name: string; address: string } | null;
  client: { name: string; contact: string; phone: string; email: string } | null;
  captain: { name: string; phone: string } | null;
};
export const detailKinds = ["summary", "schedule", "restrictions", "food", "drinks", "staff", "pull_lists", "setup", "photos", "other"] as const;
export type DetailKind = (typeof detailKinds)[number];
export type DetailCard = {
  id: string;
  kind: DetailKind;
  // The document's name for it.
  name: string;
  rows: DetailRow[];
  // Whether the numbers at the right are servings.
  servings: boolean;
  restrictions: GuestRestrictions | null;
};
export type BeoDetails = {
  cards: DetailCard[];
  people: DetailPeople;
  schedule: DetailMoment[];
  // The event's day as the entries name another one, once one does.
  eventDay: string;
  pullLists: DetailPullList[];
};

const kindOf: Partial<Record<BeoSectionKey, DetailKind>> = {
  summary: "summary", timeline: "schedule", restrictions: "restrictions", menu: "food", drinks: "drinks", staff: "staff", pull_lists: "pull_lists", setup: "setup", photos: "photos",
};
// The order a crew asks for a summary's facts in.
const summaryOrder = ["date", "guests", "event", "set-up", "breakdown", "food-ready", "type", "transportation", "components"];
// What the Venue and Client blocks say in place of a row.
const inPeople = new Set(["summary:address", "summary:client", "summary:contact", "summary:email"]);

// --- From the document's blocks --------------------------------------------------------

const line = (change: Partial<DetailLine>): DetailLine => ({ kind: "line", key: "", lead: "", text: [], under: [], end: "", tags: [], check: null, mark: "", level: 0, ...change });
const words = (texts: readonly DetailText[]) => texts.map((one) => one.text).join("");
const isBlank = (texts: readonly DetailText[]) => !words(texts).trim();
const isText = (part: DocInline): part is DocRun => part.kind === "text";
const srcOf = (block: DocParagraph | undefined) => block?.content.find((part): part is DocRun => isText(part) && part.src !== undefined)?.src ?? "";
const cellText = (cell: DocCell | undefined) => (cell ? plainText(cell.blocks).trim() : "");

class Rows {
  constructor(private readonly quiet: string | null) {}

  private texts(parts: readonly DocInline[]): DetailText[] {
    const texts = parts.filter(isText).map((run): DetailText => ({
      text: run.text.replace(/\s+/g, " "), ...(run.bold && { bold: true }), ...(run.italic && { italic: true }), ...(run.underline && { underline: true }), ...(run.strike && { strike: true }),
      ...(run.link && { link: run.link }), ...(this.quiet && run.color === this.quiet && { quiet: true }), ...(run.boxed && { open: true }),
    })).filter((one) => one.text);
    while (texts.length && !texts[0].text.trim()) texts.shift();
    while (texts.length && !texts.at(-1)!.text.trim()) texts.pop();
    if (!texts.length) return [];
    texts[0].text = texts[0].text.trimStart();
    texts.at(-1)!.text = texts.at(-1)!.text.trimEnd();
    return texts;
  }

  paragraph(block: DocParagraph, number: number | null = null): DetailRow[] {
    const lines: DocInline[][] = [[]];
    for (const part of block.content) if (part.kind === "lineBreak") lines.push([]); else lines.at(-1)!.push(part);
    const pictures = block.content.filter((part): part is DocImage => part.kind === "image");
    const tags = block.content.flatMap((part) => (part.kind === "tag" ? [{ label: part.text, tone: part.warns ? "allergy" as const : "dietary" as const }] : []));
    const [text = [], ...under] = lines.map((parts) => this.texts(parts)).filter((one) => !isBlank(one));
    const drawn = block.content.find((part) => part.kind === "check");
    // The plain look writes its boxes as text.
    const typed = /^\[([x ])\] /.exec(text[0]?.text ?? "");
    const said = typed ? [{ ...text[0], text: text[0].text.slice(typed[0].length) }, ...text.slice(1)] : text;
    const check = drawn ? drawn.on : typed ? typed[1] === "x" : null;
    const own: DetailRow[] = pictures.length ? [{ kind: "pictures", pictures: pictures.map((image) => ({ image, caption: "" })) }] : [];
    if (isBlank(said) && !tags.length) return own;
    const list = block.list;
    const [label] = said;
    if (list?.type === "arrow" && label?.bold && /:\s*$/.test(label.text))
      return [line({ kind: "fact", key: srcOf(block), lead: label.text.replace(/:\s*$/, ""), text: said.slice(1).map((one, index) => (index ? one : { ...one, text: one.text.trimStart() })), under }), ...own];
    return [line({
      kind: block.heading || (block.keepWithNext && label?.bold) ? "group" : "line", key: srcOf(block), text: said, under, tags, check, end: words(this.texts(block.end ?? [])),
      ...(list && { level: list.level, mark: list.type === "number" && number !== null ? numberLabel(number, list.level) : "•" }),
    }), ...own];
  }

  // Everything in a cell, one line under another. A text beside a picture is its caption.
  private stacked(cell: DocCell): DetailRow[] {
    const rows = cell.blocks.flatMap((block) => this.paragraph(block));
    const pictures = rows.flatMap((row) => (row.kind === "pictures" ? row.pictures : []));
    if (!pictures.length) return rows;
    const caption = rows.flatMap((row) => (row.kind === "line" ? [words(row.text)] : [])).join(" ");
    return [{ kind: "pictures", pictures: pictures.map((picture) => ({ ...picture, caption })) }];
  }
  private first(cell: DocCell | undefined): DetailLine | undefined {
    return cell?.blocks.flatMap((block) => this.paragraph(block)).find((row): row is DetailLine => row.kind !== "pictures" && row.kind !== "rule");
  }
  // The lines of a cell under its first one.
  private rest(cell: DocCell): DetailText[][] {
    return cell.blocks.flatMap((block) => this.paragraph(block)).flatMap((row, index) => (row.kind === "pictures" || row.kind === "rule" ? [] : [...(index ? [row.text] : []), ...row.under]));
  }

  table(table: DocTable, section: BeoSectionKey | null): DetailRow[] {
    // The guest restrictions have a block of their own, and the schedule is read row
    // by row (scheduleOf).
    if (table.frame || table.rail) return [];
    const [head, ...body] = table.rows;
    const heads = head?.cells.length && head.cells.every((one) => one.header) ? head.cells.map(cellText) : null;
    return (heads ? body : table.rows).flatMap(({ cells }): DetailRow[] => {
      const key = srcOf(cells[0]?.blocks[0]);
      if (key.startsWith("timeline:")) return [];
      if (heads && cells.length === 1) {
        const first = this.first(cells[0]);
        return first ? [{ ...first, kind: "group", under: this.rest(cells[0]) }] : [];
      }
      if (section === "run_of_show") {
        const [time, cue, owner, notes] = cells.map(cellText);
        return [line({ kind: "moment", key, lead: time, text: [{ text: cue, bold: true }], under: [owner, notes].filter(Boolean).map((text) => [{ text, quiet: true }]) })];
      }
      if (section === "rental_division") return [this.rental(key, cells)];
      const pictures = cells.some((one) => one.blocks.some((block) => block.content.some((part) => part.kind === "image")));
      if (heads && (heads.length > 2 || pictures || !cellText(cells[1]))) {
        const [first, ...others] = cells;
        const top = this.first(first);
        const said = heads.length > 2 ? others.flatMap((one, index) => (cellText(one) ? [`${heads[index + 1]}: ${cellText(one)}`] : [])).join(" · ") : "";
        return [
          ...(top ? [{ ...top, text: top.text.map((one) => ({ ...one, bold: true })), under: [...this.rest(first), ...(said ? [[{ text: said, quiet: true }]] : [])] }] : []),
          ...(heads.length > 2 ? [] : others.flatMap((one) => this.stacked(one))),
        ];
      }
      if (cells.length === 2 && !pictures && cellText(cells[0]) && (heads || cells.every((one) => one.blocks.length === 1)))
        return [line({ kind: "fact", key: srcOf(cells[1].blocks[0]) || key, lead: cellText(cells[0]), text: this.first(cells[1])?.text ?? [], under: this.rest(cells[1]) })];
      return cells.flatMap((one) => this.stacked(one));
    });
  }
  // An item, how many, and who brings it.
  private rental(key: string, cells: DocCell[]): DetailLine {
    const [item, quantity, ...others] = cells;
    const marks = others.slice(0, -1);
    const by = marks.length === rentalProviders.length ? rentalProviders.filter((_, index) => cellText(marks[index]) === "[x]").map((one) => rentalProviderLabels[one]) : [];
    const [undecided, notes] = [marks.length === rentalProviders.length ? "" : cellText(marks[0]), cellText(others.at(-1))];
    return line({ key, text: [{ text: cellText(item), bold: true }], end: cellText(quantity), under: [undecided, notes].filter(Boolean).map((text) => [{ text, quiet: true }]), tags: by.map((label) => ({ label, tone: "plain" })) });
  }

  of(blocks: readonly DocBlock[], section: BeoSectionKey | null): DetailRow[] {
    const number = listNumbers();
    const rows = flat(blocks).flatMap((block): DetailRow[] => {
      const count = number(block);
      if (block.kind === "paragraph") return this.paragraph(block, count);
      if (block.kind === "table") return this.table(block, section);
      return block.kind === "rule" ? [{ kind: "rule" }] : [];
    });
    // Pictures that follow each other are one row of pictures.
    return rows.reduce<DetailRow[]>((all, row) => {
      const last = all.at(-1);
      if (row.kind === "pictures" && last?.kind === "pictures") all[all.length - 1] = { kind: "pictures", pictures: [...last.pictures, ...row.pictures] };
      else all.push(row);
      return all;
    }, []);
  }
}

// The blocks of a section one under the other, also where the page has them side by side.
const flat = (blocks: readonly DocBlock[]): DocBlock[] => blocks.flatMap((block) => (block.kind === "rows" ? flat(rowSections(block)) : block.kind === "section" ? flat(block.blocks) : [block]));
const isName = (block: DocBlock | undefined): block is DocParagraph => block?.kind === "paragraph" && Boolean(block.heading && block.heading <= 2);
const keysIn = (blocks: readonly DocBlock[]): string[] => flat(blocks).flatMap((block) =>
  (block.kind === "paragraph" ? [srcOf(block)] : block.kind === "table" ? block.rows.flatMap((row) => row.cells.flatMap((one) => one.blocks.map(srcOf))) : []));
const isSchedule = (key: string) => key.startsWith("timeline:") || key.startsWith("post-event:");

// --- The schedule ------------------------------------------------------------------------

// The day a row names, as a date: it is written without a year or a weekday in some
// BEOs, so it is looked for around the event.
function dateNamed(day: string, near: string): string | null {
  for (let away = 0; away <= 60; away += 1)
    for (const date of away ? [addLocalDays(near, -away), addLocalDays(near, away)] : [near])
      if ([formatBusinessDate(date), formatBusinessWeekdayDate(date), withoutYear(formatBusinessDate(date)), withoutYear(formatBusinessWeekdayDate(date))].includes(day)) return date;
  return null;
}
export function scheduleOf(document: StructuredDocument): DetailMoment[] {
  const { timeline, keyMoments } = document.beo!;
  const eventDay = recordsOf(document)?.summary.date ?? null;
  const listed = timeline.filter((row) => row.time.trim() || row.what.trim() || row.who.trim());
  // The day a row without one is on: the event's, and the next one once the times
  // pass midnight.
  let day = eventDay;
  let before = "";
  return listed.map((row, index): DetailMoment => {
    const { day: named, start, end } = timeParts(row.time);
    const [from, to] = [parseTimeText(start), end ? parseTimeText(end) : null];
    if (named) [day, before] = [eventDay && dateNamed(named, eventDay), ""];
    else if (index && timeParts(listed[index - 1].time).day) [day, before] = [eventDay, ""];
    if (from) {
      if (!named && day && before >= "12:00" && from < "12:00") day = addLocalDays(day, 1);
      before = from;
    }
    const starts = day && from ? `${day}T${from}` : null;
    return {
      id: row.id, day: named, time: start,
      // One thing ends as the next starts, unless it says so.
      until: end === timeParts(listed[index + 1]?.time ?? "").start ? "" : end,
      what: row.what.trim(), under: row.who.trim().split(/\r?\n/).filter((one) => one.trim()), marked: keyMoments.includes(row.id),
      from: starts, to: starts && to ? `${to <= from! ? addLocalDays(day!, 1) : day}T${to}` : null,
    };
  });
}

// While the event is on, when the entry of now started: the last one to have. Null
// before the first entry, once the event and its last entry are over, and with no
// times to go by.
export function momentNow(schedule: readonly DetailMoment[], document: StructuredDocument, now: Date): string | null {
  const { date, time } = utcToBusinessTime(now);
  const at = `${date}T${time}`;
  const starts = schedule.flatMap((one) => one.from ?? []).sort();
  const summary = recordsOf(document)?.summary;
  const ends = summary?.endTime ? `${summary.endTime <= summary.startTime ? addLocalDays(summary.date, 1) : summary.date}T${summary.endTime}` : "";
  const over = [ends, ...schedule.flatMap((one) => one.to ?? one.from ?? [])].sort().at(-1)!;
  if (!starts.length || at < starts[0] || at > over) return null;
  return starts.filter((one) => one <= at).at(-1) ?? null;
}

// --- The people and the pull lists ----------------------------------------------------------

function peopleOf(input: RenderInput): DetailPeople {
  const values: Partial<Record<string, string>> = renderValues(input);
  const value = (key: string) => (values[key] ?? "").trim();
  const records = recordsOf(input.document);
  const event = records?.event;
  const venue = { name: event?.venue.trim() ?? "", address: event?.address.trim() || (event?.venue.trim() ? "" : value("location")) };
  const name = value("clientName") || event?.client.trim() || "";
  const contact = event?.pointOfContact?.name.trim() ?? "";
  const client = { name, contact: contact.toLowerCase() === name.toLowerCase() ? "" : contact, phone: value("phone"), email: value("email") };
  const captain = records?.staff.productionLead?.trim() ?? "";
  return {
    venue: venue.name || venue.address ? venue : null,
    client: Object.values(client).some(Boolean) ? client : null,
    captain: captain ? { name: captain, phone: records?.staff.productionLeadPhone?.trim() ?? "" } : null,
  };
}
// What a row of the summary says that one of the blocks says too.
function saidByPeople({ venue, client }: DetailPeople): Set<string> {
  const phone = client?.phone ? formatPhone(client.phone) : "";
  return new Set([venue?.name, venue?.address, [venue?.name, venue?.address].filter(Boolean).join(", "), client?.name, client?.phone, phone, client?.email].filter((one): one is string => Boolean(one)));
}

function pullListsOf(input: RenderInput): DetailPullList[] {
  const content = input.document.beo?.content;
  if (!content) return [];
  const quantity = (one: { quantity: number | null; tbd: boolean }) => (one.tbd || one.quantity === null ? TBD : one.quantity.toLocaleString("en-US"));
  const { pullTables = [], pullLists = [] } = content;
  // The plain look prints the lines by where they are stored.
  const stored = new Map(input.template.content.style.colors ? [] : pullLists.flatMap(({ location, lines }) => lines.map((one) => [one.name, location] as const)));
  const place = (name: string, unload: string) => [stored.get(name), unload.trim()].filter(Boolean).join(" · ");
  if (pullTables.length)
    return pullTables.map(({ list, sections }) => ({
      list, name: eventTabLabels[list],
      sections: sections.map((section) => ({
        name: section.name ?? "", lines: section.lines.map((one) => ({ id: one.id, name: one.name, quantity: quantity(one), place: place(one.name, one.unload), pulled: one.pulled, loaded: one.loaded })),
      })),
    }));
  // A copy saved before the lists had sections.
  return pullLists.map(({ location, lines }) => ({
    list: null, name: location, sections: [{ name: "", lines: lines.map((one) => ({ id: null, name: one.name, quantity: quantity(one), place: one.unload.trim(), pulled: one.left, loaded: one.left })) }],
  }));
}

// --- The cards --------------------------------------------------------------------------------

export function beoDetails(input: RenderInput): BeoDetails {
  const { document, template } = input;
  const { style } = template.content;
  const colors = style.colors ? paletteOf(style.colors, style.accent) : null;
  const rows = new Rows(colors?.quiet ?? null);
  const { header, sections } = printedSections(input);
  const people = peopleOf(input);

  const cards: DetailCard[] = [];
  let restrictions = false;
  let scheduled = false;
  const after: DetailRow[] = [];
  for (const { id, name, key, blocks } of sections) {
    const own = isName(blocks[0]) ? blocks.slice(1) : blocks;
    if (flat(own).some((block) => block.kind === "table" && block.frame)) restrictions = true;
    const kind = (key && kindOf[key]) ?? "other";
    if (kind === "restrictions") continue;
    const timed = keysIn(own).some(isSchedule);
    if (timed) scheduled = true;
    let shown = rows.of(own, key);
    if (kind === "food" || kind === "drinks") shown = shown.map((row) => (colors && row.kind === "line" && row.text[0] ? { ...row, text: [{ ...row.text[0], bold: true }, ...row.text.slice(1)] } : row));
    // A summary can have the schedule under it, which has a card of its own.
    if (timed) {
      const [timeRows, others] = [shown.filter((row) => "key" in row && isSchedule(row.key)), shown.filter((row) => !("key" in row && isSchedule(row.key)))];
      after.push(...timeRows, ...(kind === "schedule" ? others : []));
      if (kind === "schedule") continue;
      shown = others;
    }
    if (kind === "staff") shown = shown.map(openSlot);
    if (kind === "pull_lists") shown = shown.filter((row) => row.kind === "pictures" || row.kind === "rule");
    cards.push({
      id, kind: kind !== "other" && cards.some((card) => card.kind === kind) ? "other" : kind, name, rows: shown, restrictions: null,
      servings: Boolean(isName(blocks[0]) && blocks[0].end?.length),
    });
  }

  const card = (kind: DetailKind, name: string): DetailCard => {
    const found = cards.find((one) => one.kind === kind);
    if (found) return found;
    const made: DetailCard = { id: kind, kind, name, rows: [], servings: false, restrictions: null };
    cards.push(made);
    return made;
  };
  const summary = card("summary", "Event Summary");
  // The document gives an email address where there is no phone, or where it is asked for.
  if (people.client?.phone && !summary.rows.some((row) => row.kind === "fact" && words(row.text) === people.client!.email)) people.client = { ...people.client, email: "" };
  summary.rows = [...summaryRows(input, summary.rows, people), ...headerRows(header.flatMap((block) => rows.paragraph(block)))];
  if (scheduled) card("schedule", "Schedule").rows = after;
  if (restrictions && document.beo?.restrictions) (cards.find((one) => one.kind === "food") ?? card("restrictions", "Guest Restrictions")).restrictions = document.beo.restrictions;
  const schedule = scheduled ? scheduleOf(document) : [];
  const date = recordsOf(document)?.summary.date;
  return {
    cards: detailKinds.flatMap((kind) => cards.filter((one) => one.kind === kind)),
    people, pullLists: cards.some((one) => one.kind === "pull_lists") ? pullListsOf(input) : [], schedule,
    eventDay: date && schedule.some((one) => one.day) ? formatBusinessDate(date) : "",
  };
}

// What the pages have over every section: a bold label with its lines under it.
function headerRows(rows: DetailRow[]): DetailRow[] {
  return rows.reduce<DetailRow[]>((all, row) => {
    const last = all.at(-1);
    if (row.kind === "line" && row.text.every((one) => one.bold)) all.push({ ...row, kind: "fact", lead: words(row.text), text: [] });
    else if (row.kind === "line" && last?.kind === "fact") all[all.length - 1] = last.text.length ? { ...last, under: [...last.under, row.text] } : { ...last, text: row.text };
    else all.push(row);
    return all;
  }, []);
}
// The plain look writes a slot nobody has as text.
function openSlot(row: DetailRow): DetailRow {
  if (row.kind !== "line") return row;
  const last = row.text.at(-1);
  if (!last || last.open || !/\bOPEN$/.test(last.text)) return row;
  return { ...row, text: [...row.text.slice(0, -1), { ...last, text: last.text.slice(0, -4) }, { text: "OPEN", bold: true, open: true }].filter((one) => one.text) };
}

function summaryRows(input: RenderInput, rows: DetailRow[], people: DetailPeople): DetailRow[] {
  const said = saidByPeople(people);
  const place = (row: DetailRow) => {
    const at = row.kind === "fact" ? summaryOrder.indexOf(row.key.replace(/^summary:/, "")) : -1;
    return at < 0 ? summaryOrder.length : at;
  };
  const kept = rows.filter((row) => row.kind !== "fact" || !(inPeople.has(row.key) || said.has(words(row.text))));
  // The plain look has the day and the time under its title, not among the facts.
  const when = input.template.content.style.colors ? [] : beoWhen(input.document, renderValues(input)).split(" · ").filter(Boolean);
  const facts = when.map((value, index) => line({ kind: "fact", key: `when:${index}`, lead: index || !/\d{4}|\d\//.test(value) ? "Time" : "Date", text: [{ text: value }] }));
  return [...facts, ...kept.filter((row) => row.kind !== "fact" || !when.includes(words(row.text))).sort((a, b) => place(a) - place(b))];
}
