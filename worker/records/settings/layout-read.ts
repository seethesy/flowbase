import { builtinCardKey, builtinCards, layoutTables, recordPages, settingsFieldCards, tableOfKey, withoutRemovedFields, type LayoutDoc } from "../../../shared/layout";
import { leadingBlocks, pageDefaults, resetToDefault } from "../../../shared/page-layout-defaults";
import { closeUp, withLeadingBlock } from "../../../shared/page-grid";
import { liveEditRenames, renameLayoutDoc } from "../../../shared/live-edit-renames";
import type { LiveEditManifest } from "../../../shared/live-edit-orphans";
import manifestJson from "../../../shared/generated/live-edit-keys.json";

// How a saved page layout reads against the code as it is now.

// Every layout block id the code has, built by scripts/live-edit-keys.mjs.
const manifest = manifestJson as LiveEditManifest;
// The built-in block ids a page's code has now, if it has any.
export const codeBlockIds = (pageKey: string): readonly string[] => manifest.layout[pageKey]?.blocks ?? [];

// A built-in block the code no longer has leaves its cell empty: it
// isn't sent, so the page grid never waits for it. The orphan report still
// lists it from the saved row.
function withoutDroppedBuiltins(pageKey: string, doc: LayoutDoc): LayoutDoc {
  const known = manifest.layout[pageKey]?.blocks;
  if (!known) return doc;
  return { ...doc, blocks: doc.blocks.filter((block) => block.kind !== "builtin" || known.includes(block.id)) };
}

// The field boxes saved for a field card the page no longer has go too, so the
// layout can be saved again.
function withoutDroppedFieldCards(pageKey: string, doc: LayoutDoc): LayoutDoc {
  const known = recordPages[pageKey]?.fieldCards ?? settingsFieldCards[pageKey] ?? [];
  if (Object.keys(doc.fieldBoxes).every((key) => known.includes(key))) return doc;
  return { ...doc, fieldBoxes: Object.fromEntries(Object.entries(doc.fieldBoxes).filter(([key]) => known.includes(key))) };
}

// The columns, filters and rows saved for a card that is no longer a table (an
// event's Tasks card is a checklist) go too: the card draws as its code does,
// and the layout can be saved again.
function withoutDroppedTables(pageKey: string, doc: LayoutDoc): LayoutDoc {
  const known = <V>(tables: Record<string, V>, table: (key: string) => string | null) =>
    Object.fromEntries(Object.entries(tables).filter(([key]) => layoutTables[table(key) ?? ""]));
  return {
    ...doc,
    blocks: doc.blocks.map((block) =>
      block.kind === "builtin" && block.data && !builtinCards[builtinCardKey(pageKey, block.id)] ? { ...block, data: undefined } : block),
    tables: known(doc.tables, (key) => tableOfKey(pageKey, key)),
    ...(doc.tableFilters ? { tableFilters: known(doc.tableFilters, (key) => key) } : {}),
  };
}

// On the pages listed here a built-in taken out for good (removed blocks in
// shared/live-edit-renames.ts) closes up instead of leaving its cell empty, so
// the cards that moved elsewhere (the Marketing tabs' notes, My schedule's cards,
// the BEO and proposal pages' facts and lists, Settings' switches, the profile's
// notification settings) leave no gap and the other cards keep their places.
const closingPages = ["staffing.schedule", "beo.detail", "proposals.detail", "settings.notifications", "notifications.settings"];
const closesUp = (pageKey: string) => pageKey.startsWith("marketing.") || closingPages.includes(pageKey);
function withRemovedClosed(pageKey: string, doc: LayoutDoc): LayoutDoc {
  if (!closesUp(pageKey)) return doc;
  const ids = removedIds(pageKey);
  return ids.length ? closeUp(doc, new Set(ids)) : doc;
}

// The page's built-ins taken out for good.
function removedIds(pageKey: string): string[] {
  const prefix = `${pageKey}/`;
  const known = manifest.layout[pageKey]?.blocks ?? [];
  return liveEditRenames.removed.blocks
    .filter((entry) => entry.startsWith(prefix))
    .map((entry) => entry.slice(prefix.length))
    .filter((id) => !known.includes(id));
}

// A page with a default in shared/page-layout-defaults.ts had its cards rearranged as
// a whole: a layout that still places a built-in taken out for good goes back
// to that default, with the cards the Admin added under it.
function withOldPageReset(pageKey: string, doc: LayoutDoc): LayoutDoc {
  const standard = pageDefaults[pageKey];
  const ids = standard ? removedIds(pageKey) : [];
  return standard && doc.blocks.some((block) => block.kind === "builtin" && ids.includes(block.id)) ? resetToDefault(doc, standard) : doc;
}

// A card that opens the page now, at the top of a layout saved before it.
const withLeading = (pageKey: string, doc: LayoutDoc) => (leadingBlocks[pageKey] ? withLeadingBlock(doc, leadingBlocks[pageKey]) : doc);

// A saved layout as pages read it: renamed block and field-card ids
// under their new ids, a rearranged page back at its default, removed fields and the built-ins, field cards and tables
// the code dropped left out.
export const layoutAsRead = (pageKey: string, doc: LayoutDoc): LayoutDoc =>
  withoutRemovedFields(pageKey, withoutDroppedTables(pageKey, withoutDroppedFieldCards(pageKey, withoutDroppedBuiltins(pageKey, withLeading(pageKey, withRemovedClosed(pageKey, withOldPageReset(pageKey, renameLayoutDoc(pageKey, doc, liveEditRenames))))))));
