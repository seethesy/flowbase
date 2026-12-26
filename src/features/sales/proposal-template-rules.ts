/* eslint complexity: ["error", 160] -- one pass over the document's blocks, a rule for each heading and line it knows. */
import type { ProposalMapping, ProposalLine } from "../../../shared/proposal-mapping";
import { monthNumber } from "../../../shared/beo-from-proposal";
import { formatPhone } from "../../../shared/phone";
import type { ProposalBlock } from "./proposal-docx";

const money = /\$[\d,]+(?:\.\d{2})?/;
const monthName = String.raw`(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.?`;
const date = new RegExp(String.raw`(?:\d{1,2}\/\d{1,2}\/\d{4}|${monthName}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})`, "i");
// A date with no year ("Dec. 5th").
const yearless = new RegExp(String.raw`^(?:\w+,?\s+)?(${monthName})\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!,?\s*\d{4})`, "i");
const timeRange = /(\d{1,2}(?::\d{2})?\s*(?:am|pm))\s*[-–]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i;
const hoursRange = /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:[-–]|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i;
export const startsWithTime = /^\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:[-–]|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|^\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i;
const trim = (value: string) => value.replace(/\s+/g, " ").trim();
// "➢ Client: …", "• Phone: …": the bulleted header layout.
export const unbullet = (value: string) => value.replace(/^(?:[➢•▪►●◦·]\s*|[-–*]\s+)/, "");
const isHeading = (text: string) => /^STAFFINGUniform/i.test(text) || /^(?:COCKTAIL HOUR|DINNER|DESSERT|DRINKS|MENU|STAFFING|RENTALS|DECOR|FLORALS|NEW BREAKDOWN|ESTIMATED BREAKDOWN|UPDATED BREAKDOWN|Previous Pricing Total|Contract|Optional Add-Ons|LARGE DECOR|SMALL DECOR)\b/i.test(text) ||
  // The bulleted layout's section headings, as whole lines.
  /^(?:CATERING QUOTE|FOOD|CAKE|NON[- ]?ALCOHOLIC DRINKS|NON[- ]?ALCOHOLIC|ALCOHOL PACKAGE|ALCOHOL|BAR|SET ?UP|RENTAL ITEMS|EQUIPMENT|STAFF)\s*:?\s*(?:\$[\d,.]+.*)?$/i.test(text);
const menuHeading = /^(?:COCKTAIL HOUR|DINNER|DESSERT|MENU|Optional Add-Ons|CATERING QUOTE|FOOD|CAKE)\b/i;
const drinkHeading = /^(?:DRINKS|NON[- ]?ALCOHOLIC|ALCOHOL|BAR)\b/i;
const rentalHeading = /^(?:RENTALS|RENTAL ITEMS|SET ?UP|EQUIPMENT)\b/i;
// A menu sub-heading ("Appetizers", "Dessert") names the section of the lines under it.
export const menuSubheading = /^(?:appetizers?|hors d'?oeuvres|passed appetizers|salads?|soups?|starters?|entr[ée]es?|mains?|main course|sides?|desserts?|stations?|cocktail hour|dinner|lunch|brunch|breakfast|late night(?: snacks?)?|kids'? menu)\s*:?$/i;
const eventTypes: [RegExp, string][] = [
  [/wedding/i, "Wedding"], [/birthday/i, "Birthday"], [/holiday party|christmas party/i, "Holiday Party"],
  [/corporate|company (?:event|party|lunch|dinner)|office party/i, "Corporate"], [/fundraiser|\bgala\b/i, "Fundraiser/Gala"],
  [/grand opening/i, "Grand Opening"], [/shower/i, "Shower"], [/graduation/i, "Graduation"], [/memorial|celebration of life/i, "Memorial"],
];
// A breakdown's total row, and the fees, discounts and taxes that go to charges.
const totalLabel = /^(?:total|total cost|grand total|estimated total|final total|balance|balance due)\s*:?$/i;
const chargeLabel = /service fee|gratuity|discount|sales tax|meal tax|\btax\b/i;
export const emailPattern = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
export const phonePattern = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;
const cents = (value: string) => {
  const amount = value.match(money)?.[0];
  return amount ? Math.round(Number(amount.replace(/[$,]/g, "")) * 100) : null;
};

export type ProposalRuleOptions = {
  // When the file was uploaded: a date with no year takes its next occurrence.
  uploadedAt?: string | null;
  // Flowbase's venues: a location that starts with one goes to venue, the rest to address.
  venues?: readonly string[];
};

// "Dec. 5th" as the next December 5 after the upload date, written with its year.
function withYear(month: string, day: string, uploadedAt: string | null | undefined): string {
  const after = uploadedAt ? new Date(uploadedAt) : new Date();
  const monthIndex = monthNumber(month) - 1;
  let year = after.getUTCFullYear();
  if (Date.UTC(year, monthIndex, Number(day)) < Date.UTC(year, after.getUTCMonth(), after.getUTCDate())) year += 1;
  return `${month.replace(/\.$/, "")} ${Number(day)}, ${year}`;
}

/** Rules for the finalized proposal layouts: the "Prepared For" layout and the
 * bulleted header layout, read from Word or PDF blocks. Unknown
 * blocks stay available for review. */
export function extractProposalTemplate(blocks: ProposalBlock[], versionId: string, options: ProposalRuleOptions = {}): ProposalMapping {
  const mapping: ProposalMapping = { versionId, totalCents: null, fields: {}, lines: [], staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [] };
  const seen = new Set<string>();
  let section = "";
  let menuSection = "";
  let drinkSection = "";
  let menuActive = false;
  let drinkActive = false;
  let lineNumber = 0;
  let inSchedule = false;
  let inContract = false;
  let lastMenu: ProposalLine | undefined;
  let staffCountColumn = -1;
  let staffHoursColumn = -1;
  let staffRateColumn = -1;
  let quantityColumn = -1;
  let first = true;
  const field = (key: string, value: string, source: ProposalBlock) => {
    if (!mapping.fields[key] && trim(value) && !/^[_\s.]+$/.test(value)) {
      mapping.fields[key] = { value: trim(value), sourceBlockId: source.id };
      seen.add(source.id);
    }
  };
  const sourced = (key: "timeline" | "charges" | "paymentSchedule", value: string, source: ProposalBlock) => {
    mapping[key].push({ value: trim(value), sourceBlockId: source.id });
    seen.add(source.id);
  };
  const line = (kind: ProposalLine["kind"], name: string, source: ProposalBlock, notes = "", quantity: number | null = null) => {
    if (!trim(name)) return;
    const item: ProposalLine = { id: `extracted-${++lineNumber}`, kind, section: kind === "menu" ? menuSection : kind === "drink" ? drinkSection : section, name: trim(name).slice(0, 200), notes: trim(notes).slice(0, 2000), quantity, sourceBlockId: source.id, catalogId: null, notTracked: false };
    mapping.lines.push(item);
    seen.add(source.id);
    if (kind === "menu" || kind === "drink") lastMenu = item;
  };
  const eventType = (text: string, source: ProposalBlock) => {
    const match = eventTypes.find(([pattern]) => pattern.test(text));
    if (match) field("eventType", match[1], source);
  };
  // "Venue/Location: Sample Hall, 12 Example St": a known venue, then the address.
  const location = (value: string, source: ProposalBlock) => {
    const text = trim(value);
    if (!text || /^[_\s.]+$/.test(text)) return;
    const venue = (options.venues ?? []).filter(Boolean).sort((a, b) => b.length - a.length)
      .find((name) => text.toLowerCase().startsWith(name.toLowerCase()));
    if (venue) {
      field("venue", text.slice(0, venue.length), source);
      const rest = text.slice(venue.length).replace(/^[\s,–—-]+/, "");
      if (rest) field("address", rest, source);
    } else field("address", text, source);
  };

  for (const block of blocks) {
    const text = trim(block.text);
    const cells = block.rows?.[0]?.map(trim) ?? [];
    const label = cells[0] ?? "";
    if (!text) continue;
    const plain = unbullet(text);
    if (/^Contract$/i.test(text)) inContract = true;
    if (!inContract) {
      // The document's title line names the event type when nothing else does.
      if (first) { first = false; if (!/:/.test(plain)) eventType(plain, block); }
      const pair = /^([^:]{1,45}):\s*(.*)$/.exec(plain);
      const key = pair?.[1].trim() ?? "";
      const value = pair?.[2].trim() ?? "";
      if (pair && /^(?:client|client name|prepared for|name)$/i.test(key)) field("client", value, block);
      if (pair && /^(?:phone|phone number|cell|mobile|contacts?)$/i.test(key)) {
        const phone = value.match(phonePattern)?.[0];
        if (phone) field("phone", formatPhone(phone), block);
      }
      if (pair && /^(?:e-?mail|email address|contacts?)$/i.test(key)) {
        const email = value.match(emailPattern)?.[0];
        if (email) field("email", email, block);
      }
      if (pair && /^(?:event type|type of event|occasion)$/i.test(key)) eventType(value, block);
      const eventDate = plain.match(/^(?:Date of Event|Event Date|Date):\s*(.*)/i);
      if (eventDate) {
        const full = eventDate[1].match(date)?.[0];
        const partial = full ? null : yearless.exec(trim(eventDate[1]));
        field("eventDate", full ?? (partial ? withYear(partial[1], partial[2], options.uploadedAt) : ""), block);
      }
      if (pair && /^(?:venue\s*\/\s*location|location|event location)$/i.test(key)) location(value, block);
      if (pair && /^venue$/i.test(key)) field("venue", value, block);
      const guests = plain.match(/^(?:# of Guests|Guests):\s*(?:\$[^=]+=\s*)?(\d+)\s*guests?/i) ?? plain.match(/^(?:# of Guests|Guests):.*?\b(\d+)\s*guests?/i) ??
        plain.match(/^(?:# of Guests|Guests|Guest Count|Approximate number of guests|Approx\.? (?:# of )?guests)\s*:\s*(?:approx(?:imately)?\.?\s*)?(\d+)\b/i);
      if (guests) field("guestCount", guests[1], block);
      if (/birthday/i.test(text) && !mapping.fields.eventType) field("eventType", "Birthday", block);
      if (/wedding/i.test(text) && /prepared for|^wedding/i.test(text)) field("eventType", "Wedding", block);
      if (/^(?:Event Duration|Duration|Event Hours):/i.test(plain)) {
        const range = plain.match(hoursRange);
        if (range) { field("startTime", /am|pm/i.test(range[1]) ? range[1] : `${range[1]}${range[2].match(/am|pm/i)?.[0]}`, block); field("endTime", range[2], block); }
      }
      if (/^\d{1,2}(?::\d{2})?\s*(?:am|pm)\s*[-–]\s*\d{1,2}/i.test(text) && /\bEvent\b/i.test(text)) {
        const range = text.match(timeRange);
        if (range) { field("startTime", range[1], block); field("endTime", range[2], block); }
      }
      if (/^Full Service\b/i.test(label)) { field("serviceType", "Full Service", block); line("service", "Full Service", block); }
      if (/^Partial Coordination\b/i.test(label)) field("serviceType", "Partial Coordination", block);
      if (/food cart/i.test(text)) field("foodServiceStyle", "Food cart", block);
      else if (/^Basic Buffet Set Up/i.test(label)) field("foodServiceStyle", "Buffet", block);
      if (/Bridal Bouquet|Wedding aisle/i.test(text)) field("eventType", "Wedding", block);
    }

    // "SCHEDULE", with or without a colon: time lines go to the timeline.
    if (/^Schedule:?$/i.test(text)) { inSchedule = true; menuActive = false; drinkActive = false; continue; }
    if (isHeading(text) && !block.rows) {
      section = text.replace(/\s*\$[\d,]+.*$/, "").replace(/:$/, "").trim();
      drinkActive = drinkHeading.test(section);
      menuActive = !drinkActive && menuHeading.test(section);
      if (menuActive) menuSection = /^CAKE\b/i.test(section) ? "Cake" : section;
      if (drinkActive) drinkSection = /non[- ]?alcoholic/i.test(section) ? "Non-alcoholic" : /alcohol|bar/i.test(section) ? "Alcoholic" : "";
      inSchedule = false;
      lastMenu = undefined;
      if (/^(?:MENU|DINNER|COCKTAIL HOUR|DESSERT|CATERING QUOTE|FOOD|CAKE)\b/i.test(text) && money.test(text) && !/per (?:guest|person)/i.test(text)) sourced("charges", text, block);
      if (/^(?:MENU|DINNER|COCKTAIL HOUR|DESSERT)\b/i.test(text) && money.test(text) && /per (?:guest|person)/i.test(text)) sourced("charges", text, block);
      continue;
    }
    if (inSchedule && ((/\b(?:Setup|Event|Food Service|Breakdown)\b/i.test(text) && timeRange.test(text)) || startsWithTime.test(plain))) {
      sourced("timeline", plain, block); continue;
    }

    if (block.kind === "table") {
      if (/^(?:ESTIMATED BREAKDOWN|UPDATED BREAKDOWN|Previous Pricing Total)/i.test(label)) { section = label; continue; }
      if (/^Position$/i.test(label)) {
        staffCountColumn = cells.findIndex((cell) => /^(?:# of Staff|#|Count|Qty|Quantity)$/i.test(cell.replace(/:$/, "")));
        staffHoursColumn = cells.findIndex((cell) => /^hours?:?$/i.test(cell));
        staffRateColumn = cells.findIndex((cell) => /rate/i.test(cell));
        continue;
      }
      if (/^(?:Rental Item|Item)s?:?$/i.test(label)) { quantityColumn = cells.findIndex((cell) => /^(?:qty|quantity|#|count)\.?:?$/i.test(cell)); continue; }
      if (section.startsWith("STAFFING") || /^STAFF$/i.test(section)) {
        if (/^Total Staffing/i.test(label)) { sourced("charges", text, block); continue; }
        const countIndex = staffCountColumn > 0 ? staffCountColumn : cells.findIndex((cell, index) => index > 0 && /^\d+$/.test(cell) && Number(cell) <= 30);
        if (label && countIndex > 0 && /^\d+$/.test(cells[countIndex] ?? "")) {
          // Hours and rate wait in the notes for the structured editor.
          const notes = [staffHoursColumn > 0 && cells[staffHoursColumn] ? `Hours: ${cells[staffHoursColumn]}` : "", staffRateColumn > 0 && cells[staffRateColumn] ? `Rate: ${cells[staffRateColumn]}` : ""].filter(Boolean).join(" · ");
          mapping.staffing.push({ position: label.slice(0, 100), count: Math.min(30, Math.max(1, Number(cells[countIndex]))), notes, sourceBlockId: block.id });
          seen.add(block.id);
        }
        continue;
      }
      if (rentalHeading.test(section) || /^(?:DECOR|FLORALS)/i.test(section)) {
        if (/^Total$/i.test(label) || (!label && cells.every((cell, index) => index === cells.length - 1 || !cell))) { if (money.test(text)) sourced("charges", text, block); continue; }
        if (/^(?:LARGE DECOR|SMALL DECOR)$/i.test(label)) { section = `DECOR ${label}`; continue; }
        const kind = /DECOR|FLORALS/i.test(section) ? "decor" : /Magician/i.test(label) ? "service" : "rental";
        const name = label || cells[1];
        const column = quantityColumn > 0 ? quantityColumn : 3;
        const counted = cells.length > column && /^\d+(?:\.\d+)?$/.test(cells[column]) ? Number(cells[column]) : null;
        const times = name?.match(/^(\d+)\s*x\b|\bx\s*(\d+)$/i);
        const quantity = counted ?? (times ? Number(times[1] ?? times[2]) : null);
        // A rentals catalog row with a price but no quantity isn't ordered.
        if (name && (quantity !== null || (kind === "decor" && label && money.test(text)))) line(kind, name, block, label ? cells[1] : "", quantity);
        continue;
      }
      if (/BREAKDOWN|Previous Pricing/i.test(section) || /BREAKDOWN|Previous Pricing/i.test(label)) {
        if (/^Partial Coordination$/i.test(label)) line("service", label, block);
        if (totalLabel.test(label) && cents(text) !== null) { mapping.totalCents = cents(text); seen.add(block.id); }
        if (money.test(text)) sourced("charges", text, block);
        continue;
      }
      // A breakdown table under no breakdown heading: its total and charges.
      if (totalLabel.test(label) && cents(text) !== null) { mapping.totalCents = cents(text); sourced("charges", text, block); continue; }
      if (chargeLabel.test(label) && money.test(text)) { sourced("charges", text, block); continue; }
    }

    if (inContract) {
      if (/\b(?:pay|payment|deposit|balance|fee|credit card|ACH|grace period|due)\b/i.test(text) && /(?:\$|payment|deposit|balance|credit card|ACH|grace period)/i.test(text)) sourced("paymentSchedule", text, block);
      continue;
    }
    if (/^(?:Deposit paid|Total Paid|Remaining Balance|\$[\d,.]+.*(?:PAID|balance)|.*FINAL BALANCE)/i.test(text)) { sourced("paymentSchedule", text, block); continue; }
    // "Total Cost: $8,770.30", "Sales Tax (6%): $400" as lines.
    const amount = /^([^:$]{2,45}):?\s*(\$[\d,]+(?:\.\d{2})?)$/.exec(plain);
    if (amount && totalLabel.test(amount[1].trim())) { mapping.totalCents = cents(amount[2]); sourced("charges", plain, block); continue; }
    if (amount && chargeLabel.test(amount[1])) { sourced("charges", plain, block); continue; }
    if (menuActive || drinkActive) {
      const perGuest = plain.match(/\$\s*([\d,]+(?:\.\d{2})?)\s*(?:per|\/|a)\s*(?:guest|person|pp)\b/i);
      if (menuActive && perGuest && plain.replace(perGuest[0], "").replace(/[^a-z]/gi, "").length < 12) {
        field("pricePerGuest", String(Math.round(Number(perGuest[1].replace(/,/g, "")) * 100)), block);
        continue;
      }
      if (menuActive && menuSubheading.test(plain)) { menuSection = plain.replace(/:$/, ""); seen.add(block.id); continue; }
      const kind = drinkActive ? "drink" : "menu";
      if (/^(?:No:|\*|Not saving|\(|\d+ bottles:|Includes |\$\d+ for|inspo:)/i.test(plain) && lastMenu) {
        lastMenu.notes = trim(`${lastMenu.notes} ${plain}`).slice(0, 2000);
        seen.add(block.id);
      } else if (/^Option \d+/i.test(plain)) {
        line(kind, plain, block);
      } else if (!/^Guests:|^Vendors:/i.test(plain) && !/^\d+\s*staff/i.test(plain)) {
        const detail = plain.search(/(?:\s+(?:\*|→|\$[\d,.]+)|\((?:GF|vegetarian|vegan)\))/i);
        const name = detail >= 0 ? plain.slice(0, detail) : plain;
        line(kind, name, block, detail >= 0 ? plain.slice(detail) : "");
      }
      if (money.test(text)) sourced("charges", text, block);
      continue;
    }
    if (rentalHeading.test(section)) {
      // "Chiavari chairs x80" written as a line under a rentals heading.
      const times = plain.match(/^(\d+)\s*x\s+(.+)$|^(.+?)\s*x\s*(\d+)$/i);
      if (times) line("rental", times[2] ?? times[3], block, "", Number(times[1] ?? times[4]));
    }
  }
  mapping.unextractedBlockIds = blocks.filter((block) => !seen.has(block.id)).map((block) => block.id);
  return mapping;
}

// Carry explicit review decisions forward while refreshing values and pointers
// from the newly uploaded Word version.
export function carryPreviousProposalReview(current: ProposalMapping, previous: ProposalMapping | null): ProposalMapping {
  if (!previous) return current;
  const oldLines = new Map(previous.lines.map((item) => [`${item.kind}:${item.name.toLowerCase()}`, item]));
  const lines = current.lines.map((item) => {
    const old = oldLines.get(`${item.kind}:${item.name.toLowerCase()}`);
    return old ? { ...item, catalogId: old.catalogId, notTracked: old.notTracked } : item;
  });
  for (const item of previous.lines) {
    if (item.sourceBlockId === null && !lines.some((line) => line.kind === item.kind && line.name.toLowerCase() === item.name.toLowerCase()))
      lines.push({ ...item, id: `carried-${item.id}` });
  }
  const fields = { ...current.fields };
  for (const [key, value] of Object.entries(previous.fields))
    if (!fields[key] && value.sourceBlockId === null) fields[key] = value;
  const carryManual = (key: "timeline" | "charges" | "paymentSchedule") => [
    ...current[key], ...previous[key].filter((item) => item.sourceBlockId === null),
  ];
  return {
    ...current, fields, lines,
    staffing: [...current.staffing, ...previous.staffing.filter((item) => item.sourceBlockId === null)],
    timeline: carryManual("timeline"), charges: carryManual("charges"), paymentSchedule: carryManual("paymentSchedule"),
  };
}
