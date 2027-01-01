import { describe, expect, it } from "vitest";
import type { BeoView } from "../../shared/beo";
import { beoDetails, momentNow, type DetailCard, type DetailRow } from "../../shared/beo-details";
import { plainText, rowSections, type DocBlock } from "../../shared/doc-model";
import { baseBeoContent, weddingBeoContent, type TemplateContent } from "../../shared/document-template";
import { projectBeo } from "../../shared/policy";
import { printedSections, type RenderInput } from "../../shared/proposal-model";
import { sampleBeo } from "../../src/features/documents/render/sample-beo";
import { beoView, emptyBeoView } from "../fixtures/beo/beo-view";
import { olderBeo, picture, PICTURE } from "../fixtures/beo/older-beo";

const ID = "00000000-0000-4000-8000-0000000000be";
const sample = (content: TemplateContent) => sampleBeo({ id: ID, templateId: ID, number: 1, content });
const plain = (content = baseBeoContent()): TemplateContent => ({ ...content, style: { ...content.style, colors: undefined } });
// A BEO that was imported, as its page has it.
function imported(view: BeoView = beoView(), seesContacts = true): RenderInput {
  const { document, values, template, guestCount, company } = olderBeo(view, { seesContacts }).context;
  return { template, document, values, title: view.content.event.title, guestCount, company, images: { photos: new Map([[PICTURE.plan, picture("Patio")], [PICTURE.dock, picture("Dock")]]) } };
}

const words = (text: string) => text.replaceAll("[x]", "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const saidBy = (row: DetailRow): string[] =>
  (row.kind === "rule" ? [] : row.kind === "pictures" ? row.pictures.map((one) => one.caption)
    : [row.lead, row.end, ...row.text.map((one) => one.text), ...row.under.flat().map((one) => one.text), ...row.tags.map((one) => one.label)]);
// Everything a card shows, with what its screen adds from the event's records.
function shownIn(input: RenderInput, card: DetailCard | undefined): Set<string> {
  const { people, schedule, pullLists } = beoDetails(input);
  const { restrictions } = input.document.beo!;
  return new Set([
    ...(card?.rows.flatMap(saidBy) ?? []),
    // The blocks have names of their own for what they show.
    ...(card?.kind === "summary" ? ["address location client contact phone time"] : []),
    ...(card?.kind === "summary" ? [people.venue, people.client, people.captain].flatMap((one) => Object.values(one ?? {})) : []),
    ...(card?.kind === "schedule" ? schedule.flatMap((one) => [one.day, one.time, one.until && `until ${one.until}`, one.what, ...one.under]) : []),
    ...(card?.kind === "pull_lists" ? pullLists.flatMap((one) => [one.name, ...one.sections.flatMap((section) => [section.name, ...section.lines.flatMap((line) => [line.name, line.quantity, line.place, line.loaded ? "loaded" : ""])])]) : []),
    ...(card?.restrictions ? [JSON.stringify(restrictions)] : []),
  ].flatMap(words));
}
// The lines of a section as the document prints them: each paragraph, and each cell.
const linesOf = (blocks: readonly DocBlock[]): string[] => blocks.flatMap((block): string[] => {
  if (block.kind === "rows") return linesOf(rowSections(block));
  if (block.kind === "section") return linesOf(block.blocks);
  // The restrictions are drawn from the same record on both.
  if (block.kind === "table") return block.frame ? [] : block.rows.flatMap((row) => row.cells.flatMap((cell) => (cell.header ? [] : linesOf(cell.blocks))));
  if (block.kind !== "paragraph") return [];
  return [block.content.map((part) => (part.kind === "text" || part.kind === "tag" ? part.text : part.kind === "lineBreak" ? "\n" : " ")).join(""), block.end ? plainText([{ kind: "paragraph", content: block.end }]) : ""];
});
const imagesOf = (blocks: readonly DocBlock[]): number => blocks.reduce((sum, block) => sum + (
  block.kind === "rows" ? imagesOf(rowSections(block)) : block.kind === "section" ? imagesOf(block.blocks)
    : block.kind === "table" ? block.rows.reduce((all, row) => all + row.cells.reduce((some, cell) => some + imagesOf(cell.blocks), 0), 0)
      : block.kind === "paragraph" ? block.content.filter((part) => part.kind === "image").length : 0), 0);

// What the document prints and Details doesn't say, by section.
function missing(input: RenderInput): string[] {
  const { cards } = beoDetails(input);
  const { header, sections } = printedSections(input);
  const everything = (lines: string[], shown: Set<string>, name: string) =>
    lines.flatMap((line) => { const left = words(line).filter((word) => !shown.has(word)); return left.length ? [`${name}: ${line.trim()} (${left.join(" ")})`] : []; });
  return [
    ...everything(linesOf(header), shownIn(input, cards.find((card) => card.kind === "summary")), "header"),
    ...sections.flatMap(({ id, name, key, blocks }) => {
      const own = blocks[0]?.kind === "paragraph" && blocks[0].heading && blocks[0].heading <= 2 ? blocks.slice(1) : blocks;
      const card = cards.find((one) => one.id === id) ?? (key === "timeline" ? cards.find((one) => one.kind === "schedule") : undefined);
      const shown = shownIn(input, card);
      // The schedule can be the end of the summary.
      if (key === "summary") for (const word of shownIn(input, cards.find((one) => one.kind === "schedule"))) shown.add(word);
      return everything(linesOf(own), shown, name);
    }),
  ];
}
const pictureCount = (input: RenderInput) => beoDetails(input).cards.reduce((sum, card) => sum + card.rows.reduce((all, row) => all + (row.kind === "pictures" ? row.pictures.length : 0), 0), 0);
const cardOf = (input: RenderInput, kind: DetailCard["kind"]) => beoDetails(input).cards.find((card) => card.kind === kind);
const rowText = (row: DetailRow) => (row.kind === "rule" || row.kind === "pictures" ? row.kind : row.text.map((one) => one.text).join(""));

describe("Details says everything the document prints", () => {
  const cases: [string, () => RenderInput][] = [
    ["a full BEO", () => sample(baseBeoContent())],
    ["a full wedding BEO", () => sample(weddingBeoContent())],
    ["a full BEO in the plain look", () => sample(plain())],
    ["a wedding BEO in the plain look", () => sample(plain(weddingBeoContent()))],
    ["an imported BEO", () => imported()],
    ["a short BEO", () => imported(emptyBeoView())],
  ];
  it.each(cases)("for %s", (_, make) => {
    const input = make();
    const { sections } = printedSections(input);
    expect(missing(input)).toEqual([]);
    expect(pictureCount(input)).toBe(sections.reduce((sum, one) => sum + imagesOf(one.blocks), 0));
  });

  it("has a card for each section that prints, in the order a crew reads them, and none for the rest", () => {
    expect(beoDetails(sample(baseBeoContent())).cards.map((card) => card.kind)).toEqual(["summary", "schedule", "food", "drinks", "staff", "pull_lists", "setup", "photos", "other"]);
    expect(beoDetails(imported(emptyBeoView())).cards.map((card) => card.kind)).toEqual(expect.not.arrayContaining(["drinks", "photos", "setup"]));
  });

  it("puts the summary's facts first and the people in blocks of their own", () => {
    const { people } = beoDetails(sample(baseBeoContent()));
    expect(cardOf(sample(baseBeoContent()), "summary")!.rows.map((row) => (row.kind === "fact" ? row.lead : row.kind))).toEqual([
      "Date", "Guests", "Event", "Set Up", "Breakdown", "Food Ready By", "Event Type", "Transportation", "Components", "Booking Manager",
    ]);
    expect(people).toEqual({
      venue: { name: "The Sample Glasshouse", address: "100 Example Way, Washington, DC" },
      client: { name: "Juniper Example Co.", contact: "Olivia Sample", phone: "(202) 555-0145", email: "" },
      captain: { name: "Jordan Sample", phone: "" },
    });
  });

  it("gives a dish its servings, its note and its tags", () => {
    const dish = cardOf(sample(baseBeoContent()), "food")!.rows.find((row) => rowText(row) === "Herbed Farro Salad");
    expect(dish).toMatchObject({ kind: "line", end: "80", under: [[{ text: "dressing and nuts on the side" }]], tags: [{ label: "Nut Allergy", tone: "allergy" }, { label: "Vegetarian", tone: "dietary" }, { label: "Dairy Free" }, { label: "Egg Free" }] });
  });

  it("flags a slot nobody has in both looks", () => {
    const open = (input: RenderInput) => cardOf(input, "staff")!.rows.filter((row) => row.kind !== "rule" && row.kind !== "pictures" && row.text.some((one) => one.open)).length;
    expect([open(sample(baseBeoContent())), open(sample(plain()))]).toEqual([2, 2]);
  });
});

describe("Details for someone without contact access", () => {
  const view = beoView();
  view.content.staff.productionLeadPhone = "5550103";
  const seenBy = (role: "staff" | "part_time_staff") =>
    beoDetails(imported({ ...view, content: projectBeo({ userId: ID, role, employmentType: "part_time" }, view.content) }, role === "staff"));

  it("has no phone or email", () => {
    const hidden = seenBy("part_time_staff");
    expect(seenBy("staff").people).toMatchObject({ client: { phone: "5550100" }, captain: { name: "Robin Sample", phone: "5550103" } });
    expect(hidden.people.captain).toEqual({ name: "Robin Sample", phone: "" });
    expect(hidden.people.client).toEqual({ name: "Testwood Family", contact: "Pat Example", phone: "", email: "" });
    expect(JSON.stringify(hidden)).not.toMatch(/555|@example/);
  });
});

describe("The entry of now", () => {
  const input = sample(baseBeoContent());
  const { schedule } = beoDetails(input);
  // 14 November 2026 in Washington is five hours behind UTC.
  const at = (time: string, day = "14") => momentNow(schedule, input.document, new Date(`2026-11-${day}T${time}:00-05:00`));

  it("is the last one to have started while the event is on", () => {
    expect(at("17:20")).toBe("2026-11-14T17:15");
    expect(at("17:15")).toBe("2026-11-14T17:15");
    expect(at("23:15")).toBe("2026-11-14T22:00");
  });
  it("is none before the first entry, after the last one, and on another day", () => {
    expect([at("12:59"), at("23:45"), at("17:20", "13"), at("17:20", "15")]).toEqual([null, null, null, null]);
  });
  it("goes past midnight, and by the day an entry names", () => {
    const own = sample(baseBeoContent());
    const row = (id: string, time: string) => ({ ...own.document.beo!.timeline[0], id, time, what: id, who: "" });
    own.document.beo!.timeline = [row("load", "Nov 13, 2026, 3:00 PM"), row("doors", "6:00 PM – 7:00 PM"), row("last", "11:30 PM"), row("strike", "12:30 AM – 2:00 AM")] ;
    expect(beoDetails(own).schedule.map((one) => [one.day, one.time, one.until, one.from, one.to])).toEqual([
      ["Nov 13, 2026", "3:00 PM", "", "2026-11-13T15:00", null],
      ["", "6:00 PM", "7:00 PM", "2026-11-14T18:00", "2026-11-14T19:00"],
      ["", "11:30 PM", "", "2026-11-14T23:30", null],
      ["", "12:30 AM", "2:00 AM", "2026-11-15T00:30", "2026-11-15T02:00"],
    ]);
  });
});
