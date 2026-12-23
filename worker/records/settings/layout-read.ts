import { recordPages, settingsFieldCards, withoutRemovedFields, type LayoutDoc } from "../../../shared/layout";
import { closeUp } from "../../../shared/page-grid";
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

// On the pages listed here a built-in taken out for good (removed blocks in
// shared/live-edit-renames.ts) closes up instead of leaving its cell empty, so
// the cards that moved elsewhere (the Marketing tabs' notes, My schedule's cards,
// the BEO and proposal pages' facts and lists) leave no gap and the other cards
// keep their places.
const closingPages = ["staffing.schedule", "beo.detail", "proposals.detail"];
const closesUp = (pageKey: string) => pageKey.startsWith("marketing.") || closingPages.includes(pageKey);
function withRemovedClosed(pageKey: string, doc: LayoutDoc): LayoutDoc {
  if (!closesUp(pageKey)) return doc;
  const prefix = `${pageKey}/`;
  const known = manifest.layout[pageKey]?.blocks ?? [];
  const ids = liveEditRenames.removed.blocks
    .filter((entry) => entry.startsWith(prefix))
    .map((entry) => entry.slice(prefix.length))
    .filter((id) => !known.includes(id));
  return ids.length ? closeUp(doc, new Set(ids)) : doc;
}

// A saved layout as pages read it: renamed block and field-card ids
// under their new ids, removed fields and the built-ins and field cards the code
// dropped left out.
export const layoutAsRead = (pageKey: string, doc: LayoutDoc): LayoutDoc =>
  withoutRemovedFields(pageKey, withoutDroppedFieldCards(pageKey, withoutDroppedBuiltins(pageKey, withRemovedClosed(pageKey, renameLayoutDoc(pageKey, doc, liveEditRenames)))));
