import { filledRentals, filledRunOfShow, type RunOfShowRow } from "./beo";
import { beoCustomEmpty, beoOptional, beoSectionPrints, startingOptional, withBeoOptional, type BeoOptional, type BeoSectionKey } from "./beo-document";
import type { PublishedTemplate, TemplateBlock } from "./document-template";
import { documentSections, layoutToChange, renderValues, type DocumentSection, type RenderInput } from "./proposal-model";
import { inOrder, placesSections, withoutPlaces } from "./section-layout";
import type { StructuredDocument } from "./structured-document";

// A BEO changed to another template. Its sections, their places and its look become
// the new template's; everything typed on it stays, with its text styles and servings.
// Nothing here saves.

export type TemplateSwitch = {
  document: StructuredDocument;
  // The names of the sections that come, that go and that the new template lacks but
  // someone filled in, which stand at the end.
  added: string[];
  removed: string[];
  atEnd: string[];
  // Whether the BEO had places of its own, which the new template's take over.
  replacesPlaces: boolean;
};

// The sections someone types on the BEO itself.
const typedHere: readonly BeoSectionKey[] = ["setup", "run_of_show", "rental_division", "photos", "custom", "notes"];
const inside = (input: RenderInput) => documentSections(input).filter((one) => !one.pageBreak && !one.header);
// The same section in two templates: what it shows, or for a text its name.
const same = ({ entry, block, name }: DocumentSection) => (entry && entry.key !== "locked" ? entry.key : `${block?.kind}:${name}`);

const words = (rows: readonly RunOfShowRow[]) => JSON.stringify(filledRunOfShow(rows).map(({ time, cue, owner, notes }) => [time, cue.trim(), owner.trim(), notes.trim()]));
// The two sections a template can start a BEO with. One nobody wrote in follows the
// template; one with something in it stays, as it is.
function optionalAfter(now: BeoOptional, from: readonly TemplateBlock[], to: readonly TemplateBlock[]): BeoOptional {
  const starts = startingOptional(to);
  const program = filledRunOfShow(now.runOfShow.rows).length > 0 && words(now.runOfShow.rows) !== words(startingOptional(from).runOfShow.rows);
  const rentals = filledRentals(now.rentalDivision.rows).length > 0;
  return {
    runOfShow: program ? { ...now.runOfShow, enabled: now.runOfShow.enabled || starts.runOfShow.enabled } : starts.runOfShow,
    rentalDivision: rentals ? { ...now.rentalDivision, enabled: now.rentalDivision.enabled || starts.rentalDivision.enabled } : starts.rentalDivision,
  };
}

export function withBeoTemplate(input: RenderInput, next: PublishedTemplate): TemplateSwitch {
  const before = inside(input);
  const { content } = next;
  const optional = beoOptional(input.document);
  const own = {
    ...input.document,
    templateId: next.templateId, templateVersionId: next.id, templateVersion: next.number,
    layout: withoutPlaces(input.document.layout, content.layout),
  };
  const made = { ...input, template: { content }, document: optional ? withBeoOptional(own, optionalAfter(optional, input.template.content.blocks, content.blocks)) : own };
  const values = renderValues(made);
  const sections = inside(made);
  const blocks = new Set(sections.flatMap(({ entry }) => (entry?.block ? [entry.key] : [])));
  const kept = sections.filter(({ entry, custom }) => entry && typedHere.includes(entry.key) && !blocks.has(entry.key)
    && (custom ? !beoCustomEmpty(custom, values) : beoSectionPrints(entry, made.document, values)));
  // Where the template says nothing of a section, it can stand between two others.
  const base = layoutToChange(made);
  const order = inOrder(sections, base.order);
  const moved = [...order.filter((one) => !kept.includes(one)), ...kept];
  const document = moved.every((one, at) => one === order[at]) ? made.document : { ...made.document, layout: { ...base, order: moved.map((one) => one.id) } };
  const names = (list: readonly DocumentSection[], other: readonly DocumentSection[]) =>
    [...new Set(list.filter((one) => !other.some((two) => same(two) === same(one))).map((one) => one.name).filter(Boolean))];
  return {
    document,
    added: names(sections, before),
    removed: names(before, sections),
    atEnd: kept.map((one) => one.name || "Untitled Section"),
    replacesPlaces: placesSections(input.document.layout),
  };
}
