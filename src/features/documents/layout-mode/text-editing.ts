import { Extension, type Editor } from "@tiptap/core";
import type { Node as TextNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import { attachedSrc } from "../../../../shared/rich-text";
import { MAX_INDENT, type TextAlign, type TextLook } from "../../../../shared/section-layout";

// What the format bar, the page breaks and the table tools do to a document's text.

export type Mark = "bold" | "italic" | "underline" | "strike";
export type ListKind = "bullet" | "number";

const roleOf = (node: TextNode) => node.type.spec.tableRole as "table" | "row" | "cell" | "header_cell" | undefined;
const isCell = (node: TextNode) => roleOf(node) === "cell" || roleOf(node) === "header_cell";

// The place before the nearest node around one that says yes; null: none.
function around(doc: TextNode, pos: number, is: (node: TextNode) => boolean): number | null {
  const place = doc.resolve(pos);
  for (let depth = place.depth; depth > 0; depth -= 1) if (is(place.node(depth))) return place.before(depth);
  return null;
}

// What two places of a text select: whole cells when they are in two of one table.
export function selectionOf(doc: TextNode, anchor: number, head: number): Selection {
  const [from, to] = [around(doc, anchor, isCell), around(doc, head, isCell)];
  const table = (pos: number) => around(doc, pos, (node) => roleOf(node) === "table");
  if (from !== null && to !== null && from !== to && table(anchor) === table(head)) return CellSelection.create(doc, from, to);
  return TextSelection.between(doc.resolve(anchor), doc.resolve(head));
}
// The word at a place, and its whole line.
export function wordAt(doc: TextNode, pos: number): Selection {
  const place = doc.resolve(pos);
  const text = place.parent.textBetween(0, place.parent.content.size, undefined, " ");
  const isWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}'’-]/u.test(char);
  let [from, to] = [place.parentOffset, place.parentOffset];
  while (isWord(text[from - 1])) from -= 1;
  while (isWord(text[to])) to += 1;
  return TextSelection.create(doc, place.start() + from, place.start() + to);
}
export const lineAt = (doc: TextNode, pos: number): Selection => { const place = doc.resolve(pos); return TextSelection.create(doc, place.start(), place.end()); };
export const objectAtPlace = (doc: TextNode, pos: number): Selection | null => {
  const node = doc.nodeAt(pos);
  return node && NodeSelection.isSelectable(node) ? NodeSelection.create(doc, pos) : null;
};

const run = (editor: Editor, change: (tr: Transaction, state: EditorState) => unknown) => {
  const { state, view } = editor;
  const { tr } = state;
  if (change(tr, state) !== false && (tr.docChanged || tr.selectionSet)) view.dispatch(tr);
};
const linesIn = ({ doc, selection }: EditorState) => {
  const found: { node: TextNode; pos: number }[] = [];
  for (const { $from, $to } of selection.ranges)
    doc.nodesBetween($from.pos, $to.pos, (node, pos) => { if (node.isTextblock) found.push({ node, pos }); });
  return found;
};

// --- Styles --------------------------------------------------------------------------

export const setLook = (editor: Editor, look: TextLook) => run(editor, (tr, state) => {
  const style = state.schema.marks.textStyle;
  for (const { node, pos } of linesIn(state)) {
    // The style brings its own size.
    node.forEach((part, at) => {
      const mark = style.isInSet(part.marks);
      if (!mark?.attrs.fontSize) return;
      const [from, to] = [pos + 1 + at, pos + 1 + at + part.nodeSize];
      tr.removeMark(from, to, mark);
      const rest = { ...mark.attrs, fontSize: null };
      if (Object.values(rest).some(Boolean)) tr.addMark(from, to, style.create(rest));
    });
    tr.setNodeMarkup(pos, state.schema.nodes.paragraph, { ...node.attrs, look: look === "body" ? null : look });
  }
});

export const setAlign = (editor: Editor, align: TextAlign) => editor.commands.setTextAlign(align === "left" ? "start" : align);

export const setIndent = (editor: Editor, by: 1 | -1) => {
  if (editor.isActive("listItem")) return by > 0 ? editor.commands.sinkListItem("listItem") : editor.commands.liftListItem("listItem");
  return run(editor, (tr, state) => {
    for (const { node, pos } of linesIn(state)) {
      const next = Math.max(0, Math.min(MAX_INDENT, (Number(node.attrs.indent) || 0) + by));
      tr.setNodeAttribute(pos, "indent", next || null);
    }
  });
};

// Back to plain Body text: a list stays one.
export const clearFormatting = (editor: Editor) => run(editor, (tr, state) => {
  for (const { $from, $to } of state.selection.ranges) tr.removeMark($from.pos, $to.pos);
  const lines = linesIn(state);
  for (const { node, pos } of lines) {
    if (state.selection.empty) tr.removeMark(pos + 1, pos + 1 + node.content.size);
    tr.setNodeMarkup(pos, state.schema.nodes.paragraph, { pageBefore: node.attrs.pageBefore as string | null });
  }
  tr.setStoredMarks([]);
});

// --- What is put in --------------------------------------------------------------------

export const inTable = (editor: Editor) => around(editor.state.doc, editor.state.selection.from, (node) => roleOf(node) === "table") !== null;

// A block after the line the cursor is in, or in its place when it is empty; after a
// whole list or table. A line to write on always follows it.
function insertBlock(editor: Editor, make: (state: EditorState) => TextNode, select: (tr: Transaction, at: number) => void) {
  run(editor, (tr, state) => {
    const { $to } = state.selection;
    const top = $to.depth ? $to.node(1) : null;
    const empty = Boolean(top?.isTextblock && !top.content.size);
    const at = !$to.depth ? $to.pos : empty ? $to.before(1) : $to.after(1);
    const node = make(state);
    tr.replaceWith(at, empty ? $to.after(1) : at, node);
    const after = at + node.nodeSize;
    if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, state.schema.nodes.paragraph.create());
    select(tr, at);
  });
}
const lineAfter = (tr: Transaction, at: number) => tr.setSelection(Selection.near(tr.doc.resolve(at + (tr.doc.nodeAt(at)?.nodeSize ?? 0) + 1)));
export const insertDivider = (editor: Editor) => insertBlock(editor, ({ schema }) => schema.nodes.horizontalRule.create(), lineAfter);
export function insertImage(editor: Editor, attachmentId: string, width: number) {
  const image = (state: EditorState) => state.schema.nodes.image.create({ src: attachedSrc(attachmentId), width });
  if (inTable(editor)) return run(editor, (tr, state) => tr.replaceSelectionWith(image(state), false));
  insertBlock(editor, (state) => state.schema.nodes.paragraph.create(null, image(state)), (tr, at) => tr.setSelection(NodeSelection.create(tr.doc, at + 1)));
}
export function insertTable(editor: Editor, columns: number, rows: number) {
  insertBlock(editor, ({ schema }) => {
    const { table, tableRow, tableHeader, tableCell } = schema.nodes;
    const row = (cell: typeof tableCell) => tableRow.create(null, Array.from({ length: columns }, () => cell.createAndFill()!));
    return table.create(null, Array.from({ length: rows }, (_, at) => row(at ? tableCell : tableHeader)));
  }, (tr, at) => tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1))));
}

// --- Pictures and dividers in the text ------------------------------------------------

export type TextObject = { kind: "image"; width: number } | { kind: "divider" };
export function chosenObject(editor: Editor): TextObject | null {
  const { selection } = editor.state;
  if (!(selection instanceof NodeSelection)) return null;
  if (selection.node.type.name === "image") return { kind: "image", width: Number(selection.node.attrs.width) || 0 };
  return selection.node.type.name === "horizontalRule" ? { kind: "divider" } : null;
}
export const sizeImage = (editor: Editor, width: number) => run(editor, (tr, { selection }) => {
  if (!(selection instanceof NodeSelection)) return false;
  tr.setNodeMarkup(selection.from, null, { ...selection.node.attrs, width, height: null });
  return tr.setSelection(NodeSelection.create(tr.doc, selection.from));
});

// --- Tables -----------------------------------------------------------------------------

export type TableState = { rows: number; columns: number; header: boolean };
const tableOf = ({ doc, selection }: EditorState) => {
  const pos = around(doc, selection.from, (node) => roleOf(node) === "table");
  return pos === null ? null : { pos, node: doc.nodeAt(pos)! };
};
const hasHeader = (table: TextNode) => { let all = true; table.firstChild?.forEach((cell) => { all = all && roleOf(cell) === "header_cell"; }); return all; };
export function tableState(editor: Editor): TableState | null {
  const table = tableOf(editor.state);
  if (!table) return null;
  const { width, height } = TableMap.get(table.node);
  return { rows: height, columns: width, header: hasHeader(table.node) };
}
// Without its last row or column there is no table.
export function removeRow(editor: Editor) {
  const table = tableState(editor);
  if (table && selectedLines(editor, "rows") >= table.rows) return editor.commands.deleteTable();
  return editor.commands.deleteRow();
}
export function removeColumn(editor: Editor) {
  const table = tableState(editor);
  if (table && selectedLines(editor, "columns") >= table.columns) return editor.commands.deleteTable();
  return editor.commands.deleteColumn();
}
function selectedLines({ state }: Editor, of: "rows" | "columns") {
  const { selection } = state;
  if (!(selection instanceof CellSelection)) return 1;
  const map = TableMap.get(selection.$anchorCell.node(-1));
  const start = selection.$anchorCell.start(-1);
  const { left, right, top, bottom } = map.rectBetween(selection.$anchorCell.pos - start, selection.$headCell.pos - start);
  return of === "rows" ? bottom - top : right - left;
}
// The table's first row as its header, or as a row like the others.
export const toggleHeader = (editor: Editor) => run(editor, (tr, state) => {
  const table = tableOf(state);
  if (!table?.node.firstChild) return false;
  const type = hasHeader(table.node) ? state.schema.nodes.tableCell : state.schema.nodes.tableHeader;
  table.node.firstChild.forEach((cell, at) => tr.setNodeMarkup(table.pos + 2 + at, type, cell.attrs));
  return true;
});
// How wide each column of a table is, in shares of one another.
export const setColumns = (editor: Editor, pos: number, widths: readonly number[]) => run(editor, (tr, { doc }) => {
  const table = doc.nodeAt(pos);
  if (!table || roleOf(table) !== "table") return false;
  const map = TableMap.get(table);
  const done = new Set<number>();
  map.map.forEach((cell, index) => {
    if (done.has(cell)) return;
    done.add(cell);
    const column = index % map.width;
    const span = Number(table.nodeAt(cell)?.attrs.colspan) || 1;
    tr.setNodeAttribute(pos + 1 + cell, "colwidth", widths.slice(column, column + span).map((one) => Math.max(1, Math.round(one))));
  });
  return true;
});

// --- Page breaks --------------------------------------------------------------------------

const breaksAt = (node: TextNode) => (node.attrs.pageBefore as string | null | undefined) ?? null;
// The page ends before the line the cursor is in; in a table, before its row.
export const breakBefore = (editor: Editor, name: string) => run(editor, (tr, { doc, selection }) => {
  const row = around(doc, selection.from, (node) => roleOf(node) === "row");
  const at = row ?? around(doc, selection.from, (node) => node.isTextblock);
  if (at === null || breaksAt(doc.nodeAt(at)!)) return false;
  return tr.setNodeAttribute(at, "pageBefore", name);
});
// `mark`: what the page calls a break: "#" and the name of one before a line, or "@"
// and the place of one that is a block of its own.
export const removeBreak = (editor: Editor, mark: string) => run(editor, (tr, { doc }) => {
  const value = mark.slice(1);
  if (mark.startsWith("@")) return doc.nodeAt(Number(value))?.type.name === "pageBreak" && tr.delete(Number(value), Number(value) + 1);
  doc.descendants((node, pos) => { if (breaksAt(node) === value) tr.setNodeAttribute(pos, "pageBefore", null); });
  return true;
});

const breaksOf = (doc: TextNode) => {
  const found = new Map<string, number>();
  doc.descendants((node, pos) => { const name = breaksAt(node); if (name) found.set(name, pos); });
  return found;
};
// A break whose line went away is before the line that follows it now.
export const KeptBreaks = Extension.create({
  name: "keptBreaks",
  addProseMirrorPlugins: () => [new Plugin({
    appendTransaction: (transactions, before, after) => {
      // Another text was put in, by undo or by choosing it.
      if (!transactions.some((one) => one.docChanged) || transactions.some((one) => one.getMeta("preventUpdate"))) return null;
      const had = breaksOf(before.doc);
      if (!had.size) return null;
      const has = breaksOf(after.doc);
      const { tr } = after;
      for (const [name, pos] of had) {
        // Taken away on purpose: its line is still there.
        const place = transactions.reduce((at, one) => one.mapping.mapResult(at.pos, 1), { pos, deleted: false } as { pos: number; deleted: boolean });
        if (has.has(name) || !(place.deleted || transactions.some((one) => one.mapping.mapResult(pos + 1).deletedAcross))) continue;
        const row = roleOf(before.doc.nodeAt(pos)!) === "row";
        let next: number | null = null;
        after.doc.nodesBetween(Math.min(place.pos, after.doc.content.size), after.doc.content.size, (node, at) => {
          if (next === null && at >= place.pos && (row ? roleOf(node) === "row" || node.isTextblock : node.isTextblock)) next = at;
          return next === null;
        });
        if (next !== null && !breaksAt(after.doc.nodeAt(next)!)) tr.setNodeAttribute(next, "pageBefore", name);
      }
      return tr.docChanged ? tr : null;
    },
  })],
});
