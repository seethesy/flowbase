import type { Editor } from "@tiptap/core";
import type { DocParagraph, DocRun } from "../../../../shared/doc-model";
import { pointsOf } from "../../../../shared/rich-text";
import type { TextAlign, TextLook } from "../../../../shared/section-layout";
import type { LineState } from "./page-lines";

// How the typed text at the cursor looks. `runs`: the same text as the pages have it,
// for what its place in the document gives it.
export function textState(editor: Editor, runs: readonly { run: DocRun; paragraph: DocParagraph }[], base: number): LineState {
  const { selection } = editor.state;
  const { $from } = selection;
  const line = $from.parent.isTextblock ? $from.parent : null;
  const at = selection.from;
  const drawn = runs.find(({ run }) => at >= (run.at ?? 0) && at < (run.at ?? 0) + Math.max(1, run.field ?? run.text.length)) ?? runs.findLast(({ run }) => (run.at ?? 0) <= at);
  const style = editor.getAttributes("textStyle") as { fontSize?: string | null; color?: string | null; backgroundColor?: string | null };
  const look: TextLook = (line?.attrs.look as TextLook | null) ?? (line?.type.name === "heading" ? "heading" : "body");
  const align = line?.attrs.textAlign as string | null | undefined;
  return {
    look, size: pointsOf(style.fontSize) ?? drawn?.run.size ?? base,
    bold: editor.isActive("bold"), italic: editor.isActive("italic"), underline: editor.isActive("underline"), strike: editor.isActive("strike"),
    color: style.color?.toLowerCase() ?? null, highlight: style.backgroundColor?.toLowerCase() ?? null,
    align: align === "center" || align === "right" || align === "justify" ? align : (drawn?.paragraph.align as TextAlign | undefined) ?? "left",
    list: editor.isActive("orderedList") ? "number" : editor.isActive("bulletList") ? "bullet" : null,
  };
}
