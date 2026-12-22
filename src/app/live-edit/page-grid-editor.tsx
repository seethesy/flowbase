import { gridActions } from "./grid-actions";
import { blockElementKind, blockOrganizerKind, elementName } from "./element-kinds";
import { lazy, Suspense, useCallback, useContext, useEffect, useState, type DragEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlignHorizontalJustifyStart, EyeOff, Lock, Pencil, Unlock } from "lucide-react";
import { Button } from "../../components/ui/button";
import { builtinCard, layoutItemGone, MAX_BLOCKS, MAX_CARDS, recordPages, tableOfKey, type BoxGrid, type CardConfig, type LayoutBlock, type LayoutDoc } from "../../../shared/layout";
import { changeDeletedItem, layoutItems } from "../../../shared/layout-deletion";
import {
  boxGridOf,
  defaultBoxGrid,
  FREE_TOTAL,
  getLine,
  sameSlot,
  slotAt,
  slotKey,
  slotOf,
  type GridDoc,
  type GridResult,
  type LineRef,
  type Slot,
  type Target,
} from "../../../shared/page-grid";
import {
  addBlock,
  addBlockInNewRow,
  dropBlock,
  removeRow,
  addFreeBlock,
  allSlots,
  emptySlots,
  moveBlock,
  occupants,
  placeName,
  restack,
  restoreBlock,
  setPlacement,
} from "../../../shared/page-grid-edit";
import { activeRoleKeys } from "../../../shared/access";
import { fieldRegistry, type SourceKey } from "../../../shared/fields";
import { roleLabel } from "../../services/users";
import { blockFixedReason, blockPartKind, blockParts, fixedReasonText } from "../../../shared/layout-editability";
import { DeleteLayoutButton, useDeletion } from "./layout-deletion";
import { addBox, contentPlaceholder, defaultContentText, emptyBoxGrid, insertBoxRow, newBoxId, textBox, variantNames } from "./box-editor";
import { cardOrganizerKind, CONTENT_ORGANIZER_SOURCE, nextTitle, organizerTitleBase, organizerTitles, titleTaken } from "../../../shared/organizers";
import { addName } from "./text-variants";
import { CanvasTextInput, ContentSettings } from "./content-settings";
import { GlanceContent } from "./glance";
import { textSizeActions } from "./inspector-controls";
import type { BuiltinBlock, PageLayout } from "./layout-state";
import { styleClass, styleVars } from "./layout-style-view";
import { cleanStyle, StylePanel } from "./layout-style";
import { BuiltinTitle } from "./builtin-title";
import { presetStyle } from "../../../shared/card-presets";
import { BlockContent, blockLook, blockName, blockTextKind, blockVisible, GridNesting, HiddenHere, pageGap, PageDefaultsStyle, useBlockFolds, useGridFrame } from "./page-grid";
import { usePageDefaults } from "./app-defaults";
import { GridCanvas, lineCrumb, MiniToolbar, slotCrumbs, type ItemFrame } from "./grid-canvas";
import { ADD_MIME, EditorOwner, useEditor, type AddTarget, type AddWhat, type DeletedEntry, type HiddenEntry, type MiniAction, type PageTools, type Selection, type TreeNode } from "./editor-context";
import { FoldSettings, InspectorCheck, InspectorPortal, VisibilityPanel, VisibleToChecks } from "./inspector-tabs";
import { alignFree, alignProblem, applyStyleChange, distributeFree, lockedText, matchSize, sharedStyle, sharedValue, type AlignEdge, type GroupResult } from "../../../shared/multi-select";
import { ConditionalTag, ShowWhenEditor } from "./show-when-editor";
import { BlockFoldConfigContext, BlockFoldContext } from "../../components/shared/card-fold";
import { LayoutPanel } from "./layout-panel";
import { blockSpacing } from "./inspector-controls";
import { blockFillDefault, useRecordColumns } from "./record-columns";
import { StretchNote } from "./stretch-note";
import { hiddenFromText, roleMark, useViewerRole } from "./viewer-role";
import { OrganizerCanvas, OrganizerGridTab, organizerGridLabel } from "./organizer-grid-panel";
import { cardSourceKey } from "../../../shared/card-source";
import { tableName } from "./table-layout";
const CardPartsList = lazy(() => import("./card-parts").then((module) => ({ default: module.CardPartsList })));
const CardContent = lazy(() => import("./card-builder").then((module) => ({ default: module.CardContent })));
const FieldCardContent = lazy(() => import("./field-card-content"));
import { FieldCardRegistry, type FieldCardInfo } from "./field-card-registry";

// The record-page field cards a block holds: Event details holds
// event-facts (blockParts); a client page's client-facts block is its own card.
function blockFieldCards(pageKey: string, blockId: string): string[] {
  const cards = recordPages[pageKey]?.fieldCards ?? [];
  const held = blockParts[`${pageKey}/${blockId}`]?.fieldCards ?? (cards.includes(blockId) ? [blockId] : []);
  return held.filter((card) => cards.includes(card));
}
// Selects a card's table so its inspector shows the table's Columns.
function selectTable(blockId: string, tableKey: string) {
  const block = document.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`);
  const table = block?.querySelector<HTMLElement>(`[data-layout-table="${CSS.escape(tableKey)}"]`);
  if (!table) return;
  table.scrollIntoView({ block: "nearest" });
  table.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
}

// The page grid editor (Workspace Builder). The page's
// grid is drawn exactly as view mode draws it (GridCanvas), with each row's
// guides; clicking an element selects it: an outline, the breadcrumb in the
// top bar, its mini toolbar (Edit, Move, Lock, Hide, Delete) and its
// inspector tabs (Content, Layout, Style, Visibility; they replace
// the card builder drawer, the Style popover, the block bar's Style and No
// phone buttons, and the Note settings). Every edit applies at once and Undo
// takes it back. The rail's Add, Structure and Deleted panels
// work through this editor's PageTools: adding (by drag or by
// picking a cell), the page tree, Hidden and Deleted, and Reset page. The
// bar at the bottom keeps the "pick a cell" prompt and the status line. Edit
// chrome wording isn't wrapped in <T>.

// A new card starts with no heading (its Content tab has + Add heading). A new card goes
// on the page at once, showing its source's name field, selected with its
// Content tab open.
export const NEW_CARD_TITLE = "";
// A Card or Table tile shows its source's rows in a table; Fields
// shows one record's fields as boxes (this record on a record page).
const newCard = (recordSource: SourceKey | null, display: "table" | "boxes" = "table"): CardConfig => {
  const field = fieldRegistry[recordSource ?? "events"].titleField;
  return {
    title: NEW_CARD_TITLE,
    source: recordSource ? { type: "record" } : { type: "list", list: "events" },
    filters: [],
    limit: display === "boxes" ? 1 : 10,
    display: display === "boxes" ? { type: "boxes", ...defaultBoxGrid([field]) } : { type: "table", columns: [{ key: field }] },
  };
};

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
// A hidden element's name in Hidden items, from its id ("new-event": "New event").
const idName = (id: string) => {
  const words = (id.split(".").pop() ?? id).replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// Content other than a Divider never sits loose on the page; added
// there, it comes in a new Card.
const wrapsContent = (what: AddWhat) => what.kind === "text" && what.variant !== "divider";
// The Card, Note or Fields organizer a drop at this point lands on, and the
// row of its grid the dragged content goes before (the insertion line).
function organizerDropAt(at: { x: number; y: number }, gridKey: string) {
  const frame = document
    .elementsFromPoint(at.x, at.y)
    .map((element) => (element as HTMLElement).closest?.<HTMLElement>(".layout-block-frame[data-item-id]"))
    .find((element) => element?.dataset.gridKey === gridKey);
  if (!frame) return null;
  const rows = [...frame.querySelectorAll<HTMLElement>(".layout-boxes .grid-row, .layout-card-grid-frame .grid-row")].filter(
    (row) => row.closest(".layout-block-frame") === frame,
  );
  const before = rows.filter((row) => row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2 < at.y).length;
  const box = frame.getBoundingClientRect();
  const edge = rows.length === 0 ? null : before === 0 ? rows[0].getBoundingClientRect().top : rows[before - 1].getBoundingClientRect().bottom;
  return { id: frame.dataset.itemId!, at: before, top: edge === null ? box.height / 2 : edge - box.top, frame };
}

// What an Add or Restore will put into the cell the Admin picks.
type Placing = { kind: "add"; what: AddWhat } | { kind: "restore"; id: string; deleted: boolean };

export default function PageGridEditor({
  layout,
  doc,
  builtins,
  content,
}: {
  layout: PageLayout;
  doc: LayoutDoc;
  builtins: BuiltinBlock[];
  content: Map<string, ReactNode>;
}) {
  const nested = useContext(GridNesting);
  const frame = useGridFrame();
  // The page's own defaults over the app's, drawn live as they change.
  const pageDefaults = usePageDefaults(doc.defaults);
  const editor = useEditor();
  const deletion = useDeletion();
  const [placing, setPlacing] = useState<Placing | null>(null);
  // Where dragged content would go in the organizer under the pointer.
  const [insertLine, setInsertLine] = useState<{ id: string; top: number } | null>(null);
  const [message, setMessage] = useState({ text: "", refused: false });
  // The field cards drawn on this grid, with their default fields.
  const [fieldCards, setFieldCards] = useState<Record<string, FieldCardInfo>>({});
  const registerFieldCard = useCallback((cardKey: string, info: FieldCardInfo | null) =>
    setFieldCards((current) => {
      if (!info) {
        if (!(cardKey in current)) return current;
        const next = { ...current };
        delete next[cardKey];
        return next;
      }
      const same = current[cardKey];
      return same && same.source === info.source && same.fields.join(",") === info.fields.join(",") ? current : { ...current, [cardKey]: info };
    }), []);
  const fieldCardsOf = (block: LayoutBlock) => (block.kind === "builtin" ? blockFieldCards(layout.pageKey, block.id).filter((key) => fieldCards[key]) : []);
  const gridKey = `page:${layout.pageKey}`;
  const hidden = doc.blocks.filter((block) => !layoutItemGone(block) && block.kind === "builtin" && block.hidden);
  // Hidden tables, filter bars and row items (buttons) on this page.
  const hiddenElements = [
    ...Object.entries(doc.tables).flatMap(([key, table]) =>
      table.hidden && !layoutItemGone(table)
        ? [{ key: `table/${key}`, name: tableName(tableOfKey(layout.pageKey, key) ?? key), show: () => commit({ ...doc, tables: { ...doc.tables, [key]: { ...table, hidden: undefined } } }) }]
        : []),
    ...Object.entries(doc.rows ?? {}).flatMap(([rowKey, row]) => [
      ...(row.hidden ? [{ key: `row/${rowKey}`, name: "Filter bar", show: () => commit({ ...doc, rows: { ...doc.rows, [rowKey]: { ...row, hidden: undefined } } }) }] : []),
      ...Object.entries(row.items ?? {}).flatMap(([id, item]) =>
        item.hidden && !layoutItemGone(item)
          ? [{
              key: `item/${rowKey}/${id}`,
              name: idName(id),
              show: () => commit({ ...doc, rows: { ...doc.rows, [rowKey]: { ...row, items: { ...row.items, [id]: { ...item, hidden: undefined } } } } }),
            }]
          : []),
    ]),
  ];
  // Card and Note organizers read no rows, so only Fields and Tables count toward MAX_CARDS.
  const cards = doc.blocks.filter((block) => !layoutItemGone(block) && block.kind === "card" && !block.card.organizer).length;
  const full = doc.blocks.filter((block) => !layoutItemGone(block)).length >= MAX_BLOCKS;
  const recordSource = recordPages[layout.pageKey]?.source ?? layout.record?.source ?? null;
  // Conditions read the record of a record page (the server checks the same).
  const conditionSource = recordPages[layout.pageKey]?.source ?? null;
  const hiddenHere = useContext(HiddenHere);
  const viewerRole = useViewerRole();
  const names = (id: string) => {
    const block = doc.blocks.find((b) => b.id === id);
    return block ? blockName(block, builtins) : id;
  };
  const say = (text: string, refused = false) => {
    setMessage({ text, refused });
    editor?.announce(text, refused);
  };
  // What an edit did shows for about 3 s; a refusal stays until the next message.
  useEffect(() => {
    if (!message.text || message.refused) return;
    const timer = window.setTimeout(() => setMessage((current) => (current === message ? { text: "", refused: false } : current)), MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [message]);
  const commit = (next: LayoutDoc) => layout.update(() => next);
  const patch = (id: string, values: Partial<LayoutBlock>) =>
    commit({ ...doc, blocks: doc.blocks.map((block) => (block.id === id ? ({ ...block, ...values } as LayoutBlock) : block)) });
  const remove = (block: LayoutBlock) => {
    patch(block.id, { deleted: deletion(blockName(block, builtins)) });
    editor?.select(null);
  };
  const run = (result: GridResult<LayoutDoc>) => {
    if (!result.ok) {
      say(result.reason, true);
      return false;
    }
    commit(result.doc);
    say(result.outcome.message);
    return true;
  };

  // ---- Placement: the Add panel, Show and Restore ------------------
  const refusal = (what: AddWhat) =>
    full ? `A page holds at most ${MAX_BLOCKS} blocks.` : (what.kind === "fields" || what.kind === "table") && cards >= MAX_CARDS ? `A page holds at most ${MAX_CARDS} Fields and Table organizers.` : undefined;
  const startPlacing = (next: Placing) => {
    if (next.kind === "add") {
      const why = refusal(next.what);
      if (why) return say(why, true);
      // Content added with no organizer selected gets a new Card in a new bottom row.
      if (wrapsContent(next.what)) return add(next.what, "bottom");
    }
    // No empty cell: straight into a new row at the bottom .
    if (!emptySlots(doc).length) {
      place(next, "bottom");
      return;
    }
    setPlacing(next);
    say("Pick an empty cell, or a new row at the bottom. Esc cancels.");
  };
  // The new block for a tile. An organizer starts
  // with no look of its own, so it follows the page defaults; its
  // spacing is Fit, none of its own, so it lines up with the page's built-in
  // cards (unless the page sets the space inside organizers), titled with the next free name of its kind;
  // content other than a Divider comes in a new Card.
  // The page's own cards' names count as taken too, so names stay apart in the editor.
  const folds = useBlockFolds();
  const builtinNames = doc.blocks.flatMap((block) => (block.kind === "builtin" && !layoutItemGone(block) ? [blockName(block, builtins)] : []));
  const titles = [...organizerTitles(doc.blocks), ...builtinNames];
  const newBlock = (what: AddWhat): LayoutBlock => {
    const ids = doc.blocks.map((block) => block.id);
    if (what.kind === "text" && what.variant === "divider")
      return { kind: "text", id: newBoxId("divider", ids), variant: "divider", text: defaultContentText("divider"), x: 0, y: 0, w: 1, h: 1 };
    const place = { x: 0, y: 0, w: 1, h: 1 };
    if (what.kind === "fields" || what.kind === "table") {
      const card = newCard(recordSource, what.kind === "fields" ? "boxes" : "table");
      return { kind: "card", id: newBoxId("card", ids), card: { ...card, title: nextTitle(organizerTitleBase[what.kind], titles) }, ...place };
    }
    const organizer = what.kind === "note" ? "note" : "card";
    const content = what.kind === "text" ? textBox([], what.variant) : what.kind === "note" ? textBox([], "note") : null;
    const boxes = content ? addBox(emptyBoxGrid(), content) : emptyBoxGrid();
    return {
      kind: "card",
      id: newBoxId(organizer, ids),
      card: {
        title: nextTitle(organizerTitleBase[organizer], titles),
        organizer,
        source: { ...CONTENT_ORGANIZER_SOURCE },
        filters: [],
        limit: 1,
        display: { type: "boxes", ...boxes },
      },
      ...place,
    };
  };
  const add = (what: AddWhat, target: AddTarget, point?: { x: number; y: number }) => {
    setPlacing(null);
    const why = refusal(what);
    if (why) return say(why, true);
    const block = newBlock(what);
    const label = (id: string) => (id === block.id ? addName(what) : names(id));
    let result: GridResult<LayoutDoc>;
    if (target === "bottom") result = addBlock(doc, block, "bottom", label);
    // Dropped on the space between rows (or under the last): a new row there holds it.
    else if ("between" in target) result = addBlockInNewRow(doc, block, target.between, label);
    else {
      const cell = slotAt(doc.grid, target);
      const others = cell ? occupants(doc, cell) : [];
      // A cell of free elements: placed freely where it was dropped.
      if (others.length && others.every((other) => other.free)) {
        const box = cell && document.querySelector<HTMLElement>(`[data-grid-key="${CSS.escape(gridKey)}"][data-free-area="${CSS.escape(slotKey(cell))}"]`)?.getBoundingClientRect();
        const w = FREE_TOTAL / 2;
        const h = FREE_TOTAL / 2;
        const cx = box && point && box.width ? ((point.x - box.left) / box.width) * FREE_TOTAL : FREE_TOTAL / 2;
        const cy = box && point && box.height ? ((point.y - box.top) / box.height) * FREE_TOTAL : FREE_TOTAL / 2;
        result = addFreeBlock(doc, block, target, { x: cx - w / 2, y: cy - h / 2, w, h }, label);
      } else if (cell && others.length) {
        // Onto a filled cell it takes the cell and the occupant moves down into a new row below.
        const added = addBlock(doc, block, "bottom", label);
        const dropped = added.ok ? dropBlock(added.doc, block.id, target, label) : added;
        const tidy = dropped.ok ? removeRow(dropped.doc, {}, dropped.doc.grid.rows.length - 1, label) : dropped;
        result = dropped.ok && tidy.ok ? { ...tidy, outcome: { ...dropped.outcome, message: dropped.outcome.message.replace(/^Move /, "") } } : dropped;
      } else result = addBlock(doc, block, target, label);
    }
    if (run(result) && result.ok) {
      // The new element is selected with its Content tab open.
      const added = result.doc.blocks.find((b) => b.id === block.id);
      if (added) {
        editor?.select(selectionFor(added, slotOf(added), slotCrumbs(result.doc, slotOf(added)), result.doc));
        editor?.showInspector("content");
        // Scrolled into view (a new row at the bottom of a long page is off screen).
        revealBlock(gridKey, added.id);
        // A title another organizer already had is numbered; the editor asks for a name.
        if (added.kind === "card") {
          const base = organizerTitleBase[cardOrganizerKind(added.card)];
          if (added.card.title !== base && titles.some((title) => title.toLowerCase() === base.toLowerCase())) {
            say(`${result.outcome.message} Another organizer is named ${base}, so this one is ${added.card.title}: give it a name in its Title field.`);
            window.setTimeout(() => document.querySelector<HTMLInputElement>(".layout-card-heading input")?.select(), 0);
          }
        }
      }
    }
  };
  const place = (what: Placing, target: Target) => {
    setPlacing(null);
    if (what.kind === "add") {
      add(what.what, target);
      return;
    }
    run(restoreBlock(doc, what.id, target, names));
  };
  const restore = (id: string, deleted: boolean) => {
    const result = restoreBlock(doc, id, undefined, names);
    if (result.ok) run(result);
    else if (result.needsPlace) {
      say(result.reason);
      if (!emptySlots(doc).length) place({ kind: "restore", id, deleted }, "bottom");
      else setPlacing({ kind: "restore", id, deleted });
    } else say(result.reason, true);
  };

  // ---- Selection, mini toolbar and inspector ----------------------------------
  // A block's row: Esc from a block selects it.
  const rowSelection = (slot: Slot, on: LayoutDoc): Selection | null => {
    const line = getLine(on.grid, { y: slot.y });
    if (!line) return null;
    return {
      key: `row:${gridKey}:${slot.y}`,
      kind: "row",
      label: `Row ${slot.y + 1}`,
      crumbs: [lineCrumb({ y: slot.y }, line)],
      gridKey,
      slot: { y: slot.y, x: 0, w: line.cols.length },
      parent: null,
    };
  };
  const selectionFor = (block: LayoutBlock, slot: Slot, crumbs: string[], on: LayoutDoc = doc): Selection => ({
    key: `block:${layout.pageKey}:${block.id}`,
    kind: "block",
    label: elementName(blockElementKind(block), blockName(block, builtins)),
    crumbs: [...crumbs, elementName(blockElementKind(block), blockName(block, builtins))],
    gridKey,
    slot,
    parent: rowSelection(slot, on),
  });
  const editAction = (block: LayoutBlock, name: string): MiniAction => {
    const base = { id: "edit", label: "Edit", name: `Edit ${name}`, icon: <Pencil size={14} aria-hidden="true" /> };
    if (block.kind === "text" && block.variant === "divider") return { ...base, disabled: "A divider has no words." };
    if (block.kind === "text")
      return { ...base, label: "Edit words", onClick: () => document.querySelector<HTMLTextAreaElement>(`[data-block-id="${block.id}"] textarea`)?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })) };
    if (block.id === "at-a-glance" || block.kind === "card" || builtinCard(layout.pageKey, block.id, block.data) || blockPartKind(layout.pageKey, block.id) || fieldCardsOf(block).length)
      return { ...base, onClick: () => editor?.showInspector("content") };
    const reason = blockFixedReason(layout.pageKey, block.id);
    return { ...base, disabled: reason ? fixedReasonText(reason) : "This card's content is set by the page." };
  };
  const actionsFor = (block: LayoutBlock, name: string, frame: ItemFrame): MiniAction[] => [...gridActions({
    name, frame, locked: Boolean(block.locked), free: Boolean(block.free), edit: editAction(block, name),
    hideDisabled: block.kind !== "builtin" ? "Only the page's own cards can be hidden; delete this one instead." : undefined,
    hide: () => { patch(block.id, { hidden: true }); editor?.select(null); },
    onLock: () => {
      patch(block.id, { locked: block.locked ? undefined : true });
      say(block.locked ? `${name} is unlocked.` : `${name} is locked: it can't be moved, resized or deleted until you unlock it.`);
    },
    onRestack: (direction) => run(restack(doc, block.id, direction, names)),
  }),
  // S, M and L on a text's toolbar.
  ...(blockTextKind(block) ? textSizeActions(blockTextKind(block)!, name, block.style, (style) => patch(block.id, { style })) : [])];

  // ---- Several selected ---------------------------------------------
  // Blocks of this grid picked with Shift-click or Ctrl/Cmd+A, in the order
  // picked (the first is the anchor for Same width / Same height). Each action
  // is one change, so one Undo takes it back; locked blocks are skipped by
  // align and delete, and the message counts them.
  // The organizer a block is, for its presets and its look here.
  const organizerKindOf = (block: LayoutBlock) => blockOrganizerKind(layout.pageKey, block);
  const organizerClass = (block: LayoutBlock) => {
    const kind = organizerKindOf(block);
    return kind ? `layout-organizer-${kind}` : "";
  };
  const groupBlocks = (editor?.group ?? [])
    .filter((each) => each.gridKey === gridKey)
    .map((each) => doc.blocks.find((block) => each.key === `block:${layout.pageKey}:${block.id}`))
    .filter((block): block is LayoutBlock => Boolean(block));
  const grouped = groupBlocks.length >= 2;
  const groupName = `${groupBlocks.length} selected`;
  const groupIds = groupBlocks.map((block) => block.id);
  const groupUnlocked = groupBlocks.filter((block) => !block.locked);
  const groupSkipped = groupBlocks.length - groupUnlocked.length;
  const skippedNote = groupSkipped ? ` ${capitalize(lockedText(groupSkipped))}.` : "";
  const plural = (count: number) => `${count} item${count === 1 ? "" : "s"}`;
  const patchMany = (ids: string[], change: (block: LayoutBlock) => LayoutBlock) => {
    const set = new Set(ids);
    commit({ ...doc, blocks: doc.blocks.map((block) => (set.has(block.id) ? change(block) : block)) });
  };
  const groupAllLocked = groupBlocks.every((block) => block.locked);
  const groupLock = () => {
    patchMany(groupIds, (block) => ({ ...block, locked: groupAllLocked ? undefined : true }) as LayoutBlock);
    say(groupAllLocked ? `Unlocked ${plural(groupBlocks.length)}.` : `Locked ${plural(groupBlocks.length)}: they can't be moved, resized or deleted until you unlock them.`);
  };
  // Hide: only the page's own cards can be hidden, so only when all are.
  const groupHideReason = groupBlocks.some((block) => block.kind !== "builtin")
    ? "Only the page's own cards can be hidden; a custom card or text in the selection can't."
    : !groupUnlocked.length ? "Every selected card is locked. Unlock them first." : undefined;
  const groupHide = () => {
    patchMany(groupUnlocked.map((block) => block.id), (block) => ({ ...block, hidden: true }) as LayoutBlock);
    editor?.select(null);
    say(`Hid ${plural(groupUnlocked.length)}.${skippedNote}`);
  };
  const groupDelete = () => {
    patchMany(groupUnlocked.map((block) => block.id), (block) => ({ ...block, deleted: deletion(blockName(block, builtins)) }) as LayoutBlock);
    editor?.select(null);
    say(`Deleted ${plural(groupUnlocked.length)}. Restore them from the Deleted panel.${skippedNote}`);
  };
  const runGroup = (result: GroupResult<LayoutBlock>, done: string) => {
    if (!result.ok) {
      say(result.reason, true);
      return;
    }
    if (result.changed) commit({ ...doc, blocks: result.blocks });
    const skipped = result.skipped ? ` ${capitalize(lockedText(result.skipped))}.` : "";
    say(result.changed ? `${done}${skipped}` : `Already lined up.${skipped}`);
  };
  const alignReason = alignProblem(groupBlocks);
  const groupAlign = (edge: AlignEdge) => runGroup(alignFree(doc.blocks, groupIds, edge), `Aligned ${edge}.`);
  const groupActions: MiniAction[] = [
    {
      id: "align",
      label: "Align",
      name: `Align ${groupName}`,
      icon: <AlignHorizontalJustifyStart size={14} aria-hidden="true" />,
      // Snapped elements fill their cells: Align isn't offered, and says why.
      disabled: alignReason ?? undefined,
      onClick: () => editor?.showInspector("layout"),
    },
    {
      id: "lock",
      label: groupAllLocked ? "Unlock" : "Lock",
      name: `${groupAllLocked ? "Unlock" : "Lock"} ${groupName}`,
      icon: groupAllLocked ? <Unlock size={14} aria-hidden="true" /> : <Lock size={14} aria-hidden="true" />,
      pressed: groupAllLocked,
      onClick: groupLock,
    },
    // Items of different kinds only offer what they all support.
    ...(groupBlocks.every((block) => block.kind === "builtin")
      ? [{
          id: "hide",
          label: "Hide",
          name: `Hide ${groupName}`,
          icon: <EyeOff size={14} aria-hidden="true" />,
          disabled: groupHideReason,
          onClick: groupHide,
        }]
      : []),
  ];
  const groupDeleteButton = (words?: string) =>
    groupUnlocked.length ? (
      <DeleteLayoutButton name={plural(groupUnlocked.length)} onDelete={groupDelete} label={words} />
    ) : (
      <button type="button" className={words ? "layout-delete layout-delete--words" : "layout-delete"} aria-label={`Delete ${groupName}`} title="Every selected item is locked. Unlock them first." disabled>
        {words ?? "Delete"}
      </button>
    );
  const groupInspector = () => {
    const shared = sharedStyle(groupBlocks.map((block) => block.style));
    // Roles: not on text, which shows to everyone who sees the page.
    const roleBlocks = groupBlocks.filter((block): block is Exclude<LayoutBlock, { kind: "text" }> => block.kind !== "text");
    const roles = sharedValue(roleBlocks.map((block) => block.visibleTo));
    const edges: { edge: AlignEdge; label: string }[] = [
      { edge: "left", label: "Left" }, { edge: "centre", label: "Centre" }, { edge: "right", label: "Right" },
      { edge: "top", label: "Top" }, { edge: "middle", label: "Middle" }, { edge: "bottom", label: "Bottom" },
    ];
    return (
      <InspectorPortal
        name={groupName}
        tabs={{
          layout: (
            <>
              <fieldset className="layout-style-choice" title={alignReason ?? undefined}>
                <legend>Align</legend>
                {edges.map(({ edge, label }) => (
                  <button key={edge} type="button" aria-label={`Align ${label.toLowerCase()}`} disabled={Boolean(alignReason)} onClick={() => groupAlign(edge)}>
                    {label}
                  </button>
                ))}
              </fieldset>
              <fieldset className="layout-style-choice" title={alignReason ?? undefined}>
                <legend>Distribute and size</legend>
                <button type="button" disabled={Boolean(alignReason)} onClick={() => runGroup(distributeFree(doc.blocks, groupIds, "horizontal"), "Spaced evenly across.")}>
                  Distribute horizontally
                </button>
                <button type="button" disabled={Boolean(alignReason)} onClick={() => runGroup(distributeFree(doc.blocks, groupIds, "vertical"), "Spaced evenly down.")}>
                  Distribute vertically
                </button>
                <button type="button" disabled={Boolean(alignReason)} onClick={() => runGroup(matchSize(doc.blocks, groupIds, "width"), `Same width as ${blockName(groupBlocks[0], builtins)}.`)}>
                  Same width
                </button>
                <button type="button" disabled={Boolean(alignReason)} onClick={() => runGroup(matchSize(doc.blocks, groupIds, "height"), `Same height as ${blockName(groupBlocks[0], builtins)}.`)}>
                  Same height
                </button>
              </fieldset>
              <p className="muted layout-inspector-hint">
                {alignReason ?? `Lines up free elements in their cell; Same width and Same height follow ${blockName(groupBlocks[0], builtins)}, the first selected.`}
              </p>
              <InspectorCheck label="Locked" checked={groupAllLocked} onChange={() => groupLock()} hint={groupAllLocked ? undefined : groupSkipped ? "Mixed: some are locked." : undefined} />
            </>
          ),
          style: (
            <StylePanel
              kind="card"
              style={shared.style}
              mixed={shared.mixed as ReadonlySet<string>}
              organizer={groupBlocks.every((block) => block.kind !== "text")}
              // One kind's previews when every selected organizer is that kind.
              organizerKind={new Set(groupBlocks.map(organizerKindOf)).size === 1 ? organizerKindOf(groupBlocks[0]) : null}
              onChange={(next, reset) => {
                // A preset keeps each element's own spacing and accent.
                patchMany(groupIds, (block) => ({
                  ...block,
                  style: reset?.preset
                    ? presetStyle(reset.preset, { ...block.style, ...(next?.accent && { accent: next.accent }) })
                    : applyStyleChange(block.style, shared.style, next, Boolean(reset)),
                }) as LayoutBlock);
              }}
            />
          ),
          visibility: (
            <VisibilityPanel
              name={groupName}
              note={roleBlocks.length < groupBlocks.length ? "Text shows to everyone who sees this page, so roles can't be set for this selection." : undefined}
              onHide={groupBlocks.every((block) => block.kind === "builtin") ? groupHide : undefined}
              hideDisabled={groupHideReason}
              onDelete={groupUnlocked.length ? groupDelete : undefined}
              extra={
                roleBlocks.length === groupBlocks.length ? (
                  <>
                    {roles.mixed && <p className="muted layout-inspector-hint layout-mixed">Mixed: the selected cards show to different roles. A change here sets the same roles for all.</p>}
                    <VisibleToChecks
                      visibleTo={roles.value}
                      onChange={(visibleTo) => patchMany(groupIds, (block) => ({ ...block, visibleTo }) as LayoutBlock)}
                    />
                  </>
                ) : null
              }
            />
          ),
        }}
      />
    );
  };

  // Settings pages' cards don't fill their cell unless set to.
  // Nor does a card in a column of a record page's own grid (a grid
  // inside a card keeps the usual fill).
  const recordColumns = useRecordColumns() && !nested;
  const fillDefaultOf = (line: LineRef, grid = doc.grid) => blockFillDefault(layout.pageKey, recordColumns, grid, line);
  // Built-ins the saved layout never placed joined it on this read
  // (withCodeBlocks); each shows a "New" chip until the layout is saved.
  const savedBuiltins = layout.saved?.blocks.length
    ? new Set(layout.saved.blocks.filter((block) => block.kind === "builtin").map((block) => block.id))
    : null;
  const joinedHere = (block: LayoutBlock) => block.kind === "builtin" && savedBuiltins !== null && !savedBuiltins.has(block.id);
  // A block's organizer (its boxes and their source), and saving them.
  const organizerFor = (block: LayoutBlock) => {
    const card = block.kind === "card" ? block.card : block.kind === "builtin" ? builtinCard(layout.pageKey, block.id, block.data) : null;
    if (!card || card.display.type !== "boxes") return null;
    return { card, container: boxGridOf(card.display), source: cardSourceKey(card, recordSource) };
  };
  const saveBoxes = (block: LayoutBlock, next: BoxGrid) => {
    const display = { type: "boxes" as const, ...next };
    if (block.kind === "card") patch(block.id, { card: { ...block.card, display } });
    else if (block.kind === "builtin") {
      const card = builtinCard(layout.pageKey, block.id, block.data);
      if (card) patch(block.id, { data: { filters: card.filters, sort: card.sort, limit: card.limit, display } });
    }
  };
  // The organizer drawn as its inner grid: selected, or one of its boxes is.
  const organizerShown = (block: LayoutBlock, selectedNow: boolean, name: string) => {
    const organizer = organizerFor(block);
    if (!organizer?.source) return null;
    const inner = `card:${layout.pageKey}:${organizerGridLabel(name)}`;
    return selectedNow || editor?.selection?.gridKey === inner ? organizer : null;
  };
  // The selected block's frame, for the spacing overlay.
  const spacingTarget = (id: string) => () =>
    document.querySelector<HTMLElement>(`[data-grid-key="${CSS.escape(gridKey)}"] .layout-block-frame[data-block-id="${CSS.escape(id)}"]`) ??
    document.querySelector<HTMLElement>(`.layout-block-frame[data-block-id="${CSS.escape(id)}"]`);

  const selected = editor?.selection?.gridKey === gridKey && editor.selection.kind === "block"
    ? doc.blocks.find((block) => editor.selection!.key === `block:${layout.pageKey}:${block.id}`)
    : undefined;

  // A block's tabs: Content (the card's settings, a text's words and
  // a Note's doc settings, a built-in card's parts, or why
  // a fixed block has nothing to change), Layout,
  // Style and Visibility.
  const inspectorFor = (block: LayoutBlock) => {
    const name = blockName(block, builtins);
    const locked = Boolean(block.locked);
    const lockedReason = locked ? `${name} is locked. Unlock it first.` : undefined;
    const builtinConfig = block.kind === "builtin" ? builtinCard(layout.pageKey, block.id, block.data) : null;
    const fixed = block.kind === "builtin" && !builtinConfig ? blockFixedReason(layout.pageKey, block.id) : null;
    const partKind = block.kind === "builtin" && !builtinConfig ? blockPartKind(layout.pageKey, block.id) : null;
    const record = layout.record ? { source: layout.record.source, id: layout.record.id } : null;
    // A Card, Note or Fields organizer, or a built-in card showing boxes, edits its own grid in its Grid tab.
    const organizer = organizerFor(block);
    const content =
      block.kind === "builtin" && block.id === "at-a-glance" ? <GlanceContent layout={layout} /> : block.kind === "card" ? (
        <Suspense fallback={null}>
          <CardContent
            key={block.id}
            card={block.card}
            recordSource={recordSource}
            record={record}
            onChange={(card) => patch(block.id, { card })}
            titleOptions={{
              shown: !block.style?.titleHidden,
              onShown: (shown) => patch(block.id, { style: cleanStyle({ ...block.style, titleHidden: shown ? undefined : true }) }),
              taken: (title) => titleTaken(doc.blocks, block.id, title) || builtinNames.some((other) => other.trim().toLowerCase() === title.trim().toLowerCase()),
            }}
          />
        </Suspense>
      ) : builtinConfig ? (
        <Suspense fallback={null}>
          <CardContent
            key={block.id}
            card={builtinConfig}
            recordSource={recordSource}
            record={record}
            lockSource
            onReset={block.kind === "builtin" && block.data ? () => patch(block.id, { data: undefined }) : undefined}
            onChange={(card) => patch(block.id, { data: { filters: card.filters, sort: card.sort, limit: card.limit, display: card.display } })}
          />
        </Suspense>
      ) : block.kind === "text" ? (
        // Words, a Button's link, a List's markers, the text's size.
        <ContentSettings name={name} values={{ ...block, kind: block.variant }} onChange={(change) => patch(block.id, change)} />
      ) : fieldCardsOf(block).length ? (
        // A record page's field card lists and adds its fields here, as a Fields organizer does.
        <Suspense fallback={null}>
          {fieldCardsOf(block).map((cardKey) => <FieldCardContent key={cardKey} cardKey={cardKey} info={fieldCards[cardKey]} />)}
        </Suspense>
      ) : partKind ? (
        // What the card does stays in code; its parts are listed.
        <Suspense fallback={null}><CardPartsList key={block.id} blockId={block.id} name={name} kind={partKind} /></Suspense>
      ) : (
        <>
          <p className="muted layout-fixed-reason">{fixed ? fixedReasonText(fixed) : "This card's content is set by the page."}</p>
          {/* A card holding a table: its columns are the table's, one press away. */}
          {block.kind === "builtin" && (blockParts[`${layout.pageKey}/${block.id}`]?.tables ?? []).map((tableKey) => (
            <Button key={tableKey} variant="outline" className="layout-edit-columns" onClick={() => selectTable(block.id, tableKey)}>
              Edit columns
            </Button>
          ))}
        </>
      );
    // A built-in card's Content tab starts with its Title and Show
    // header, as an organizer's does; what the card does stays below.
    const builtinTitle = block.kind === "builtin" ? (
      <BuiltinTitle gridKey={gridKey} blockId={block.id} shown={!block.style?.titleHidden}
        onShown={(shown) => patch(block.id, { style: cleanStyle({ ...block.style, titleHidden: shown ? undefined : true }) })} />
    ) : null;
    return (
      <InspectorPortal kind={blockElementKind(block)} context="page"
        name={name}
        tabs={{
          content: builtinTitle ? <div className="layout-card-content">{builtinTitle}{content}</div> : content,
          layout: (
            <>
              <LayoutPanel
                doc={doc}
                slot={slotOf(block)}
                run={run}
                spacing={block.kind === "text" && block.variant !== "note" ? undefined : {
                  style: block.style,
                  onChange: (style) => patch(block.id, { style }),
                  defaults: blockSpacing,
                  target: spacingTarget(block.id),
                }}
                fill={block.fill ?? fillDefaultOf(block)}
                onFill={(fill) => patch(block.id, { fill: fill === fillDefaultOf(block) ? undefined : fill })}
                locked={locked}
                onLock={(on) => patch(block.id, { locked: on ? true : undefined })}
                free={Boolean(block.free)}
                onFree={(free) => run(setPlacement(doc, block.id, free, names))}
                onRestack={(direction) => run(restack(doc, block.id, direction, names))}
                phone={!block.hidePhone}
                onPhone={(shown) => patch(block.id, { hidePhone: shown ? undefined : true })}
              />
              {/* can people collapse the card, and how it starts (not text; a Note can). */}
              {(block.kind !== "text" || block.variant === "note") && <FoldSettings fold={block.fold} onChange={(fold) => patch(block.id, { fold })} />}
            </>
          ),
          // The organizer's inner grid has its own Grid tab.
          grid: organizer ? (
            <OrganizerGridTab
              key={block.id}
              gridKey={`card:${layout.pageKey}:${organizerGridLabel(name)}`}
              container={organizer.container}
              source={organizer.source}
              onChange={(next) => saveBoxes(block, next)}
            />
          ) : undefined,
          style: (
            <StylePanel
              kind={block.kind === "text" && block.variant === "button" ? "button" : "card"}
              organizer={block.kind !== "text"}
              organizerKind={organizerKindOf(block)}
              table={organizerKindOf(block) === "table"}
              header={block.kind === "card" ? {
                shown: !block.style?.titleHidden,
                onShown: (shown) => patch(block.id, { style: cleanStyle({ ...block.style, titleHidden: shown ? undefined : true }) }),
              } : undefined}
              style={block.style}
              onChange={(style) => patch(block.id, { style })}
              spacing={block.kind === "text" && block.variant !== "note"}
            />
          ),
          visibility: (
            <VisibilityPanel
              name={name}
              visibleTo={block.kind === "text" ? undefined : block.visibleTo}
              onVisibleTo={block.kind === "text" ? undefined : (visibleTo) => patch(block.id, { visibleTo })}
              onHide={
                block.kind === "builtin"
                  ? () => {
                      patch(block.id, { hidden: true });
                      editor?.select(null);
                    }
                  : undefined
              }
              hideDisabled={lockedReason}
              onDelete={() => remove(block)}
              deleteDisabled={lockedReason}
              extra={
                // Only on a record's page.
                conditionSource && (
                  <ShowWhenEditor source={conditionSource} conditions={block.showWhen} onChange={(showWhen) => patch(block.id, { showWhen })} />
                )
              }
            />
          ),
        }}
      />
    );
  };

  // An empty cell's "+": the four organizers and a Divider.
  const cellAdds: AddWhat[] = [{ kind: "card" }, { kind: "note" }, { kind: "fields" }, { kind: "table" }, { kind: "text", variant: "divider" }];
  const renderAdd = (slot: Slot, close: () => void) => (
    <>
      {cellAdds.map((what) => (
        <button key={addName(what)} type="button" role="menuitem" disabled={Boolean(refusal(what))} onClick={() => { close(); add(what, slot); }}>
          {addName(what)}
        </button>
      ))}
    </>
  );

  // ---- The page's tools for the rail's panels -----------
  const kindOf = (block: LayoutBlock) =>
    elementName(blockElementKind(block));
  const blockSelection = (block: LayoutBlock) => selectionFor(block, slotOf(block), slotCrumbs(doc, slotOf(block)));
  const tree: TreeNode[] = doc.grid.rows.map((row, y) => {
    const slots = allSlots(doc.grid).filter((slot) => slot.y === y);
    const cellNode = (slot: Slot): TreeNode => {
      const items = occupants(doc, slot);
      return {
        key: `cell:${slotKey(slot)}`,
        kind: elementName("cell"),
        label: `${slot.w > 1 ? "Cells" : "Cell"}: ${placeName(slot)}`,
        slot,
        children: items.map((block) => ({
          key: `block:${block.id}`,
          kind: kindOf(block),
          label: blockName(block, builtins),
          blockId: block.id,
          selected: editor?.selection?.key === `block:${layout.pageKey}:${block.id}`,
          locked: Boolean(block.locked),
          canHide: block.kind === "builtin",
          children: [],
        })),
      };
    };
    const stacks = row.stacks.map((stack): TreeNode & { x: number } => ({
      x: stack.x,
      key: `stack:${y}.${stack.x}`,
      kind: elementName("stack"),
      label: `Stack: row ${y + 1}, ${stack.w > 1 ? `columns ${stack.x + 1}–${stack.x + stack.w}` : `column ${stack.x + 1}`}`,
      children: slots.filter((slot) => slot.at === stack.x).map(cellNode),
    }));
    const cells = slots.filter((slot) => slot.at === undefined).map((slot) => ({ ...cellNode(slot), x: slot.x }));
    return {
      key: `row:${y}`,
      kind: elementName("row"),
      label: `Row ${y + 1} (${row.height} px)`,
      children: [...cells, ...stacks].sort((a, b) => a.x - b.x),
    };
  });
  const readingOrder = allSlots(doc.grid).flatMap((slot) => occupants(doc, slot));
  const hiddenEntries: HiddenEntry[] = [
    ...hidden.map((block) => ({ key: `block/${block.id}`, name: blockName(block, builtins), kind: "Card", show: () => restore(block.id, false) })),
    ...hiddenElements.map((element) => ({ key: element.key, name: element.name, kind: element.key.startsWith("table/") ? "Table" : element.key.startsWith("row/") ? "Filter bar" : "Button", show: element.show })),
  ];
  const deletedEntries: DeletedEntry[] = [
    ...layoutItems(doc)
      .filter((item) => item.state.deleted && !item.state.removed)
      .map((item) => ({
        key: item.key,
        name: item.state.deleted!.name,
        kind: item.kind === "Header" ? "Heading" : item.kind,
        by: item.state.deleted!.by,
        at: item.state.deleted!.at,
        restore: () => (item.key.startsWith("block/") ? restore(item.key.slice("block/".length), true) : commit(changeDeletedItem(doc, item.key, "restore"))),
        forever: () => commit(changeDeletedItem(doc, item.key, "permanent")),
      })),
    // A built-in card's heading hidden with "Hide title bar"
    // is its Show header off, as an organizer's: it
    // comes back from the card's Content tab, not this panel.
  ];
  const pageTools: PageTools = {
        pageKey: layout.pageKey,
        // A page grid nested in a card (an event's Timeline tab) by its own name.
        label: nested ? idName(layout.pageKey) : "This page",
        main: !nested,
        refusal,
        add,
        startAdd: (what) => startPlacing({ kind: "add", what }),
        placing: Boolean(placing),
        tree,
        selectBlock: (id) => {
          const block = doc.blocks.find((b) => b.id === id);
          if (!block) return;
          editor?.select(blockSelection(block));
          // Its Content tab, without taking the dock from the Structure panel.
          editor?.setInspectorTab("content");
          document.querySelector<HTMLElement>(`[data-grid-key="${CSS.escape(gridKey)}"][data-block-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
        },
        toggleBlock: (id) => {
          const block = doc.blocks.find((b) => b.id === id);
          if (block) editor?.toggleSelect(blockSelection(block));
        },
        moveTo: (id, to) => {
          const target = "slot" in to ? to.slot : (() => { const other = doc.blocks.find((b) => b.id === to.blockId); return other ? slotOf(other) : null; })();
          if (!target) return;
          const block = doc.blocks.find((b) => b.id === id);
          if (block && sameSlot(slotOf(block), target)) return say(`${blockName(block, builtins)} is already there.`);
          run(moveBlock(doc, id, target, names));
        },
        moveBy: (id, step) => {
          const index = readingOrder.findIndex((block) => block.id === id);
          const other = readingOrder[index + step];
          if (index < 0 || !other) return say(step < 0 ? `${names(id)} is already first.` : `${names(id)} is already last.`, true);
          run(moveBlock(doc, id, slotOf(other), names));
        },
        setHidden: (id) => {
          const block = doc.blocks.find((b) => b.id === id);
          if (!block) return;
          if (block.locked) return say(`${blockName(block, builtins)} is locked. Unlock it first.`, true);
          if (block.kind !== "builtin") return say("Only the page's own cards can be hidden; delete this one instead.", true);
          patch(id, { hidden: true });
          say(`${blockName(block, builtins)} is hidden. Show it from the Deleted panel.`);
        },
        setLocked: (id, on) => {
          patch(id, { locked: on ? true : undefined });
          say(on ? `${names(id)} is locked: it can't be moved, resized or deleted until you unlock it.` : `${names(id)} is unlocked.`);
        },
        hidden: hiddenEntries,
        deleted: deletedEntries,
        canReset: Boolean(layout.saved || layout.dirty),
        reset: () => {
          layout.reset();
          say("The page is back to its original layout. Save changes keeps it.");
        },
      };

  // An Add panel tile dropped on the canvas: into an empty cell, a
  // cell of free elements, or between two rows (a new row there).
  const dropAdd = (event: DragEvent<HTMLDivElement>, drop: boolean) => {
    if (!event.dataTransfer.types.includes(ADD_MIME)) return;
    event.preventDefault();
    const root = frame.ref.current;
    if (!root) return;
    const at = { x: event.clientX, y: event.clientY };
    // Onto a Card, Note or Fields organizer: into its grid at the insertion line.
    const target = organizerDropAt(at, gridKey);
    const into = target ? doc.blocks.find((block) => block.id === target.id) : undefined;
    if (target && into?.kind === "card" && into.card.display.type === "boxes") {
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      if (!drop) {
        setInsertLine((line) => (line?.id === target.id && line.top === target.top ? line : { id: target.id, top: target.top }));
        return;
      }
      setInsertLine(null);
      let what: AddWhat;
      try {
        what = JSON.parse(event.dataTransfer.getData(ADD_MIME)) as AddWhat;
      } catch {
        return;
      }
      if (what.kind !== "text") return say("An organizer can't go inside another organizer.", true);
      const name = blockName(into, builtins);
      const container = boxGridOf(into.card.display);
      const box = textBox(container.boxes, what.variant);
      const live = container.boxes.filter((each) => !layoutItemGone(each));
      saveBoxes(into, live.length ? insertBoxRow(container, box, target.at) : addBox(container, box));
      say(`${variantNames[what.variant]} goes into ${name}.`);
      return;
    }
    setInsertLine(null);
    const cell = document.elementsFromPoint(at.x, at.y).map((element) => (element as HTMLElement).closest?.<HTMLElement>("[data-slot-key]")).find((element) => element?.dataset.gridKey === gridKey);
    const slot = cell ? allSlots(doc.grid).find((candidate) => slotKey(candidate) === cell.dataset.slotKey) : undefined;
    event.stopPropagation();
    const rows = [...root.querySelectorAll<HTMLElement>(":scope > .grid-row")];
    const between = slot ? undefined : rows.filter((row) => row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2 < at.y).length;
    event.dataTransfer.dropEffect = "copy";
    if (!drop) return;
    let what: AddWhat;
    try {
      what = JSON.parse(event.dataTransfer.getData(ADD_MIME)) as AddWhat;
    } catch {
      return;
    }
    // Content comes in a new Card, placed by the drop rules like an organizer.
    if (slot) add(what, slot, at);
    else add(what, { between: between ?? doc.grid.rows.length });
  };

  const toolbar = (
    <div className="layout-toolbar" role="toolbar" aria-label="Page layout">
      {placing && (
        <span className="layout-picker" role="group" aria-label="Where it goes">
          <span>Pick an empty cell, or</span>
          <Button variant="outline" onClick={() => place(placing, "bottom")}>
            New row at bottom
          </Button>
          <Button variant="ghost" onClick={() => setPlacing(null)}>
            Cancel
          </Button>
        </span>
      )}
      <p className={`layout-grid-message${message.refused ? " is-refused" : ""}`} role="status" aria-live="polite">
        {message.text}
      </p>
    </div>
  );
  // The page's own toolbar is fixed under the page: it is drawn beside the
  // page rather than in it, so the live-edit zoom neither scales it
  // nor pins it to the zoomed page. A nested grid's toolbar stays in its cell.
  const toolbarHost = nested || typeof document === "undefined" ? null : document.querySelector<HTMLElement>(".app-shell");
  return (
    <div className={`page-grid-editing${nested ? " page-grid-editing--nested" : ""}`} data-page-layout={layout.pageKey}>
      {toolbarHost ? createPortal(toolbar, toolbarHost) : toolbar}
      <PageDefaultsStyle pageKey={layout.pageKey} defaults={pageDefaults} />
      <FieldCardRegistry.Provider value={registerFieldCard}>
      <GridCanvas<LayoutBlock>
        fillDefault={(_, slot, grid) => fillDefaultOf(slot, grid)}
        folded={folds.folded}
        gridKey={gridKey}
        page={pageTools}
        rootProps={{ "data-page-defaults": layout.pageKey, onDragOver: (event) => dropAdd(event, false), onDrop: (event) => dropAdd(event, true), onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setInsertLine(null); } }}
        label="Page grid"
        main={!nested}
        doc={doc}
        commit={(next: GridDoc<LayoutBlock>) => commit(next as LayoutDoc)}
        names={names}
        colGap={pageGap(pageDefaults)}
        rowGap={pageGap(pageDefaults)}
        className="page-grid page-grid-frame"
        rootRef={frame.ref}
        crumbs={[]}
        placing={Boolean(placing)}
        onPick={(slot) => placing && place(placing, slot)}
        renderAdd={renderAdd}
        selectionFor={selectionFor}
        onMessage={(text, refused) => setMessage({ text, refused })}
        multiSelect
        renderItem={(block, item) => {
          const name = blockName(block, builtins);
          // A block the person editing wouldn't see, or no role sees, shows
          // dimmed; one only other roles don't see keeps its color and says who.
          const mark = block.kind === "text" ? null : roleMark(block.visibleTo, activeRoleKeys(), blockVisible(layout.pageKey, block, viewerRole));
          const hiddenFrom = (mark?.hiddenFrom ?? []).map(roleLabel);
          return (
            <div
              key={block.id}
              {...item.frameProps}
              className={`layout-block-frame ${styleClass(blockLook(block, pageDefaults), blockTextKind(block))} ${organizerClass(block)}${item.carried ? " is-carried" : ""}${mark?.kind === "dimmed" ? " is-hidden-from" : ""}`}
              data-hide-phone={block.hidePhone ? "true" : undefined}
              data-locked={block.locked ? "true" : undefined}
              data-fill={(block.fill ?? fillDefaultOf(item.slot)) ? undefined : "false"}
              style={{ ...item.style, ...styleVars(blockLook(block, pageDefaults), blockTextKind(block)) }}
              data-block-id={block.id}
            >
              {insertLine?.id === block.id && <div className="layout-insert-line" style={{ top: insertLine.top }} aria-hidden="true" />}
              {/* the empty space a row stretched this card by. */}
              {!block.free && <StretchNote filling={block.fill ?? fillDefaultOf(item.slot)} />}
              <span className="layout-block-tag" aria-hidden="true">
                {name}
                {block.locked && <span className="layout-locked-tag">Locked</span>}
                {joinedHere(block) && <span className="layout-new-tag" title="Added to this page since the layout was saved">New</span>}
              </span>
              <ConditionalTag source={conditionSource} conditions={block.showWhen} />
              {hiddenHere.has(block.id) && (
                <span className="nav-hidden-badge layout-block-badge layout-hidden-here" title="Hidden on this event (Cards menu)">
                  Hidden on this event
                </span>
              )}
              {item.freeChrome}
              {mark?.kind === "dimmed" && (
                <span className="nav-hidden-badge layout-block-badge" title={hiddenFrom.length ? `Hidden from: ${hiddenFrom.join(", ")}` : "Your role can't see this card"}>
                  Hidden
                </span>
              )}
              {/* In a line of its own above the card, so it covers nothing. */}
              {mark?.kind === "labeled" && (
                <button
                  type="button"
                  className="layout-roles-label"
                  data-edit-chrome=""
                  title={`Hidden from: ${hiddenFrom.join(", ")}`}
                  aria-label={`${hiddenFromText(hiddenFrom)}${hiddenFrom.length > 2 ? `: ${hiddenFrom.join(", ")}` : ""}. Change who sees ${name}`}
                  onClick={() => {
                    editor?.select(selectionFor(block, item.slot, slotCrumbs(doc, item.slot)));
                    editor?.showInspector("visibility");
                  }}
                >
                  {hiddenFromText(hiddenFrom)}
                </button>
              )}
              {item.groupLead && grouped && <MiniToolbar name={groupName} actions={groupActions} extra={groupDeleteButton()} />}
              {item.selected && (
                <MiniToolbar kind={blockElementKind(block)} context="page"
                  name={name}
                  actions={actionsFor(block, name, item)}
                  extra={
                    <>
                      {block.locked ? (
                        <button type="button" className="layout-delete" aria-label={`Delete ${name}`} title={`${name} is locked. Unlock it first.`} disabled>
                          Delete
                        </button>
                      ) : (
                        <DeleteLayoutButton name={name} onDelete={() => remove(block)} />
                      )}
                    </>
                  }
                />
              )}
              <div className="layout-block-body">
                <EditorOwner.Provider value={{ crumbs: [...slotCrumbs(doc, item.slot), name], selection: selectionFor(block, item.slot, slotCrumbs(doc, item.slot)) }}>
                <GridNesting.Provider value={true}>
                  {block.kind === "text" && block.variant === "divider" ? (
                    <hr className="layout-text-divider" />
                  ) : block.kind === "text" ? (
                    <CanvasTextInput
                      className={`layout-text-input layout-text-input--${block.variant}`}
                      label={`${variantNames[block.variant]} text`}
                      value={block.text}
                      placeholder={contentPlaceholder(block.variant)}
                      single={block.variant === "button"}
                      typeToEdit={block.variant !== "note"}
                      onChange={(text) => patch(block.id, { text })}
                    />
                  ) : block.kind === "builtin" && !content.has(block.id) && !block.data ? (
                    <p className="muted layout-absent-note">Not shown on this view.</p>
                  ) : organizerShown(block, item.selected, name) ? (
                    // The selected organizer's inner grid, with the page grid's guides.
                    <OrganizerCanvas
                      name={name}
                      // Show header off hides the title here too.
                      title={block.style?.titleHidden ? "" : organizerShown(block, item.selected, name)!.card.title}
                      container={organizerShown(block, item.selected, name)!.container}
                      source={organizerShown(block, item.selected, name)!.source!}
                      onChange={(next) => saveBoxes(block, next)}
                      card={organizerShown(block, item.selected, name)!.card}
                      cardId={block.id}
                      pageKey={layout.pageKey}
                      record={layout.record ? { source: layout.record.source, id: layout.record.id } : null}
                    />
                  ) : (
                    <BlockFoldConfigContext.Provider value={block.fold ?? null}>
                      {/* a folded Note is as short here as on the page.
                          Every other organizer folds here too, keeping
                          its space, so it reports to no one. */}
                      <BlockFoldContext.Provider value={isNoteOrganizer(block) ? folds.reporter(block.id) : ignoreFold}>
                        <BlockContent pageKey={layout.pageKey} block={block} content={content} record={layout.record} builtinName={name} />
                      </BlockFoldContext.Provider>
                    </BlockFoldConfigContext.Provider>
                  )}
                </GridNesting.Provider>
                </EditorOwner.Provider>
              </div>
            </div>
          );
        }}
      />
      </FieldCardRegistry.Provider>
      {/* The selected card's inspector tabs, drawn in the shell's inspector frame. */}
      {grouped ? groupInspector() : selected && inspectorFor(selected)}
      {/* Room to scroll the last row out from under the fixed toolbar; below the frame, so it never moves it. */}
      {!nested && <div className="layout-toolbar-spacer" aria-hidden="true" />}
    </div>
  );
}

// How long the page toolbar shows what an edit did.
export const MESSAGE_MS = 3000;

// Once drawn, a block just added is scrolled into view when it is
// off screen (nearest edge, clear of the top bar by the scroll padding).
export function revealBlock(gridKey: string, id: string) {
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() => {
      const frame = document.querySelector<HTMLElement>(`[data-grid-key="${CSS.escape(gridKey)}"][data-block-id="${CSS.escape(id)}"]`);
      if (!frame) return;
      const box = frame.getBoundingClientRect();
      const top = document.querySelector(".editor-top-bar")?.getBoundingClientRect().bottom ?? 0;
      if (box.top < top || box.bottom > window.innerHeight) frame.scrollIntoView({ block: "nearest" });
    }),
  );
}

// A Note organizer folds to its header in the editor as on the page.
// A fold reporter that keeps nothing, so a card in the editor still
// knows it is a block's outermost card.
const ignoreFold = () => {};
const isNoteOrganizer = (block: LayoutBlock) => block.kind === "card" && block.card.organizer === "note";
