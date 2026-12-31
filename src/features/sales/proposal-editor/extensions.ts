import { Extension, Node, mergeAttributes, type Extensions } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { BackgroundColor, Color, FontSize, TextStyle } from "@tiptap/extension-text-style";
import TextAlign from "@tiptap/extension-text-align";
import Image from "@tiptap/extension-image";
import { attachmentOf } from "../../../../shared/rich-text";

// The proposal document editor's schema: what the .docx reader and
// writer carry, and nothing more, so what is typed is what is saved.

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    pageBreak: { setPageBreak: () => ReturnType };
  }
}

// A page break: the next content starts a new page in Word.
export const PageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  selectable: true,
  parseHTML: () => [{ tag: "div[data-page-break]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-page-break": "", class: "doc-page-break" }), ["span", "Page break"]],
  addCommands() {
    return { setPageBreak: () => ({ commands }) => commands.insertContent({ type: this.name }) };
  },
});

// Tables carry Word's borders on or off.
const BorderedTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      borders: {
        default: true,
        parseHTML: (element) => element.getAttribute("data-borders") !== "false",
        renderHTML: (attrs) => ({ "data-borders": String(attrs.borders !== false) }),
      },
    };
  },
});

// Pictures keep their size in the document. One kept in Documents says which it is,
// and shows once its address is known (richPictures).
const SizedImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: { default: null },
      height: { default: null },
    };
  },
  renderHTML({ HTMLAttributes }) {
    const attachment = attachmentOf(HTMLAttributes.src);
    return ["img", attachment ? { ...HTMLAttributes, src: undefined, "data-attachment": attachment } : HTMLAttributes];
  },
});

// A step of indent, as a text field shows it.
export const indentEm = (steps: number) => `${steps * 1.5}em`;

// What a line says beside its words: its style (none: Body, or its heading's), how far
// it is indented and the page that starts with it. A new line after it is Body.
const Lines = Extension.create({
  name: "lines",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          look: { default: null, keepOnSplit: false, parseHTML: (element) => element.dataset.look ?? null, renderHTML: ({ look }) => (look ? { "data-look": look } : {}) },
          indent: { default: null, parseHTML: (element) => Number(element.dataset.indent) || null, renderHTML: ({ indent }) => (indent ? { "data-indent": indent, style: `margin-left: ${indentEm(Number(indent))}` } : {}) },
        },
      },
      {
        // A copy of the line starts no page.
        types: ["paragraph", "heading", "tableRow"],
        attributes: { pageBefore: { default: null, keepOnSplit: false, parseHTML: () => null, renderHTML: ({ pageBefore }) => (pageBefore ? { "data-page-before": "" } : {}) } },
      },
    ];
  },
});

// "left" is what a line says when nobody chose; the left someone chose is "start".
const Aligned = TextAlign.extend({
  addKeyboardShortcuts() {
    return { ...this.parent?.(), "Mod-Shift-l": () => this.editor.commands.setTextAlign("start") };
  },
}).configure({ types: ["heading", "paragraph"], alignments: ["left", "center", "right", "justify", "start"] });

const textStyle = [TextStyle, Color, BackgroundColor, FontSize, Aligned];

// `history`: off where the document has an undo of its own.
const richExtensions = (history: boolean): Extensions => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    blockquote: false,
    code: false,
    codeBlock: false,
    link: false,
    ...(!history && { undoRedo: false }),
  }),
  ...textStyle,
  Lines,
  BorderedTable.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  SizedImage.configure({ inline: true, allowBase64: true }),
  PageBreak,
];
export const documentExtensions = richExtensions(true);
export const pageExtensions = richExtensions(false);

// Shows the pictures kept in Documents in an editor's text.
export function showPictures(root: ParentNode, urls: Record<string, string>) {
  for (const image of root.querySelectorAll<HTMLImageElement>("img[data-attachment]")) {
    const url = urls[image.dataset.attachment ?? ""];
    if (url && image.getAttribute("src") !== url) image.src = url;
  }
}

// Headers and footers: text, its styles and pictures.
export const headerExtensions: Extensions = [
  StarterKit.configure({
    heading: false,
    blockquote: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    strike: false,
    link: false,
    bulletList: false,
    orderedList: false,
    listItem: false,
    listKeymap: false,
  }),
  ...textStyle,
  SizedImage.configure({ inline: true, allowBase64: true }),
];
