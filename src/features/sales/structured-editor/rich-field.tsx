import { useEffect, useRef } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import { Bold, Italic, List, Table as TableIcon, Underline } from "lucide-react";
import { fieldKeys, fieldLabels, tokenOf, type FieldKey, type RichDoc, type TemplateStyle } from "../../../../shared/document-template";
import { T } from "../../../app/copy";
import { Button } from "../../../components/ui/button";
import { Dropdown } from "../../../components/ui/Dropdown";
import { cleanPastedHtml } from "../../documents/layout-mode/paste";
import { cleanRich, highlightsOf, textColorsOf } from "../../../../shared/rich-text";
import { documentExtensions, showPictures } from "../proposal-editor/extensions";

// Rich text in a template's locked block (with Insert field, which
// puts a {token} at the cursor) and in a proposal's custom section: headings,
// paragraphs, bold, italic, underline, lists and tables (the schema). What Layout
// mode adds to it (other styles, pictures, page breaks) shows and stays.

const plain = (doc: RichDoc) => JSON.stringify(cleanRich(doc));

export function RichField({ value, onChange, label, style, pictures, tokens = false, disabled = false }: {
  value: RichDoc;
  onChange: (doc: RichDoc) => void;
  label: string;
  // The template's, whose colors pasted text can have.
  style: TemplateStyle;
  // Where the pictures in the text are.
  pictures?: Record<string, string>;
  tokens?: boolean;
  disabled?: boolean;
}) {
  const held = useRef(value);
  const styleNow = useRef(style);
  styleNow.current = style;
  const editor = useEditor({
    extensions: documentExtensions,
    content: value as JSONContent,
    editable: !disabled,
    immediatelyRender: true,
    editorProps: {
      attributes: { class: "rich-field-content", role: "textbox", "aria-multiline": "true", "aria-label": label },
      transformPastedHTML: (html) => cleanPastedHtml(html, { text: textColorsOf(styleNow.current), highlight: highlightsOf(styleNow.current) }),
    },
    onUpdate: ({ editor: changed }) => {
      held.current = changed.getJSON() as RichDoc;
      onChange(held.current);
    },
  });
  // The text was changed elsewhere (Layout mode, Undo).
  useEffect(() => {
    if (held.current === value) return;
    const other = plain(value) !== plain(held.current);
    held.current = value;
    if (other) editor?.commands.setContent(value as JSONContent, { emitUpdate: false });
  }, [editor, value]);
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  // An editor made for a page that takes long to draw is thrown away and made again,
  // and has no element until then: the pictures are looked for in the field.
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => { if (field.current && pictures) showPictures(field.current, pictures); });
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current?.isActive("bold") ?? false,
      italic: current?.isActive("italic") ?? false,
      underline: current?.isActive("underline") ?? false,
      list: current?.isActive("bulletList") ?? false,
    }),
  });
  const chain = () => editor?.chain().focus();
  return (
    <div className="rich-field" ref={field}>
      <div className="rich-field-tools" role="toolbar" aria-label={`${label} Formatting`}>
        <Button type="button" size="icon" variant={state?.bold ? "outline" : "ghost"} aria-label="Bold" aria-pressed={state?.bold} disabled={disabled} onClick={() => chain()?.toggleBold().run()}><Bold size={14} aria-hidden /></Button>
        <Button type="button" size="icon" variant={state?.italic ? "outline" : "ghost"} aria-label="Italic" aria-pressed={state?.italic} disabled={disabled} onClick={() => chain()?.toggleItalic().run()}><Italic size={14} aria-hidden /></Button>
        <Button type="button" size="icon" variant={state?.underline ? "outline" : "ghost"} aria-label="Underline" aria-pressed={state?.underline} disabled={disabled} onClick={() => chain()?.toggleUnderline().run()}><Underline size={14} aria-hidden /></Button>
        <Button type="button" size="icon" variant={state?.list ? "outline" : "ghost"} aria-label="Bulleted List" aria-pressed={state?.list} disabled={disabled} onClick={() => chain()?.toggleBulletList().run()}><List size={14} aria-hidden /></Button>
        <Button type="button" size="icon" variant="ghost" aria-label="Insert Table" disabled={disabled} onClick={() => chain()?.insertTable({ rows: 2, cols: 2, withHeaderRow: false }).run()}><TableIcon size={14} aria-hidden /></Button>
        {tokens && (
          <Dropdown aria-label="Insert Field" value="" disabled={disabled}
            onChange={(event) => {
              const key = event.target.value as FieldKey;
              if (key) chain()?.insertContent(tokenOf(key)).run();
            }}>
            <option value="">Insert Field…</option>
            {fieldKeys.map((key) => <option key={key} value={key}>{fieldLabels[key]}</option>)}
          </Dropdown>
        )}
      </div>
      <EditorContent editor={editor} />
      {tokens && <small className="muted"><T id="templates.rich.tokens-hint">A field from Insert Field prints the event's value in the proposal.</T></small>}
    </div>
  );
}
