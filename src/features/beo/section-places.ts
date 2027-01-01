import type { BeoOptionalSection } from "../../../shared/beo";
import { beoCustomEmpty, beoSectionId, beoSectionList, beoSectionPrints, isOptionalSection, withBeoSection } from "../../../shared/beo-document";
import type { TemplateBlock } from "../../../shared/document-template";
import { customSectionId, documentSections, layoutToChange, renderValues, type DocumentSection, type RenderInput } from "../../../shared/proposal-model";
import { besideOf, inOrder, placeOf, withoutSection, withPlace, type DocumentLayout } from "../../../shared/section-layout";
import type { StructuredDocument } from "../../../shared/structured-document";
import { blankCustomSection } from "../sales/structured-editor/structured-editor";

// The sections of a BEO that come and go: Run of the Show, Rental Division List and
// custom sections. A new one goes after the section someone is at, and one that is
// taken out leaves the rest where they were.

export type AddedSection = BeoOptionalSection | "custom";

const listed = (input: RenderInput, order: readonly string[]) => inOrder(documentSections(input).filter((one) => !one.pageBreak && !one.header), order);
function printing(input: RenderInput, sections: readonly DocumentSection[]) {
  const values = renderValues(input);
  const look = { inColor: Boolean(input.template.content.style.colors) };
  return sections.filter(({ entry, custom }) => (custom ? !beoCustomEmpty(custom, values) : entry && beoSectionPrints(entry, input.document, values, look)));
}

// The BEO with a section added, and the section's id. `after`: null puts it where a
// BEO has a section its template says nothing of (beoSectionList).
export function withAdded(input: RenderInput, section: AddedSection, after: string | null): { document: StructuredDocument; id: string } {
  const custom = section === "custom" ? blankCustomSection() : null;
  const { document } = input;
  const next = custom ? { ...document, customSections: [...document.customSections, custom] } : withBeoSection(document, section as BeoOptionalSection, true);
  const added = { ...input, document: next };
  const id = custom ? customSectionId(custom) : listed(added, []).find(({ entry }) => entry?.key === section)?.id ?? section;
  const base = layoutToChange(input);
  const before = listed(input, base.order);
  if (!before.some((one) => one.id === after)) {
    if (!document.layout) return { document: next, id };
    return { document: { ...next, layout: { ...base, order: listed(added, base.order).map((one) => one.id) } }, id };
  }
  // Of two side by side, after both.
  const beside = besideOf(printing(input, before), base, after!);
  const order = listed(added, base.order).map((one) => one.id).filter((one) => one !== id);
  order.splice(Math.max(order.indexOf(after!), beside ? order.indexOf(beside.id) : -1) + 1, 0, id);
  return { document: { ...next, layout: { ...base, order } }, id };
}

export const canRemove = ({ custom, entry }: DocumentSection) => Boolean(custom) || Boolean(entry && isOptionalSection(entry.key));

// The BEO without a section. What was typed in Run of the Show or the Rental Division
// List stays with it, unseen, until the BEO is saved. A page it started is started by
// the section after it.
export function withRemoved(input: RenderInput, id: string): StructuredDocument {
  const { document } = input;
  const section = documentSections(input).find((one) => one.id === id);
  if (!section || !canRemove(section)) return document;
  const next = section.custom ? { ...document, customSections: document.customSections.filter((one) => one !== section.custom) } : withBeoSection(document, section.entry!.key as BeoOptionalSection, false);
  const base = layoutToChange(input);
  const sections = listed(input, base.order);
  const prints = printing(input, sections);
  const beside = besideOf(prints, base, id);
  const { newPage } = placeOf(base, id);
  if (!document.layout && !beside && newPage === "off") return next;
  const heir = beside ?? sections.slice(sections.findIndex((one) => one.id === id) + 1).find((one) => prints.includes(one));
  let layout: DocumentLayout = withoutSection(prints, base, id);
  if (heir && newPage !== "off" && placeOf(layout, heir.id).newPage === "off") layout = withPlace(layout, heir.id, { newPage });
  return { ...next, layout };
}

// The section on the page someone works in, from the id of its card in Content.
export function sectionOfCard(input: RenderInput, card: string | null): string | null {
  if (!card) return null;
  if (card.startsWith("custom-")) return customSectionId({ id: card.slice("custom-".length) });
  const key = card.slice("beo-".length);
  if (key === "custom") return input.document.customSections.length ? customSectionId(input.document.customSections.at(-1)!) : null;
  const entry = beoSectionList(input.template.content.blocks as TemplateBlock[], input.document, { inColor: Boolean(input.template.content.style.colors) }).findLast((one) => one.key === key);
  return entry ? beoSectionId(entry) : null;
}
