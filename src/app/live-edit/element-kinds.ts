import { builtinCards, recordPages, type LayoutBlock, type LayoutBox } from "../../../shared/layout";
import { blockParts } from "../../../shared/layout-editability";
import { cardOrganizerKind, type OrganizerKind } from "../../../shared/organizers";
import type { SelectionKind, StyleControl } from "./editor-context";
import type { TextKind } from "../../../shared/text-style";

// One description per element, independent of the saved layout format. The
// page/box profiles preserve today's capabilities; future tickets can change
// an entry without adding another inspector or toolbar branch.
export type InspectorTabId = "content" | "layout" | "grid" | "style" | "visibility";
export type StyleKind = "card" | "box" | "inline" | "button";
type Profile = { tabs: readonly InspectorTabId[]; actions: readonly string[]; style?: StyleKind; styles?: readonly string[] };
type ElementDescription = Profile & {
  name: string;
  style: StyleKind;
  styles: readonly string[];
  // The kind of text it is, for its S/M/L sizes (shared/text-style.ts).
  text?: TextKind;
  page?: Profile;
  box?: Profile;
};
const full: InspectorTabId[] = ["content", "layout", "style", "visibility"];
// An organizer with an inner grid edits it in its own Grid tab.
const organizer: InspectorTabId[] = ["content", "layout", "grid", "style", "visibility"];
const inline: InspectorTabId[] = ["content", "style", "visibility"];
const gridActions = ["edit", "move", "lock", "hide", "delete"];
const surface = ["fill", "text", "border", "corners", "spacing", "accent"];
const cardStyles = [...surface, "shadow", "presets", "titleSize"];
const boxStyles = [...surface, "shadow", "presets"];
const page = { tabs: full, actions: gridActions, style: "card" as const, styles: cardStyles };
const box = { tabs: full, actions: ["edit", "move", "lock", "delete"], style: "box" as const, styles: boxStyles };
const entry = (name: string, style: StyleKind, tabs: readonly InspectorTabId[], actions: readonly string[], text?: TextKind): ElementDescription =>
  ({ name, style, tabs, actions, styles: style === "card" ? cardStyles : style === "box" ? boxStyles : style === "button" ? [...surface.filter((option) => option !== "accent"), "buttonShape", "buttonSize", "buttonColors"] : surface, text });
// S, M and L on the mini toolbar of every text.
const sized = (actions: readonly string[]) => [...actions.slice(0, -1), "small", "normal", "large", ...actions.slice(-1)];
export const elementKinds = {
  header: { ...entry("Header", "inline", ["content", "layout", "visibility"], ["edit", "hide"]), styles: [] },
  block: entry("Card", "card", organizer, gridActions),
  // Custom cards are the four organizers: Card (content), Note (a
  // notes doc), Fields (one record's fields as boxes) and Table (a list's
  // rows, the `card` kind); content can be added into Card, Note and Fields.
  card: entry("Table", "card", full, gridActions),
  "card-organizer": entry("Card", "card", organizer, gridActions),
  "note-organizer": entry("Note", "card", organizer, gridActions),
  fields: entry("Fields", "card", organizer, gridActions),
  // No Style tab: it has no card look to change.
  glance: { ...entry("At a glance", "card", ["content", "layout", "visibility"], gridActions), styles: [] },
  "table-card": entry("Table", "card", full, gridActions),
  box: entry("Box", "box", full, gridActions),
  field: entry("Field box", "box", full, ["move", "lock", "hide", "delete"]),
  heading: { ...entry("Heading", "inline", inline, sized(["words", "style", "delete"]), "heading"), page: { ...page, actions: sized(gridActions) }, box: { ...box, actions: sized(box.actions) } },
  text: { ...entry("Text", "inline", ["content", "visibility"], sized(["words", "delete"]), "body"), page: { ...page, actions: sized(gridActions) }, box: { ...box, actions: sized(box.actions) } },
  subheading: entry("Subheading", "inline", ["content", "visibility"], sized(["words", "delete"]), "subheading"),
  note: { ...entry("Note", "box", full, gridActions, "body"), page: { ...page, actions: sized(gridActions) }, box: { ...box, actions: sized(box.actions) } },
  divider: { ...entry("Divider", "box", full, gridActions), page },
  button: { ...entry("Button", "button", inline, sized(["edit", "left", "right", "into-card", "to-heading", "hide", "delete"]), "label"), page: { ...page, actions: sized(gridActions) }, box: { ...box, actions: sized(box.actions) } },
  filters: entry("Filter bar", "inline", inline, ["edit", "hide"]),
  // Its Style tab holds the header bar's Show header switch.
  table: { ...entry("Table", "inline", ["content", "style", "visibility"], ["edit", "hide", "delete"]), styles: [] },
  // A table's column, selected by its header: its settings in Content.
  column: { ...entry("Column", "inline", ["content"], ["left", "right", "hide"]), styles: [] },
  hint: entry("Hint text", "inline", ["content", "visibility"], sized(["words", "delete"]), "label"),
  list: { ...entry("List", "inline", inline, ["edit", "hide"], "body"), page: { ...page, actions: sized(gridActions) }, box: { ...box, actions: sized(box.actions) } },
  row: entry("Row", "inline", [], []),
  cell: entry("Cell", "inline", [], []),
  stack: entry("Stack", "inline", [], []),
} satisfies Record<SelectionKind, ElementDescription> & Record<string, ElementDescription>;
export type ElementKind = keyof typeof elementKinds;
export type ElementContext = "page" | "box";
export function describeElement(kind: ElementKind, context?: ElementContext): ElementDescription {
  const description: ElementDescription = elementKinds[kind];
  return { ...description, ...(context && description[context]) };
}
// The tab each look control of an element is in, by the tabs it draws. A card or
// box on a grid has its spacing in the Layout tab (`spacingIn`); a table column
// has its alignment in Content, and nothing else has one of its own.
export function controlTabs(kind: ElementKind, context: ElementContext | undefined, drawn: readonly InspectorTabId[], spacingIn: InspectorTabId = "style"): Partial<Record<StyleControl, InspectorTabId>> {
  const { styles } = describeElement(kind, context);
  return {
    ...(drawn.includes("style") && styles.includes("fill") && { background: "style" }),
    ...(drawn.includes("style") && styles.includes("border") && { border: "style" }),
    ...(drawn.includes(spacingIn) && styles.includes("spacing") && { spacing: spacingIn }),
    ...(kind === "column" && drawn.includes("content") && { align: "content" }),
  };
}
// A wording key ("proposals.library.search.placeholder") is never a
// name the Admin reads: an element labelled with one is named by its kind.
export const isCopyKey = (label: string) => /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/i.test(label.trim());
export const elementName = (kind: ElementKind, label?: string) =>
  label && !isCopyKey(label) ? label : elementKinds[kind].name;
export const blockElementKind = (block: LayoutBlock): ElementKind =>
  isGlance(block) ? "glance" : block.kind === "text" ? block.variant
  : block.kind === "card" ? (block.card.organizer === "card" ? "card-organizer" : block.card.organizer === "note" ? "note-organizer" : block.card.display.type === "boxes" ? "fields" : "card")
  : "block";
// The kind of text an element is, or undefined when it has none.
export const textKindOf = (kind: ElementKind) => describeElement(kind).text;
export const boxElementKind = (box: LayoutBox): ElementKind => box.kind;
// The facts row at the top of a record page. It sits straight on the page: no
// title, no card look, it never folds, and its line is as tall as its facts.
export const isGlance = (block: LayoutBlock) => block.kind === "builtin" && block.id === "at-a-glance";
// Which organizer a page block is, so its Style tab and its look on
// the page draw the presets for that kind: a custom card by its organizer kind,
// a built-in by what it holds (a card config's display, or the
// layout-aware tables and field cards in blockParts). Other built-ins are
// Cards; a Divider is none.
export function blockOrganizerKind(pageKey: string, block: LayoutBlock): OrganizerKind | null {
  if (isGlance(block)) return "fields";
  if (block.kind === "text") return null;
  if (block.kind === "card") return cardOrganizerKind(block.card);
  const display = block.data?.display ?? builtinCards[`${pageKey}/${block.id}`]?.display;
  if (display) return display.type === "boxes" ? "fields" : "table";
  const parts = blockParts[`${pageKey}/${block.id}`];
  return parts?.tables?.length ? "table" : parts?.fieldCards?.length || recordPages[pageKey]?.fieldCards.includes(block.id) ? "fields" : "card";
}
