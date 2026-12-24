import { cardOrganizerKind, type OrganizerKind } from "./organizers";
// The four organizers by name.
const organizerNames: Record<OrganizerKind, string> = { card: "Card", note: "Note", fields: "Fields", table: "Table" };
import { layoutItemGone, type BoxGrid, type LayoutBox, type LayoutLifecycle, type StoredLayoutDoc } from "./layout";
import { placeRestoredBox } from "./page-grid-edit";

export type DeletedItem = { key: string; kind: string; builtin: boolean; state: LayoutLifecycle };
// Stable paths are internal identifiers, never inferred from editable labels.
export function layoutItems(doc: StoredLayoutDoc): DeletedItem[] {
  const items: DeletedItem[] = [];
  for (const block of doc.blocks) {
    items.push({ key: `block/${block.id}`, kind: block.kind === "text" ? "Text" : block.kind === "card" ? organizerNames[cardOrganizerKind(block.card)] : "Card", builtin: block.kind === "builtin", state: block });
    const display = block.kind === "card" ? block.card.display : block.kind === "builtin" ? block.data?.display : undefined;
    if (display?.type === "boxes") for (const box of display.boxes)
      items.push({ key: `card-box/${block.id}/${box.id}`, kind: box.kind === "field" ? "Field Box" : "Text Box", builtin: false, state: box });
  }
  for (const [key, state] of Object.entries(doc.tables)) items.push({ key: `table/${key}`, kind: "Table", builtin: true, state });
  for (const [table, filters] of Object.entries(doc.tableFilters ?? {})) for (const filter of filters)
    items.push({ key: `table-filter/${table}/${filter.id}`, kind: "Filter", builtin: !filter.field, state: filter });
  for (const [key, state] of Object.entries(doc.headers ?? {})) items.push({ key: `header/${key}`, kind: "Header", builtin: true, state });
  // Deleted wording (help text, empty states, a renamed block heading).
  for (const [key, state] of Object.entries(doc.texts ?? {})) items.push({ key: `text/${key}`, kind: "Text", builtin: true, state });
  // A button, toggle or filter in a row; a part of a built-in card.
  for (const [row, config] of Object.entries(doc.rows ?? {})) for (const [id, state] of Object.entries(config.items ?? {}))
    items.push({ key: `row-item/${row}/${id}`, kind: row.endsWith(".parts") ? "Part" : "Button", builtin: true, state });
  for (const [card, config] of Object.entries(doc.fieldBoxes)) for (const box of config.boxes)
    items.push({ key: `field-box/${card}/${box.id}`, kind: box.kind === "field" ? "Field Box" : "Text Box", builtin: box.kind === "field", state: box });
  return items;
}
export function changeDeletedItem<D extends StoredLayoutDoc>(doc: D, key: string, action: "restore" | "permanent"): D {
  const next = structuredClone(doc);
  const item = layoutItems(next).find((item) => item.key === key);
  if (!item?.state.deleted || item.state.removed) return doc;
  delete item.state.deleted;
  if (action === "restore") {
    // A restored block is shown even if it was hidden before deletion.
    if (key.startsWith("block/")) {
      const block = next.blocks.find((block) => `block/${block.id}` === key);
      if (block?.kind === "builtin") delete block.hidden;
    }
    // A restored box on a card grid returns to its last cell when
    // that is still one free cell or merged area, else to the first empty
    // cell or a new row at the bottom.
    const [type, parent, id] = key.split("/");
    const block = type === "card-box" ? next.blocks.find((b) => b.id === parent) : undefined;
    const container = type === "field-box" ? next.fieldBoxes[parent]
      : block?.kind === "card" ? block.card.display : block?.kind === "builtin" ? block.data?.display : undefined;
    // Only a version 5 grid; an older one converts on read with the box at its hint.
    if (container && "boxes" in container && container.grid && !("cols" in container.grid)) {
      const placed = placeRestoredBox({ grid: container.grid as BoxGrid["grid"], boxes: container.boxes as LayoutBox[] }, id);
      (container as { grid: BoxGrid["grid"] }).grid = placed.grid;
      container.boxes = placed.boxes;
    }
    return next;
  }
  if (item.builtin) { item.state.removed = true; return next; }
  const [type, parent, id] = key.split("/");
  if (type === "block") {
    next.blocks = (next.blocks as D["blocks"][number][]).filter((block) => block.id !== parent) as D["blocks"];
    for (const header of Object.keys(next.headers ?? {})) if (header.startsWith(`${parent}.`)) delete next.headers![header];
    for (const row of Object.keys(next.rows ?? {})) if (row.startsWith(`${parent}.`)) delete next.rows![row];
  }
  else if (type === "field-box") next.fieldBoxes[parent].boxes = next.fieldBoxes[parent].boxes.filter((box) => box.id !== id);
  else {
    const block = next.blocks.find((block) => block.id === parent);
    const display = block?.kind === "card" ? block.card.display : block?.kind === "builtin" ? block.data?.display : undefined;
    if (display?.type === "boxes") display.boxes = display.boxes.filter((box) => box.id !== id);
  }
  return next;
}
export function layoutLifecycleChanges(before: StoredLayoutDoc, after: StoredLayoutDoc) {
  const previous = new Map(layoutItems(before).map((item) => [item.key, item]));
  const current = new Map(layoutItems(after).map((item) => [item.key, item]));
  return [...new Set([...previous.keys(), ...current.keys()])].flatMap((key) => {
    const old = previous.get(key)?.state;
    const next = current.get(key)?.state;
    const action = next?.removed && !old?.removed ? "permanent-delete"
      : next?.deleted && !old?.deleted ? "delete"
      : old?.deleted && !next ? "permanent-delete"
      : old?.deleted && next && !layoutItemGone(next) ? "restore" : null;
    return action ? [{ key, action }] : [];
  });
}
