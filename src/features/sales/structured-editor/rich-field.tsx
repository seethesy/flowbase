import { useEffect } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import { Bold, Italic, List, Table as TableIcon, Underline } from "lucide-react";
import { fieldKeys, fieldLabels, tokenOf, type FieldKey, type RichDoc } from "../../../../shared/document-template";
import { T } from "../../../app/copy";
import { Button } from "../../../components/ui/button";
import { Dropdown } from "../../../components/ui/Dropdown";
import { documentExtensions } from "../proposal-editor/extensions";

// Rich text in a template's locked block (with Insert field, which
// puts a {token} at the cursor) and in a proposal's custom section: headings,
// paragraphs, bold, italic, underline, lists and tables (the schema).

export function RichField({ value, onChange, label, tokens = false, disabled = false }: {
  value: RichDoc;
  onChange: (doc: RichDoc) => void;
  label: string;
  tokens?: boolean;
  disabled?: boolean;
}) {
  const editor = useEditor({
    extensions: documentExtensions,
    content: value as JSONContent,
    editable: !disabled,
    immediatelyRender: true,
    editorProps: { attributes: { class: "rich-field-content", role: "textbox", "aria-multiline": "true", "aria-label": label } },
    onUpdate: ({ editor: changed }) => onChange(changed.getJSON() as RichDoc),
  });
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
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
    <div className="rich-field">
      <div className="rich-field-tools" role="toolbar" aria-label={`${label} formatting`}>
        <Button type="button" size="icon" variant={state?.bold ? "outline" : "ghost"} aria-label="Bold" aria-pressed={state?.bold} disabled={disabled} onClick={() => chain()?.toggleBold().run()}><Bold size={14} aria-hidden /></Button>
        <Button type="button" size="icon" variant={state?.italic ? "outline" : "ghost"} aria-label="Italic" aria-pressed={state?.italic} disabled={disabled} onClick={() => chain()?.toggleItalic().run()}><Italic size={14} aria-hidden /></Button>
        <Button type="button" size="icon" variant={state?.underline ? "outline" : "ghost"} aria-label="Underline" aria-pressed={state?.underline} disabled={disabled} onClick={() => chain()?.toggleUnderline().run()}><Underline size={14} aria-hidden /></Button>
        <Button type="button" size="icon" variant={state?.list ? "outline" : "ghost"} aria-label="Bulleted list" aria-pressed={state?.list} disabled={disabled} onClick={() => chain()?.toggleBulletList().run()}><List size={14} aria-hidden /></Button>
        <Button type="button" size="icon" variant="ghost" aria-label="Insert table" disabled={disabled} onClick={() => chain()?.insertTable({ rows: 2, cols: 2, withHeaderRow: false }).run()}><TableIcon size={14} aria-hidden /></Button>
        {tokens && (
          <Dropdown aria-label="Insert field" value="" disabled={disabled}
            onChange={(event) => {
              const key = event.target.value as FieldKey;
              if (key) chain()?.insertContent(tokenOf(key)).run();
            }}>
            <option value="">Insert field…</option>
            {fieldKeys.map((key) => <option key={key} value={key}>{fieldLabels[key]}</option>)}
          </Dropdown>
        )}
      </div>
      <EditorContent editor={editor} />
      {tokens && <small className="muted"><T id="templates.rich.tokens-hint">A field from Insert field prints the event's value in the proposal.</T></small>}
    </div>
  );
}
