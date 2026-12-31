import { useState, type FormEvent, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  Heading1,
  Heading2,
  Heading3,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link as LinkIcon,
  List,
  ListChecks,
  ListOrdered,
  Underline,
} from "lucide-react";
import { Button } from "../ui/button";
import { emptyRichText, isAllowedLink, richTextExtensions, type RichTextDoc } from "./extensions";
import { normalizePastedHtml } from "./render";
import { T, useCopy } from "../../app/copy";

// The toolbar's buttons, in the order they show.
export type RichTextControl =
  | "heading1" | "heading2" | "heading3" | "bold" | "italic" | "underline"
  | "bulletList" | "orderedList" | "taskList" | "indent" | "outdent" | "link";

type Props = {
  label: string;
  value: RichTextDoc | null | undefined;
  onChange: (value: RichTextDoc) => void;
  // More toolbar controls after Link (e.g. an email template's Insert
  // field menu); `insert` types text at the cursor.
  tools?: (insert: (text: string) => void) => ReactNode;
  // The toolbar's buttons, all of them unless given. Text made with another one
  // still shows and stays as it is.
  controls?: readonly RichTextControl[];
};

function activeListItem(editor: Editor) {
  return editor.isActive("taskItem") ? "taskItem" : "listItem";
}

function ToolbarButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant={active ? "outline" : "ghost"}
      size="icon"
      aria-label={label}
      title={label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={disabled}
      // A press keeps the focus (and the selection) in the text, so the
      // format applies at once and the next keys typed land in the editor
      // instead of racing the editor's delayed re-focus.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

// Rich text editor. Emits TipTap JSON; render it with RichTextView.
export function RichTextEditor({ label, value, onChange, tools, controls }: Props) {
  const httpsPlaceholder = useCopy("rich-text-editor.rich-text-editor.https.placeholder", "https://");
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const editor = useEditor({
    extensions: richTextExtensions,
    content: value ?? emptyRichText,
    immediatelyRender: true,
    editorProps: {
      transformPastedHTML: normalizePastedHtml,
      attributes: {
        class: "rich-text rich-text-editor",
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
      },
    },
    onUpdate: ({ editor }) => onChange(editor.getJSON()),
  });
  const state = useEditorState({
    editor,
    selector: ({ editor }) => {
      const item = activeListItem(editor);
      return {
        h1: editor.isActive("heading", { level: 1 }),
        h2: editor.isActive("heading", { level: 2 }),
        h3: editor.isActive("heading", { level: 3 }),
        bold: editor.isActive("bold"),
        italic: editor.isActive("italic"),
        underline: editor.isActive("underline"),
        bulletList: editor.isActive("bulletList"),
        orderedList: editor.isActive("orderedList"),
        taskList: editor.isActive("taskList"),
        link: editor.isActive("link"),
        canIndent: editor.can().sinkListItem(item),
        canOutdent: editor.can().liftListItem(item),
      };
    },
  });

  const shows = (control: RichTextControl) => !controls || controls.includes(control);
  const chain = () => editor.chain().focus();
  const applyLink = (event: FormEvent) => {
    event.preventDefault();
    const href = (linkDraft ?? "").trim();
    if (!href) chain().extendMarkRange("link").unsetLink().run();
    else if (isAllowedLink(href)) chain().extendMarkRange("link").setLink({ href }).run();
    else return;
    setLinkDraft(null);
  };
  const linkInvalid = linkDraft !== null && linkDraft.trim() !== "" && !isAllowedLink(linkDraft);

  return (
    <div className="rich-text-field">
      <div className="rich-text-toolbar" role="toolbar" aria-label={`${label} Formatting`}>
        {shows("heading1") && (
          <ToolbarButton label="Heading 1" active={state.h1} onClick={() => chain().toggleHeading({ level: 1 }).run()}>
            <Heading1 size={16} />
          </ToolbarButton>
        )}
        {shows("heading2") && (
          <ToolbarButton label="Heading 2" active={state.h2} onClick={() => chain().toggleHeading({ level: 2 }).run()}>
            <Heading2 size={16} />
          </ToolbarButton>
        )}
        {shows("heading3") && (
          <ToolbarButton label="Heading 3" active={state.h3} onClick={() => chain().toggleHeading({ level: 3 }).run()}>
            <Heading3 size={16} />
          </ToolbarButton>
        )}
        {shows("bold") && (
          <ToolbarButton label="Bold" active={state.bold} onClick={() => chain().toggleBold().run()}>
            <Bold size={16} />
          </ToolbarButton>
        )}
        {shows("italic") && (
          <ToolbarButton label="Italic" active={state.italic} onClick={() => chain().toggleItalic().run()}>
            <Italic size={16} />
          </ToolbarButton>
        )}
        {shows("underline") && (
          <ToolbarButton label="Underline" active={state.underline} onClick={() => chain().toggleUnderline().run()}>
            <Underline size={16} />
          </ToolbarButton>
        )}
        {shows("bulletList") && (
          <ToolbarButton label="Bulleted List" active={state.bulletList} onClick={() => chain().toggleBulletList().run()}>
            <List size={16} />
          </ToolbarButton>
        )}
        {shows("orderedList") && (
          <ToolbarButton label="Numbered List" active={state.orderedList} onClick={() => chain().toggleOrderedList().run()}>
            <ListOrdered size={16} />
          </ToolbarButton>
        )}
        {shows("taskList") && (
          <ToolbarButton label="Checklist" active={state.taskList} onClick={() => chain().toggleTaskList().run()}>
            <ListChecks size={16} />
          </ToolbarButton>
        )}
        {shows("indent") && (
          <ToolbarButton
            label="Indent"
            disabled={!state.canIndent}
            onClick={() => chain().sinkListItem(activeListItem(editor)).run()}
          >
            <IndentIncrease size={16} />
          </ToolbarButton>
        )}
        {shows("outdent") && (
          <ToolbarButton
            label="Outdent"
            disabled={!state.canOutdent}
            onClick={() => chain().liftListItem(activeListItem(editor)).run()}
          >
            <IndentDecrease size={16} />
          </ToolbarButton>
        )}
        {shows("link") && (
          <ToolbarButton
            label="Link"
            active={state.link}
            onClick={() => setLinkDraft(editor.getAttributes("link").href ?? "")}
          >
            <LinkIcon size={16} />
          </ToolbarButton>
        )}
        {tools?.((text) => chain().insertContent(text).run())}
      </div>
      {linkDraft !== null && (
        <form className="rich-text-link" onSubmit={applyLink}>
          <label>
            <span><T id="rich-text-editor.rich-text-editor.link-url">Link URL</T></span>
            <input
              autoFocus
              type="url"
              value={linkDraft}
              placeholder={httpsPlaceholder} data-copy-id="rich-text-editor.rich-text-editor.https.placeholder"
              aria-invalid={linkInvalid}
              onChange={(event) => setLinkDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                setLinkDraft(null);
              }}
            />
          </label>
          {linkInvalid && <small role="alert"><T id="rich-text-editor.rich-text-editor.use-an-http-https-mailto">Use an http, https, mailto or tel link.</T></small>}
          <Button type="submit" variant="outline">
            {linkDraft.trim() ? <T id="rich-text-editor.rich-text-editor.apply-link">Apply Link</T> : <T id="rich-text-editor.rich-text-editor.remove-link">Remove Link</T>}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setLinkDraft(null)}>
            <T id="rich-text-editor.rich-text-editor.cancel">Cancel</T>
          </Button>
        </form>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
