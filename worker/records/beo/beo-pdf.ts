import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { beoDrinkItemLine, isDrinkCourse, type BeoContent } from "../../../shared/beo";
import { formatBusinessDate, formatBusinessTime } from "../../../shared/time";

// A fixed, role-safe PDF is produced on the Worker at approval time. It uses
// the same assembled BEO and part order as the browser print view.
export async function renderBeoPdf(content: BeoContent): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const width = 612;
  const height = 792;
  const margin = 44;
  let page = pdf.addPage([width, height]);
  let y = height - margin;
  const printable = (value: unknown) => String(value ?? "").normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "-");
  const line = (value: unknown, heading = false) => {
    const font = heading ? bold : regular;
    const size = heading ? 13 : 10;
    const text = printable(value);
    if (!text.trim()) return;
    const words = text.split(/\s+/);
    let current = "";
    const emit = (part: string) => {
      if (y < margin + 18) { page = pdf.addPage([width, height]); y = height - margin; }
      page.drawText(part, { x: margin, y, size, font, color: rgb(0.14, 0.19, 0.15) });
      y -= heading ? 21 : 14;
    };
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width - margin * 2 && current) {
        emit(current);
        current = word;
      } else current = next;
    }
    if (current) emit(current);
  };
  const section = (title: string) => { y -= 10; line(title, true); };
  const pair = (label: string, value: unknown) => { if (value !== null && value !== undefined && value !== "") line(`${label}: ${value}`); };
  // The team's sample BEO layout, as the browser print view.
  const summary = content.summary;
  const range = (start: string | null | undefined, end: string | null | undefined) => (start && end ? `${formatBusinessTime(start)}-${formatBusinessTime(end)}` : "");
  const drink = (course: string) => isDrinkCourse(course);
  line(`BEO ${content.event.title}`, true);
  pair("Date", formatBusinessDate(content.header.eventDate));

  section("EVENT SUMMARY");
  pair("Client Name", content.event.client);
  pair("Date", formatBusinessDate(summary.date));
  pair("Address", [content.event.venue, content.event.address].filter(Boolean).join(", "));
  pair("# of Guests", summary.guestCount);
  pair("Event Type", [summary.eventType, summary.serviceType, summary.foodServiceStyle].filter(Boolean).join(", "));
  pair("Components", summary.components);
  pair("Transportation", (summary.transportation ?? []).join(" & ") || content.setupCleanup.transportationNotes);
  pair("Crew arrives", formatBusinessTime(summary.arrivalTime));
  pair("Dress code", summary.dressCode);
  line("Duration", true);
  pair("Set Up", range(summary.setupStart, summary.setupEnd) || "TBD");
  pair("Event", `${formatBusinessTime(summary.startTime)}${summary.endTime ? `-${formatBusinessTime(summary.endTime)}` : ""}`);
  pair("Breakdown", range(summary.breakdownStart, summary.breakdownEnd) || "TBD");
  pair("Point of contact", content.event.pointOfContact?.name);
  for (const contact of content.event.venueContacts) line(`${contact.name} - ${contact.role}`);

  const courses = (keep: boolean) => {
    for (const course of content.foodSetup.courses.filter((c) => drink(c.course) === keep)) {
      line(course.course, true);
      course.lines.forEach((item, i) => line(`${i + 1}. ${item.name}${item.tbd || item.quantity === null ? "" : ` x ${item.quantity}`}${item.notes ? ` - ${item.notes}` : ""}${item.dietaryTags.map((t) => ` *${t}`).join("")}${item.allergens.map((a) => ` **${a} allergy`).join("")}`));
    }
  };
  section("MENU");
  pair("Leaves kitchen", formatBusinessTime(content.foodSetup.leavesKitchenTime));
  courses(false);
  // The Drinks card's packages once it is in use; left out when
  // Drinks is hidden on the event.
  if (content.drinks) {
    if (content.drinks.shown) {
      section("DRINKS");
      for (const pack of content.drinks.packages) {
        line(pack.name, true);
        pack.items.forEach((item, i) => line(`${i + 1}. ${beoDrinkItemLine(item)}`));
      }
      if (content.drinks.others.length) {
        line("Other drinks", true);
        content.drinks.others.forEach((item, i) => line(`${i + 1}. ${beoDrinkItemLine(item)}`));
      }
    }
  } else {
    section("DRINKS");
    courses(true);
  }

  section("STAFF");
  pair("Captain", content.staff.productionLead);
  pair("Assistant leads", content.staff.assistantLeads.join(", "));
  for (const shift of content.staff.shifts) {
    line(`${formatBusinessDate(shift.date)} ${shift.kindLabel} ${formatBusinessTime(shift.startTime)}-${formatBusinessTime(shift.endTime)}`, true);
    pair("Activities", shift.activities);
    for (const slot of shift.slots) line(`${slot.label} - ${slot.assignee ?? "OPEN"}`);
  }

  section("SCHEDULE");
  for (const day of content.timeline) {
    if (!day.isEventDay) line(formatBusinessDate(day.date), true);
    for (const shift of day.shifts) line(`${formatBusinessTime(shift.startTime)}-${formatBusinessTime(shift.endTime)} ${shift.kindLabel}${shift.activities ? `: ${shift.activities}` : ""}`);
    for (const entry of day.entries) line(`${formatBusinessTime(entry.startTime)}-${formatBusinessTime(entry.endTime)} ${entry.activity}`);
  }
  line("TIME | EVENT | DETAILS", true);
  for (const day of content.timeline)
    for (const entry of day.entries) line(`${formatBusinessTime(entry.startTime)}-${formatBusinessTime(entry.endTime)} | ${entry.activity} | ${[entry.who, entry.where].filter(Boolean).join(", ")}`);
  if (content.runOfShow.enabled) {
    line("Run of show", true);
    for (const row of content.runOfShow.rows) line(`${formatBusinessTime(row.time)} ${row.cue} - ${row.owner} ${row.notes}`);
  }

  section("LAYOUT");
  for (const area of content.layout.areas) line(`${area.name}: ${area.notes}`);
  pair("Load-in", content.layout.loadInNotes);
  pair("Parking", content.layout.parkingNotes);

  section("SETUP/DECOR LIST");
  pair("Setup", content.setupCleanup.setupDetails);
  for (const area of content.setupCleanup.areas) line(`${area.name}: ${area.notes}`);
  for (const group of content.setupCleanup.cleanup) {
    line(group.section, true);
    for (const item of group.items) line(`[${item.checkedAt ? "x" : " "}] ${item.label}`);
  }

  section("INVENTORY PULL LISTS");
  for (const list of content.pullLists ?? []) {
    line(`Inventory - ${list.location}`, true);
    line("Left | Arrived | Qty | Item | Unload");
    for (const item of list.lines) line(`[${item.left ? "x" : " "}] | [ ] | ${item.tbd ? "TBD" : item.quantity ?? ""} | ${item.name} | ${item.unload}`);
  }

  section("PHOTOS OF SPACE");
  for (const area of content.layout.areas) line(area.name);

  section("ADDITIONAL NOTES");
  line(content.notes.additionalNotes);
  return pdf.save();
}
