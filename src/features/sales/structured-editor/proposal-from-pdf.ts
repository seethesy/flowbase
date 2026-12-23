import { proposalDate, proposalTime } from "../../../../shared/beo-from-proposal";
import { blockTitle, fillTokens, pricedSectionLabels, rich, richText, type Adjustment, type PricedSection, type PublishedTemplate } from "../../../../shared/document-template";
import { eventHours, type CustomDrinkPackage } from "../../../../shared/drinks";
import type { PdfLayoutBlock } from "../../../../shared/pdf-layout";
import {
  estimatedBreakdown, rentalLineCents, sectionTotals, staffingLineCents,
  type DrinkPackageCopy, type RentalLine, type StructuredCatalog, type StructuredContext, type StructuredDocument,
} from "../../../../shared/structured-document";
import { renderValues } from "../../../../shared/proposal-model";
import { emailPattern, menuSubheading, phonePattern, startsWithTime, unbullet } from "../proposal-template-rules";

// A PDF proposal's lines as a structured document, for the first Edit of a
// proposal whose version is a PDF. Rules, no AI: a line goes to the section its
// heading names (schedule, menu, drinks, staffing, rentals, fees and totals); a
// line that only repeats what the editor already shows (the event's own
// details, the locked client text, a section's title) needs no place of its
// own. Every other line goes, in the PDF's order, to one custom section named
// Imported Content. Each line keeps a note of which of its words were placed,
// so a line only partly read goes to Imported Content too.
// Nothing is written: saving the editor makes the new version.

export const IMPORTED_CONTENT = "Imported Content";

export type PdfConversion = {
  document: StructuredDocument;
  // Lines placed in a section, and the paragraphs left in Imported Content.
  placed: number;
  unplaced: number;
  // The template blocks that took something from the PDF.
  blocks: ReadonlySet<string>;
};

type Area = PricedSection | "details" | "schedule" | "breakdown" | "contract" | "other";
type Row = { block: PdfLayoutBlock; label: string; raw: string; cents: number | null; percent: number | null };
type Breakdown = { previous: boolean; rows: Row[] };
type Pack = { id: string; name: string; alcoholic: boolean | null; lines: string[]; cents: number | null; linesCents: number; heading: PdfLayoutBlock | null };

const trim = (value: string) => value.replace(/\s+/g, " ").trim();
const words = (text: string): string[] =>
  text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/(\d),(?=\d{3})/g, "$1").match(/[\p{L}\p{N}]+(?:[.:]\p{N}+)*/gu) ?? [];
const norm = (text: string) => words(text).join(" ");
const same = (a: string, b: string | undefined) => Boolean(norm(a)) && norm(a) === norm(b ?? "");
const shouted = (text: string) => /[A-Z]/.test(text) && text === text.toUpperCase();
// "ALCOHOL PACKAGE" as a name: "Alcohol package".
const named = (text: string) => (shouted(text) ? text[0] + text.slice(1).toLowerCase() : text);

const amounts = (text: string) => [...text.matchAll(/\$\s*([\d,]+(?:\.\d{1,2})?)/g)].map((match) => Math.round(Number(match[1].replace(/,/g, "")) * 100));
const perGuestPrice = /\$\s*([\d,]+(?:\.\d{1,2})?)\s*(?:per|\/|a)\s*(?:guest|person|pp)\b/i;
// "45", "5 hours" and "$35/hr" as numbers; anything else is null.
const numberIn = (text: string | undefined) => {
  const number = (text ?? "").replace(/^\$\s*/, "").replace(/\s*(?:\/|per)?\s*(?:hours?|hrs?)\.?$/i, "").replace(/,/g, "");
  return /^\d+(?:\.\d+)?$/.test(number) ? Number(number) : null;
};
const centsIn = (text: string | undefined) => {
  const number = numberIn(text);
  return number === null ? null : Math.round(number * 100);
};

// The words that head each part, as a whole line.
const areaHeadings: [Area, RegExp][] = [
  ["drinks", /^(?:drinks?|beverages?|(?:open )?bar(?: package| service)?|(?:non[- ]?)?alcohol(?:ic)?(?: drinks?| beverages?| packages?)?)$/i],
  ["catering_quote", /^(?:menu|food|catering(?: quote)?|cocktail hour|dinner|desserts?|cake|optional add-ons)(?: menu| buffet| service| options?)?$/i],
  ["staffing", /^(?:staff|staffing)$/i],
  ["rentals", /^(?:rentals?|rental items|set ?up|equipment|(?:large |small )?decor|florals?)$/i],
  ["breakdown", /^(?:(?:new|updated|estimated) )?breakdown$|^previous pricing(?: total)?$/i],
  ["schedule", /^(?:event )?(?:schedule|timeline)$/i],
  ["contract", /^(?:contract|terms(?: (?:and|&) conditions)?|terms of service)$/i],
];
// The headings that say no more than the section's own title does.
const sectionTitles: Partial<Record<Area, RegExp>> = {
  catering_quote: /^(?:menu|food|catering(?: quote)?)$/i,
  drinks: /^(?:drinks?|beverages?)$/i,
  staffing: /^(?:staff|staffing)$/i,
  rentals: /^(?:rentals?|rental items|set ?up|equipment)$/i,
  breakdown: /^(?:(?:new|updated|estimated) )?breakdown$/i,
  schedule: /^(?:event )?(?:schedule|timeline)$/i,
};
// A breakdown row that is a section's total.
const sectionRows: [PricedSection, RegExp][] = [
  ["drinks", /^(?:drinks?|beverages?|(?:open )?bar|(?:non[- ]?)?alcohol(?:ic)?)\b/i],
  ["catering_quote", /^(?:food|menu|catering)\b/i],
  ["staffing", /^(?:total )?(?:staff|staffing|labor)\b/i],
  ["rentals", /^(?:rentals?|rental items|set ?up|equipment|decor|florals?)\b/i],
];
const totalRow = /^(?:total|total cost|grand total|estimated total|final total)$/i;
const subtotalRow = /^(?:sub-? ?total|total before (?:fees|tax|taxes)(?: .*)?)$/i;
const paymentRow = /\b(?:deposit|paid|payment|balance)\b/i;
const chargeRow = /service (?:fee|charge)|gratuity|discount|\btax\b/i;
const headerCell = /^(?:position|(?:hourly )?rate|(?:staff )?hours?|# ?of staff|#|count|qty|quantity|(?:rental )?items?|description|details?|(?:unit )?(?:price|cost)|cost per unit(?:\/set)?|per unit|category|amount|total)$/i;
const alcoholWords = /\b(?:wines?|beers?|cocktails?|liquors?|champagne|prosecco|spirits?|vodka|whiske?y|tequila|rum|gin|sangria|alcohol|alcoholic|open bar)\b/i;

const MAX = { menuItems: 300, customItems: 100, schedule: 50, staffing: 100, rentals: 300, adjustments: 20, packs: 20, packLines: 60, paragraphs: 1900, drinksCents: 100_000_00 };

// A sentence, not a dish or a drink.
const sentence = (text: string) => text.length > 120 || words(text).length > 14 || (/[.!?]$/.test(text) && words(text).length >= 6);

type Catalog = Pick<StructuredCatalog, "menuItems" | "rentals">;
type Columns = Record<"count" | "hours" | "rate" | "total" | "details", number>;
type Heading = { area: Area; bare: string; price: string };

export function* proposalFromPdf(blocks: readonly PdfLayoutBlock[], context: StructuredContext, catalog: Catalog | null): Generator<void, PdfConversion> {
  const reader = new Reader(blocks, context, catalog);
  yield* reader.read();
  reader.sectionPrices();
  reader.charges();
  return yield* reader.rest();
}

class Reader {
  private readonly template;
  private readonly values: Record<string, string | undefined>;
  private readonly guests: number;
  private readonly document: StructuredDocument;
  // The event's linked rentals: they stay, with the PDF's price and quantity
  // where it names one.
  private readonly eventRentals: RentalLine[];
  private readonly recipes;
  private readonly rentalItems;
  private readonly shownFields: ReadonlySet<string>;
  private readonly templateHeadings: ReadonlyMap<string, Area>;
  private readonly titles: ReadonlySet<string>;
  private readonly fixedText: string;
  private readonly details: [string[], RegExp, (value: string) => boolean][];

  // The words of each line that the editor shows.
  private readonly shown = new Map<string, string[]>();
  private readonly used = new Set<Area>();
  private readonly usedItems = new Set<string>();
  private readonly packs: Pack[] = [];
  private readonly breakdowns: Breakdown[] = [];
  // The printed total when the template has no breakdown to put it in.
  private loneTotal: number | null = null;
  // Section totals printed with a section's heading or under its table.
  private readonly stated: (Row & { section: PricedSection })[] = [];
  private rows: Row[] = [];

  // Where the reading is: the section, the menu group or rental category the
  // next lines are under (and its heading), the drinks under one heading, the
  // table's columns, and whether the last line was a sentence still going.
  private area: Area = "details";
  private group: { name: string; block: PdfLayoutBlock | null } = { name: "", block: null };
  private pack: Pack | null = null;
  private columns: Columns | null = null;
  private running = false;

  constructor(private readonly blocks: readonly PdfLayoutBlock[], private readonly context: StructuredContext, catalog: Catalog | null) {
    this.template = context.template.content.blocks;
    this.guests = context.guestCount ?? 0;
    this.values = context.values;
    // What the event already has stays: its linked rentals and its drinks. The
    // rest is the PDF's own, prices included.
    this.document = {
      ...context.document,
      catering: { perGuestCents: null, menuItems: [], customItems: [] },
      staffing: [], fees: [], adjustments: [], schedule: [], customSections: [],
      rentals: [], drinks: [], eventDrinks: null,
    };
    this.eventRentals = context.eventId ? context.document.rentals : [];
    this.recipes = new Map((catalog?.menuItems ?? []).map((item) => [norm(item.name), item]));
    this.rentalItems = new Map((catalog?.rentals ?? []).map((item) => [norm(item.name), item]));
    this.shownFields = new Set(this.template.flatMap((block) => (block.kind === "fields" ? block.fields : [])));
    this.templateHeadings = new Map(this.template.flatMap((block) =>
      block.kind === "priced" ? [block.heading, ...block.aliases].map((text): [string, Area] => [norm(text), block.section])
        : block.kind === "breakdown" ? [[norm(block.heading), "breakdown"] as [string, Area]] : []));
    this.titles = new Set([context.eventTitle, context.values.eventTitle ?? "", context.proposalTitle, ...this.template.map(blockTitle)].map(norm).filter(Boolean));
    this.fixedText = ` ${norm([
      ...this.template.flatMap((block) => (block.kind === "locked" ? [fillTokens(richText(block.content), renderValues(context))] : [])),
      ...context.document.team.flatMap((member) => [member.name, member.title, member.bio]),
    ].join("\n"))} `;
    this.details = detailRules(context);
  }

  // --- Which words of which line are shown --------------------------------------

  private place(block: PdfLayoutBlock, ...pieces: (string | undefined)[]) {
    this.shown.set(block.id, [...(this.shown.get(block.id) ?? []), ...pieces.flatMap((piece) => words(piece ?? ""))]);
  }
  private isPlaced(block: PdfLayoutBlock) {
    const all = words(block.text);
    if (!all.length) return false;
    const left = [...(this.shown.get(block.id) ?? [])];
    if (left.length && all.every((word) => {
      const at = left.indexOf(word);
      if (at >= 0) left.splice(at, 1);
      return at >= 0;
    })) return true;
    const text = all.join(" ");
    return this.titles.has(text) || (all.length > 1 && this.fixedText.includes(` ${text} `));
  }
  private areaBlock(area: Area) {
    return this.template.find((block) =>
      area === "schedule" ? block.kind === "fields" && block.schedule
        : area === "breakdown" ? block.kind === "breakdown"
          : area === "details" ? block.kind === "fields" && block.fields.length > 0
            : block.kind === "priced" && block.section === area);
  }

  // --- Lines ----------------------------------------------------------------------

  *read(): Generator<void> {
    for (const [at, block] of this.blocks.entries()) {
      if (at % 25 === 0) yield;
      if (block.repeated) continue;
      if (this.area === "contract") return;
      this.line(block, at);
    }
  }

  private line(block: PdfLayoutBlock, at: number) {
    const plain = plainOf(block);
    const cells = cellsOf(block);
    if (this.detail(block, plain, cells)) return;
    const heading = this.headingAt(block, plain, cells);
    if (heading) return this.enter(block, heading);
    // A total, a fee, a discount or a tax goes to the breakdown wherever it is printed.
    const charge = breakdownRow(block, plain, cells);
    const itsTotal = this.area === "staffing" || this.area === "rentals";
    if (charge && this.areaBlock("breakdown") && (this.area === "breakdown" || (totalRow.test(charge.label) && !itsTotal) || (charge.cents !== null && chargeRow.test(charge.label)))) {
      if (!this.breakdowns.length) this.breakdowns.push({ previous: false, rows: [] });
      this.breakdowns[this.breakdowns.length - 1].rows.push(charge);
      return;
    }
    if (charge && totalRow.test(charge.label) && !itsTotal && charge.cents !== null) this.loneTotal = charge.cents;
    if (this.area === "breakdown") {
      if (cells && isHeaderRow(cells)) this.place(block, block.text);
      else if (block.kind === "heading") this.area = "other";
      return;
    }
    if (block.kind === "heading" && !this.unknownHeading(block, plain, at)) return;
    // The rest of a sentence that ran onto this line.
    const continues = this.running && !cells && /^[a-z(]/.test(plain);
    this.running = !cells && (continues || sentence(plain) || plain.length > 70) && !/[.!?]$/.test(plain);
    if (continues) return;
    if (this.area === "schedule") this.scheduleLine(block, plain, cells);
    else if (this.area === "catering_quote") this.cateringLine(block, plain, cells);
    else if (this.area === "drinks") this.drinkLine(block, plain, cells);
    else if (this.area === "staffing") this.staffingLine(block, plain, cells);
    else if (this.area === "rentals") this.rentalLine(block, plain, cells);
  }

  // "Client: Morgan Testwell", or the same in two cells. True for a line that
  // names a detail; it is placed when the event says the same.
  private detail(block: PdfLayoutBlock, plain: string, cells: string[] | null) {
    const pairs = (cells ? cells.filter(Boolean) : [plain]).flatMap((text, at, all): [string, string][] => {
      const pair = /^([^:]{1,45}):\s*(.*)$/.exec(text);
      if (pair && (pair[2] || !cells)) return [[trim(pair[1]), trim(pair[2])]];
      return at === 0 && all.length === 2 ? [[text.replace(/:$/, ""), all[1]]] : [];
    });
    let found = false;
    for (const [label, value] of pairs) {
      const rule = this.details.find(([, pattern]) => pattern.test(label));
      if (!rule) continue;
      found = true;
      if (!rule[0].some((key) => this.shownFields.has(key)) || (norm(value) && !rule[2](value))) continue;
      this.place(block, label, value);
      this.used.add("details");
    }
    return found;
  }

  private headingAt(block: PdfLayoutBlock, plain: string, cells: string[] | null): Heading | null {
    const filled = cells?.filter(Boolean) ?? [];
    // "CATERING QUOTE      $2,025.00" reads as a row of two cells.
    const pricedRow = filled.length === 2 && shouted(filled[0]) && /^\$[\d,.]+/.test(filled[1]);
    const text = !cells ? plain : filled.length === 1 ? filled[0] : pricedRow ? filled.join(" ") : /^previous pricing/i.test(filled[0] ?? "") ? filled[0] : "";
    const priceAt = text.search(/\s*[-–—:=(]*\s*\$\s*\d/);
    const bare = trim((priceAt >= 0 ? text.slice(0, priceAt) : text).replace(/[\s:–—-]+$/, ""));
    const price = priceAt >= 0 ? text.slice(priceAt) : "";
    if (!bare || words(bare).length > 6) return null;
    const area = this.templateHeadings.get(norm(bare)) ?? areaHeadings.find(([, pattern]) => pattern.test(bare))?.[0]
      // "MENU FOR THE EVENING": a heading that starts with a section's word.
      ?? (block.kind === "heading" ? areaHeadings.find(([one, pattern]) => one !== "contract" && pattern.test(words(bare)[0] ?? ""))?.[0] : undefined);
    if (!area) return null;
    // "Drinks: $900.00" in the breakdown and "Cake: $250.00" under the menu are lines.
    if (price && (this.area === "breakdown" || (block.kind !== "heading" && !pricedRow && area === this.area && !perGuestPrice.test(price)))) return null;
    return { area, bare, price };
  }

  private enter(block: PdfLayoutBlock, { area, bare, price }: Heading) {
    this.area = area === "contract" || this.areaBlock(area) ? area : "other";
    this.group = { name: "", block: null };
    this.pack = null;
    this.columns = null;
    this.running = false;
    if (this.area === "other" || this.area === "contract") return;
    const own = this.templateHeadings.get(norm(bare)) === area || Boolean(sectionTitles[area]?.test(bare));
    if (own) this.place(block, bare);
    if (area === "breakdown") this.breakdowns.push({ previous: /previous/i.test(bare), rows: [] });
    if (area === "breakdown" || area === "schedule") return;
    const prices = amounts(price);
    const each = perGuestPrice.exec(price);
    if (area === "drinks" && !own) this.pack = this.openPack(named(bare), block);
    else if (area !== "drinks" && !own) this.group = { name: named(bare).slice(0, 100), block };
    if (prices.length !== 1) return;
    if (each && area === "catering_quote" && this.document.catering.perGuestCents === null) {
      this.document.catering.perGuestCents = prices[0];
      this.used.add(area);
    } else if (each && this.pack && this.guests) {
      this.pack.lines.push(trim(each[0]));
      this.pack.linesCents += prices[0] * this.guests;
    } else if (!each && this.pack) this.pack.cents = prices[0];
    else {
      if (!each) this.stated.push({ ...rowOf(block, bare, price), section: area as PricedSection });
      return;
    }
    this.place(block, price);
  }

  // A heading no section is known by. In the menu it names a course when dishes
  // follow it, and under drinks it is one of the lines; over a rentals table it
  // names a category. Anywhere else the section is over. True when the heading
  // reads as a line of its section.
  private unknownHeading(block: PdfLayoutBlock, plain: string, at: number) {
    const following = this.blocks.slice(at + 1).filter((one) => !one.repeated);
    const next = following[0];
    if (this.area === "rentals" && next?.kind === "table") {
      this.group = { name: named(plain).slice(0, 100), block };
      return false;
    }
    if (this.area === "catering_quote" || this.area === "drinks") {
      const end = following.findIndex((one) => one.kind === "heading" || this.headingAt(one, plainOf(one), cellsOf(one)));
      if (!following.slice(0, end < 0 ? undefined : end).some((one) => sentence(plainOf(one)))) {
        // A list in capitals: each line looks like a heading.
        if (this.area === "drinks" || !next || next.kind === "heading" || amounts(plain).length) return true;
        this.group = { name: named(plain).slice(0, 100), block };
        return false;
      }
    }
    this.area = "other";
    return false;
  }
  private placeGroup() {
    if (this.group.block) this.place(this.group.block, this.group.name);
  }

  private scheduleLine(block: PdfLayoutBlock, plain: string, cells: string[] | null) {
    const text = cells ? cells.filter(Boolean).join(" ") : plain;
    const time = startsWithTime.exec(text)?.[0];
    if (!time) return;
    const description = trim(text.slice(time.length).replace(/^\s*[-–—:|]\s*/, ""));
    if (description.length > 500 || this.document.schedule.length >= MAX.schedule) return;
    this.document.schedule.push({ id: `pdf-row-${block.id}`, time, description });
    this.place(block, block.text);
    this.used.add("schedule");
  }

  private cateringLine(block: PdfLayoutBlock, plain: string, cells: string[] | null) {
    const { catering } = this.document;
    const prices = amounts(plain);
    const each = perGuestPrice.exec(plain)?.[0];
    if (!cells && menuSubheading.test(plain)) {
      this.group = { name: plain.replace(/\s*:$/, ""), block };
      return;
    }
    if (prices.length > 1 || (!prices.length && sentence(plain))) return;
    if (each && words(plain.replace(each, "")).every((word) => /^(?:price|cost|menu|food|catering|at)$/.test(word))) {
      if (catering.perGuestCents !== null) return;
      catering.perGuestCents = prices[0];
      this.place(block, plain);
    } else if (prices.length) {
      // A dish with its own price: its name, the price and whatever else is said.
      const at = plain.search(/\s*[-–—:=(|]*\s*\$/);
      const name = trim((cells?.find(Boolean) ?? plain.slice(0, at)).replace(/[\s|:–—-]+$/, ""));
      const details = cells
        ? cells.filter((cell) => cell && cell !== name && !/^\$[\d,.]+$/.test(cell)).join(" · ")
        : trim(`${each ?? ""} ${plain.slice(at).replace(each ?? /\$\s*[\d,]+(?:\.\d{1,2})?/, "").replace(/^[\s)|:–—-]+/, "")}`);
      if (!name || name.length > 200 || details.length > 1000 || catering.customItems.length >= MAX.customItems) return;
      const priceCents = !each ? prices[0] : this.guests ? prices[0] * this.guests : null;
      catering.customItems.push({ id: `pdf-item-${block.id}`, name, priceCents, details });
      this.place(block, name, details, each ? undefined : plain.match(/\$\s*[\d,.]+/)?.[0]);
    } else {
      const name = cells ? cells.filter(Boolean).join(" · ") : plain;
      if (name.length > 200 || catering.menuItems.length >= MAX.menuItems) return;
      const recipe = this.recipes.get(norm(name.replace(/\s*\([^)]*\)$/, "")));
      const recipeId = recipe && !this.usedItems.has(recipe.id) ? recipe.id : null;
      if (recipeId) this.usedItems.add(recipeId);
      catering.menuItems.push({ id: `pdf-menu-${block.id}`, recipeId, name, group: this.group.name });
      this.place(block, plain);
      this.placeGroup();
    }
    this.used.add("catering_quote");
  }

  private openPack(name: string, heading: PdfLayoutBlock | null): Pack | null {
    if (this.packs.length >= MAX.packs) return null;
    const alcoholic = /non[- ]?alcohol/i.test(name) ? false : alcoholWords.test(name) || /\bbar\b/i.test(name) ? true : null;
    const made: Pack = { id: crypto.randomUUID(), name: name.slice(0, 120), lines: [], cents: null, linesCents: 0, heading, alcoholic };
    this.packs.push(made);
    return made;
  }
  private drinkLine(block: PdfLayoutBlock, plain: string, cells: string[] | null) {
    const prices = amounts(plain);
    const text = cells ? cells.filter(Boolean).join(" · ") : plain;
    if (prices.length > 1 || sentence(plain) || text.length > 120) return;
    this.pack ??= this.openPack(pricedSectionLabels.drinks, null);
    if (!this.pack || this.pack.lines.length >= MAX.packLines) return;
    this.pack.lines.push(text);
    if (prices.length) this.pack.linesCents += perGuestPrice.test(plain) ? prices[0] * this.guests : prices[0];
    this.place(block, plain);
    this.used.add("drinks");
  }

  // A table's column headings, or its total row; true when the row was one.
  private tableRow(block: PdfLayoutBlock, plain: string, cells: string[], section: "staffing" | "rentals") {
    if (isHeaderRow(cells)) {
      const find = (pattern: RegExp) => cells.findIndex((cell, at) => at > 0 && pattern.test(cell.replace(/:$/, "")));
      this.columns = {
        count: find(/^(?:# ?of staff|#|count|qty|quantity)$/i), hours: find(/^(?:staff )?hours?$/i), rate: find(/rate|price|cost|per unit/i),
        total: find(/^(?:total|amount)$/i), details: find(/^(?:details?|description)$/i),
      };
      this.place(block, block.text);
      return true;
    }
    if (!/^total\b/i.test(cells[0]) && (cells[0] || cells.filter(Boolean).length > 1 || !amounts(plain).length)) return false;
    const raw = cells.findLast((cell) => /\$/.test(cell));
    if (raw) this.stated.push({ ...rowOf(block, cells[0], raw), section });
    return true;
  }

  private staffingLine(block: PdfLayoutBlock, plain: string, cells: string[] | null) {
    const { staffing } = this.document;
    const id = `pdf-staff-${block.id}`;
    if (!cells) {
      // "3 Servers"
      const line = /^(\d{1,3})\s*x?\s+([a-z][a-z /&-]{2,60})$/i.exec(plain);
      if (!line || /^(?:hours?|hrs?)\b/i.test(line[2]) || staffing.length >= MAX.staffing) return;
      staffing.push({ id, position: line[2], count: Number(line[1]), hours: 0, hourlyRateCents: 0 });
      this.place(block, line[1], "x", line[2]);
    } else {
      if (this.tableRow(block, plain, cells, "staffing")) return;
      const numbers = cells.flatMap((cell, at) => (at > 0 && !/\$/.test(cell) && numberIn(cell) !== null ? [at] : []));
      const at = this.columns ?? { count: numbers[0] ?? -1, hours: numbers[1] ?? -1, rate: cells.findIndex((cell) => /\$/.test(cell)), total: -1 };
      const position = cells[0];
      const count = numberIn(cells[at.count]);
      const hours = numberIn(cells[at.hours]);
      const rate = centsIn(cells[at.rate]);
      if (!position || position.length > 200 || count === null || !Number.isInteger(count) || count > 1000 || (hours ?? 0) > 1000 || staffing.length >= MAX.staffing) return;
      const line = { id, position, count, hours: hours ?? 0, hourlyRateCents: rate ?? 0 };
      staffing.push(line);
      this.place(block, position, cells[at.count], hours === null ? undefined : cells[at.hours], rate === null ? undefined : cells[at.rate],
        centsIn(cells[at.total]) === staffingLineCents(line) ? cells[at.total] : undefined);
    }
    this.used.add("staffing");
  }

  private rentalLine(block: PdfLayoutBlock, plain: string, cells: string[] | null) {
    if (!cells) {
      // "Chiavari chairs x80"
      const times = /^(\d+)\s*x\s+(.+)$|^(.+?)\s*x\s*(\d+)$/i.exec(plain);
      if (!times || amounts(plain).length) return;
      if (this.addRental(block, trim(times[2] ?? times[3]), { details: "", unitPriceCents: 0, quantity: Number(times[1] ?? times[4]) })) this.place(block, plain);
      return;
    }
    if (this.tableRow(block, plain, cells, "rentals")) return;
    const money = cells.flatMap((cell, at) => (/^\$[\d,.]+$/.test(cell) ? [at] : []));
    const at = this.columns ?? { count: cells.findIndex((cell, index) => index > 0 && numberIn(cell) !== null && !/\$/.test(cell)), rate: money[0] ?? -1, total: money[1] ?? -1 };
    const name = cells[0] || cells[1];
    const each = centsIn(cells[at.rate]);
    const total = centsIn(cells[at.total]);
    // A catalog row with a price and no quantity isn't ordered; decor is one of each.
    const decor = /^(?:large |small )?decor|^florals?/i.test(this.group.name) && !cells[at.count] && each !== null;
    const quantity = numberIn(cells[at.count]) ?? (decor ? 1 : null);
    if (!name || quantity === null) return;
    const line = { quantity, unitPriceCents: each ?? (total !== null && quantity > 0 && total % quantity === 0 ? total / quantity : 0) };
    const read = new Set([cells.indexOf(name), at.count, at.rate, at.total]);
    const details = cells.filter((cell, index) => cell && !read.has(index)).join(" · ");
    if (this.addRental(block, name, { ...line, details }))
      this.place(block, name, details, cells[at.count], each === null ? undefined : cells[at.rate], total === rentalLineCents(line) ? cells[at.total] : undefined);
  }
  private addRental(block: PdfLayoutBlock, name: string, line: Pick<RentalLine, "details" | "unitPriceCents" | "quantity">) {
    const { rentals } = this.document;
    if (rentals.length >= MAX.rentals || name.length > 200 || line.details.length > 500) return false;
    const found = this.rentalItems.get(norm(name));
    const item = found && !this.usedItems.has(found.id) ? found : null;
    if (item) this.usedItems.add(item.id);
    const had = item && this.eventRentals.find((one) => one.itemId === item.id);
    rentals.push({
      id: item ? `rental-${item.id}` : `pdf-rental-${block.id}`, itemId: item?.id ?? null, item: name, category: this.group.name || item?.category || "",
      source: had?.source ?? "manual", generatedQuantity: null, associatedFrom: had?.associatedFrom ?? [], ...line,
    });
    this.placeGroup();
    this.used.add("rentals");
    return true;
  }

  // --- Prices printed for a whole section --------------------------------------------

  sectionPrices() {
    // The last breakdown that prints a total, not an earlier price beside it.
    const current = this.breakdowns.filter((one) => !one.previous && one.rows.length);
    this.rows = (current.findLast((one) => one.rows.some((row) => totalRow.test(row.label))) ?? current.at(-1))?.rows ?? [];
    const { catering, staffing, rentals } = this.document;
    for (const section of ["catering_quote", "drinks", "staffing", "rentals"] as const) {
      const cents = () => (section === "drinks" ? this.filledPacks().reduce((sum, one) => sum + packCents(one), 0) : sectionTotals(this.document, this.context.guestCount)[section]);
      const listed = this.rows.filter((row) => row.cents !== null && this.sectionOf(row) === section);
      const headed = this.stated.filter((row) => row.cents !== null && row.section === section);
      const printed = listed.length ? listed : headed.slice(-1);
      // Priced only as a whole: each printed price goes on a line of its own (a
      // drinks price on the drinks it is for).
      if (cents() === 0 && !(section === "catering_quote" && catering.perGuestCents !== null))
        for (const row of printed) {
          const id = `pdf-${section}-${row.block.id}`;
          const label = row.label || pricedSectionLabels[section];
          const price = row.cents ?? 0;
          if (section === "catering_quote") catering.customItems.push({ id, name: label, priceCents: price, details: "" });
          else if (section === "staffing") staffing.push({ id, position: label, hourlyRateCents: price, hours: 1, count: 1 });
          else if (section === "rentals")
            rentals.push({ id, itemId: null, item: label, details: "", category: "", unitPriceCents: price, quantity: 1, source: "manual", generatedQuantity: null, associatedFrom: [] });
          else this.priceDrinks(label, price);
          this.used.add(section);
        }
      const all = printed.reduce((sum, row) => sum + (row.cents ?? 0), 0) === cents();
      for (const row of [...listed, ...headed]) if ((all && printed.includes(row)) || row.cents === cents()) this.place(row.block, row.label, row.raw);
    }
    for (const one of this.filledPacks()) if (one.heading) this.place(one.heading, one.name);
    this.writeDrinks();
    const named = new Set(rentals.map((line) => line.itemId));
    rentals.push(...this.eventRentals.filter((line) => !line.itemId || !named.has(line.itemId)));
  }
  private sectionOf(row: Row) {
    if (isCharge(row) || totalRow.test(row.label) || subtotalRow.test(row.label) || paymentRow.test(row.label)) return null;
    return sectionRows.find(([section, pattern]) => pattern.test(row.label) && this.areaBlock(section))?.[0] ?? null;
  }
  private filledPacks() {
    return this.packs.filter((one) => one.lines.length > 0 || one.cents !== null);
  }
  // One price for drinks listed under several headings goes on the alcohol.
  private priceDrinks(label: string, cents: number) {
    const open = this.filledPacks().filter((one) => packCents(one) === 0);
    const alcoholic = /non[- ]?alcohol/i.test(label) ? false : /alcohol|\bbar\b/i.test(label) ? true : null;
    const target = open.find((one) => same(one.name, label)) ?? (alcoholic === null ? undefined : open.find((one) => (one.alcoholic ?? false) === alcoholic))
      ?? open.findLast((one) => one.alcoholic) ?? open.at(-1) ?? this.openPack(label, null);
    if (target) target.cents = cents;
  }
  // Each heading's drinks as a package made for this event. The event keeps its
  // own packages; one made for it under the same name is this one, from an
  // earlier PDF.
  private writeDrinks() {
    const barHours = eventHours(proposalTime(this.values.startTime ?? ""), proposalTime(this.values.endTime ?? ""));
    const custom = this.filledPacks().map((one): CustomDrinkPackage => ({
      id: one.id, name: one.name, type: one.alcoholic ?? one.lines.some((line) => alcoholWords.test(line)) ? "alcoholic" : "non_alcoholic",
      pricing: { mode: "single", priceCents: packCents(one) <= MAX.drinksCents ? packCents(one) || null : null }, lines: one.lines.map((name) => ({ kind: "custom", name })),
    }));
    const copies = custom.map((one, at): DrinkPackageCopy => {
      const { lines } = this.filledPacks()[at];
      return {
        id: `drinks-${one.id}`, name: one.name, alcoholic: one.type === "alcoholic", packageId: one.id, custom: true, pricing: one.pricing, barHours,
        priceCents: one.pricing.priceCents ?? 0, lines, lineRefs: lines.map((_, index) => `custom:${index}`),
      };
    });
    const names = new Set(custom.map((one) => norm(one.name)));
    const kept = this.context.eventId ? this.context.document.eventDrinks : null;
    const keptCustom = (kept?.custom ?? []).filter((one) => !names.has(norm(one.name)));
    const gone = new Set((kept?.custom ?? []).filter((one) => !keptCustom.includes(one)).map((one) => one.id));
    this.document.drinks = [...(kept ? this.context.document.drinks.filter((one) => !one.packageId || !gone.has(one.packageId)) : []), ...copies];
    if (kept || custom.length) this.document.eventDrinks = { packages: kept?.packages ?? [], extras: kept?.extras ?? [], custom: [...keptCustom, ...custom] };
  }

  // --- Fees, discounts, taxes and the total ----------------------------------------------

  charges() {
    const { document } = this;
    const guestCount = this.context.guestCount;
    const { beforeFeesCents } = estimatedBreakdown(document, [], pricedSectionLabels, guestCount);
    const totals = sectionTotals(document, guestCount);
    const base = (applies: Adjustment["appliesTo"]) => (applies === "all" ? beforeFeesCents : applies.reduce((sum, section) => sum + totals[section], 0));
    const priced = (Object.keys(totals) as PricedSection[]).filter((section) => totals[section] !== 0);
    const subsets = Array.from({ length: 2 ** priced.length - 1 }, (_, bits) => priced.filter((_section, index) => ((bits + 1) >> index) & 1));
    const sets: Adjustment["appliesTo"][] = ["all", ...subsets.sort((a, b) => b.length - a.length)];
    const adjustments: Adjustment[] = [];
    for (const row of this.rows) {
      const { block, label, raw, cents, percent } = row;
      if (this.sectionOf(row) || totalRow.test(label) || (paymentRow.test(label) && !isCharge(row))) continue;
      if (subtotalRow.test(label)) {
        if (cents === beforeFeesCents) this.place(block, label, raw);
        continue;
      }
      if (!label || label.length > 100 || (cents === null && percent === null) || (percent ?? 0) > 100 || adjustments.length >= MAX.adjustments) continue;
      const amount = Math.abs(cents ?? 0);
      // The percent the PDF names, on the sections where it comes to the amount
      // it prints; else that amount itself.
      const appliesTo = percent === null ? undefined : cents === null ? "all" : sets.find((set) => Math.round((base(set) * percent) / 100) === amount);
      adjustments.push({
        id: `pdf-charge-${block.id}`, label, type: (cents ?? 0) < 0 || /discount/i.test(label) ? "discount" : /\btax\b/i.test(label) ? "tax" : "fee",
        ...(appliesTo && percent !== null ? { mode: "percent", amount: percent, appliesTo } : { mode: "fixed", amount, appliesTo: "all" }),
      });
      this.place(block, label, raw);
      this.used.add("breakdown");
    }
    document.adjustments = adjustments;
    const { totalCents } = estimatedBreakdown(document, adjustments, pricedSectionLabels, guestCount);
    const printed = this.rows.findLast((row) => totalRow.test(row.label) && row.cents !== null);
    const total = printed ? printed.cents : this.loneTotal;
    document.pdfTotalCents = total === totalCents ? null : total;
    if (printed?.cents === totalCents) this.place(printed.block, printed.label, printed.raw);
  }

  // --- Everything else, in the PDF's order ---------------------------------------------------

  *rest(): Generator<void, PdfConversion> {
    const { blocks, document } = this;
    const paragraphs: { text: string; bold: boolean }[] = [];
    let left = 0;
    let last = -2;
    for (const [at, block] of blocks.entries()) {
      if (at % 100 === 0) yield;
      if (this.isPlaced(block)) continue;
      left += 1;
      const text = cellsOf(block)?.filter(Boolean).join(" | ") ?? trim(block.text);
      const before = paragraphs[paragraphs.length - 1];
      // A sentence the PDF wrapped onto the next line is one paragraph.
      if (last === at - 1 && block.kind === "paragraph" && blocks[last]?.kind === "paragraph" && /^[a-z(]/.test(text) && !/[.!?:]$/.test(before.text) && before.text.length + text.length < 15_000)
        before.text = `${before.text} ${text}`;
      else paragraphs.push({ text, bold: block.kind === "heading" });
      last = at;
    }
    if (paragraphs.length)
      document.customSections = [{ id: "pdf-imported", title: IMPORTED_CONTENT, content: importedText(paragraphs), lines: [] }];
    return {
      document, placed: blocks.length - left, unplaced: paragraphs.length,
      blocks: new Set([...this.used].flatMap((area) => this.areaBlock(area)?.id ?? [])),
    };
  }
}

const plainOf = (block: PdfLayoutBlock) => unbullet(trim(block.text));
const cellsOf = (block: PdfLayoutBlock) => block.rows?.[0]?.map(trim) ?? null;
const isHeaderRow = (cells: string[]) => cells.filter(Boolean).length > 1 && cells.every((cell) => !cell || headerCell.test(cell.replace(/:$/, "")));
const packCents = (pack: Pack) => pack.cents ?? pack.linesCents;
const isCharge = (row: Row) => chargeRow.test(row.label) || (row.cents ?? 0) < 0;

function rowOf(block: PdfLayoutBlock, label: string, raw: string): Row {
  const [amount] = amounts(raw);
  const percent = /(\d+(?:\.\d+)?)\s*%/.exec(label)?.[1];
  return { block, label: trim(label.replace(/[\s:.]+$/, "")), raw, cents: amount === undefined ? null : /^\s*[-–(]/.test(raw) ? -amount : amount, percent: percent ? Number(percent) : null };
}
// A breakdown's row: a table row, or "Sales Tax (6%): $430.20" as a line.
function breakdownRow(block: PdfLayoutBlock, plain: string, cells: string[] | null): Row | null {
  if (cells) {
    const [label = "", ...rest] = cells.filter(Boolean);
    const raw = rest.findLast((cell) => /\$/.test(cell)) ?? "";
    return rest.length && (raw || /%/.test(label)) ? rowOf(block, label, raw) : null;
  }
  const line = /^([^$]{2,60}?)[\s:.]*((?:[-–(]\s*)?\$\s*[\d,]+(?:\.\d{1,2})?\)?)$/.exec(plain);
  return line && rowOf(block, line[1], line[2]);
}

// The lines that name the event's details, and whether what they say is what
// the event says (the editor shows the event's own values).
function detailRules(context: StructuredContext): [string[], RegExp, (value: string) => boolean][] {
  const values: Record<string, string | undefined> = context.values;
  const digits = (value: string | undefined) => (value ?? "").replace(/\D/g, "").slice(-10);
  const phone = (value: string) => digits(value).length === 10 && !value.replace(phonePattern, "").trim() && digits(value) === digits(values.phone);
  const time = (value: string | undefined) => proposalTime(value ?? "");
  const range = /^(\d{1,2}(?::\d{2})?)\s*(am|pm)?\s*(?:[-–—]|to)\s*(\d{1,2}(?::\d{2})?\s*(am|pm))$/i;
  return [
    [["clientName"], /^(?:client|client name|prepared for|name)$/i, (value) => same(value, values.clientName)],
    [["phone"], /^(?:phone|phone number|cell|mobile)$/i, phone],
    [["email"], /^(?:e-?mail|email address)$/i, (value) => same(value, values.email)],
    [["phone", "email"], /^contacts?$/i, (value) => {
      const email = value.match(emailPattern)?.[0] ?? "";
      const rest = value.replace(email, "").replace(/[,;|·/]+/g, " ").trim();
      return (!email || same(email, values.email)) && (!rest || phone(rest));
    }],
    [["location"], /^(?:venue\s*\/\s*location|location|event location|venue|address)$/i, (value) => same(value, values.location)],
    [["guestCount"], /^(?:# of guests|guests|guest count|number of guests)$/i, (value) => /^(\d+)\s*(?:guests?|people)?$/i.exec(value)?.[1] === values.guestCount],
    [["date"], /^(?:date of event|event date|date)$/i, (value) => {
      const date = proposalDate(value.replace(/^[a-z]+day,?\s+/i, ""));
      return date !== null && date === proposalDate(values.date ?? "");
    }],
    [["duration", "time"], /^(?:event duration|duration|event hours|event time|time)$/i, (value) => {
      const match = range.exec(value);
      if (!match) return same(value, values.duration);
      const start = time(`${match[1]}${match[2] ?? match[4]}`);
      return start !== null && start === time(values.startTime) && time(match[3]) === time(values.endTime);
    }],
    [["eventType"], /^(?:event type|type of event|occasion)$/i, (value) => same(value, values.eventType)],
    [["eventTitle"], /^(?:event|event name|event title)$/i, (value) => same(value, context.eventTitle)],
    [["budget"], /^budget$/i, (value) => same(value, values.budget)],
  ];
}

// One paragraph each. A rich text holds only so many, so a longer list shares
// them out, a line each.
function importedText(paragraphs: { text: string; bold: boolean }[]) {
  const share = Math.ceil(paragraphs.length / MAX.paragraphs);
  return rich.doc(...Array.from({ length: Math.ceil(paragraphs.length / share) }, (_, index) => {
    const node = rich.p(...paragraphs.slice(index * share, (index + 1) * share).map((one) => ({ text: one.text, bold: one.bold })));
    return { ...node, content: (node.content ?? []).flatMap((run, at) => (at ? [{ type: "hardBreak" }, run] : [run])) };
  }));
}

// The template with a place for custom sections: Imported Content shows, prints
// and stays editable on a template that has no custom slot, before its breakdown.
export function withCustomSlot(template: PublishedTemplate, document: Pick<StructuredDocument, "customSections">): PublishedTemplate {
  const { blocks } = template.content;
  if (!document.customSections.length || blocks.some((block) => block.kind === "custom")) return template;
  const at = blocks.findIndex((block) => block.kind === "breakdown");
  const place = at < 0 ? blocks.length : at;
  return { ...template, content: { ...template.content, blocks: [...blocks.slice(0, place), { id: "custom-sections", kind: "custom", name: "Custom sections" }, ...blocks.slice(place)] } };
}
