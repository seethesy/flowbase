import { useEffect, useMemo, useRef, useState } from "react";
import { useEditor, useEditorState } from "@tiptap/react";
import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as TextNode } from "@tiptap/pm/model";
import type { Selection, Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import { CellSelection } from "@tiptap/pm/tables";
import type { Layout, Metrics } from "../../../../shared/doc-layout";
import type { RichDoc } from "../../../../shared/document-template";
import { cursorAt, lineEdge, placeBeside, type Place } from "../../../../shared/page-places";
import { pageExtensions } from "../../sales/proposal-editor/extensions";
import { cleanPastedHtml, type PasteColors } from "./paste";
import { KeptBreaks, selectionOf } from "./text-editing";

// The text someone types on the pages. The pages draw it, with its cursor and its
// selection; what takes the keys is one text editor out of sight at the cursor, which
// holds the text the cursor is in.

export type TypedText = { src: string; label: string; doc: RichDoc };
type Options = {
  texts: readonly TypedText[];
  // The pages as they are drawn now.
  pages: { readonly current: { layout: Layout | null; metrics: Metrics | null } };
  colors: PasteColors;
  // `step`: typing that can join the typing before it as one step of Undo.
  onText: (src: string, doc: RichDoc, step?: string) => void;
  // Escape, back to the lines of the page.
  onLeave: () => void;
  onUndo: (by: "undo" | "redo") => void;
};
export type PageText = {
  editor: Editor;
  // The text the cursor is in.
  active: string | null;
  // Puts the cursor in a text; null when it isn't there.
  show: (src: string, select?: (doc: TextNode) => Selection | null) => boolean;
  select: (anchor: number, head: number) => void;
  // Where a selection made with the mouse or Shift started.
  anchor: () => number;
  leave: () => void;
  focus: () => void;
  // Something the bars do to the text: always a step of its own.
  change: (change: (editor: Editor) => unknown) => void;
};

const typed = ({ steps }: Transaction) => steps.every((step) => step instanceof ReplaceStep && step.slice.size <= 40);

export function usePageText(options: Options): PageText {
  const { texts } = options;
  const now = useRef(options);
  now.current = options;
  const [active, setActive] = useState<string | null>(null);
  const activeNow = useRef<string | null>(null);
  // What the editor holds, as the document has it.
  const held = useRef<RichDoc | null>(null);
  const byBar = useRef(false);
  // The ends of a selection of cells, and how far right Up and Down go.
  const ends = useRef<{ of: Selection; anchor: number; head: number } | null>(null);
  const goal = useRef<{ head: number; x: number } | null>(null);

  const endsOf = (selection: Selection) => (ends.current?.of === selection ? ends.current : { anchor: selection.anchor, head: selection.head });
  const choose = (view: Editor["view"], anchor: number, head: number) => {
    const { doc, tr } = view.state;
    const selection = selectionOf(doc, anchor, head);
    view.dispatch(tr.setSelection(selection));
    ends.current = selection instanceof CellSelection ? { of: view.state.selection, anchor, head } : null;
  };

  const [made] = useState(() => ({
    extensions: [...pageExtensions, KeptBreaks],
    content: { type: "doc", content: [{ type: "paragraph" }] },
    editable: false,
    immediatelyRender: true,
    editorProps: {
      attributes: (): Record<string, string> => ({
        class: "doc-layout-text", "aria-multiline": "true", "aria-label": now.current.texts.find(({ src }) => src === activeNow.current)?.label ?? "Text", ...(!activeNow.current && { tabindex: "-1" }),
      }),
      // The pages scroll to the cursor they draw.
      handleScrollToSelection: () => true,
      transformPastedHTML: (html: string) => cleanPastedHtml(html, now.current.colors),
      handleDOMEvents: {
        beforeinput: (_view: Editor["view"], event: InputEvent) => {
          if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return false;
          event.preventDefault();
          now.current.onUndo(event.inputType === "historyUndo" ? "undo" : "redo");
          return true;
        },
      },
      handleKeyDown: (view: Editor["view"], event: KeyboardEvent) => {
        const { layout, metrics } = now.current.pages.current;
        const src = activeNow.current;
        if (event.key === "Escape") {
          event.preventDefault();
          now.current.onLeave();
          return true;
        }
        if (!layout || !metrics || !src || event.ctrlKey || event.metaKey || event.altKey) return false;
        const { anchor, head } = endsOf(view.state.selection);
        const here: Place = { src, at: head };
        let to: Place | null;
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          const x = goal.current?.head === head ? goal.current.x : cursorAt(layout, metrics, here)?.x;
          to = placeBeside(layout, metrics, here, event.key === "ArrowUp" ? -1 : 1, x);
          if (to && x !== undefined) goal.current = { head: to.at, x };
        } else if (event.key === "Home" || event.key === "End") to = lineEdge(layout, metrics, here, event.key === "Home" ? "start" : "end");
        else return false;
        event.preventDefault();
        if (to) choose(view, event.shiftKey ? anchor : to.at, to.at);
        return true;
      },
    },
    onUpdate: ({ editor: changed, transaction }: { editor: Editor; transaction: Transaction }) => {
      const src = activeNow.current;
      if (!src) return;
      const doc = changed.getJSON() as RichDoc;
      held.current = doc;
      now.current.onText(src, doc, !byBar.current && typed(transaction) ? `typing ${src}` : undefined);
    },
  }));
  const editor = useEditor(made);
  // The bars and the pages follow the cursor.
  useEditorState({ editor, selector: ({ transactionNumber }) => transactionNumber });

  const text = useMemo(() => {
    const hold = (doc: RichDoc) => {
      held.current = doc;
      editor.commands.setContent(doc as JSONContent, { emitUpdate: false });
    };
    const leave = () => {
      activeNow.current = null;
      editor.setEditable(false, false);
      setActive(null);
    };
    return {
      hold, leave,
      show: (src: string, select?: (doc: TextNode) => Selection | null) => {
        const one = now.current.texts.find((other) => other.src === src);
        if (!one) return false;
        const other = activeNow.current !== src;
        activeNow.current = src;
        if (other || held.current !== one.doc) hold(one.doc);
        if (other) editor.setEditable(true, false);
        const selection = select?.(editor.state.doc);
        if (selection) editor.view.dispatch(editor.state.tr.setSelection(selection));
        setActive(src);
        return true;
      },
      select: (anchor: number, head: number) => choose(editor.view, anchor, head),
      anchor: () => endsOf(editor.state.selection).anchor,
      focus: () => editor.view.focus(),
      change: (change: (editor: Editor) => unknown) => {
        byBar.current = true;
        try { change(editor); } finally { byBar.current = false; }
      },
    };
  }, [editor]);

  // The document's text was changed elsewhere: by Undo, a save or the event.
  useEffect(() => {
    if (!active) return;
    const one = texts.find(({ src }) => src === active);
    if (!one) return text.leave();
    if (one.doc === held.current) return;
    const { anchor, head } = editor.state.selection;
    text.hold(one.doc);
    const last = editor.state.doc.content.size;
    text.select(Math.min(anchor, last), Math.min(head, last));
  }, [texts, active, editor, text]);

  return { editor, active, ...text };
}
