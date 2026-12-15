import { Node, mergeAttributes, type Extensions } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Color, FontSize, TextStyle } from "@tiptap/extension-text-style";
import TextAlign from "@tiptap/extension-text-align";
import Image from "@tiptap/extension-image";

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

// Pictures keep their size in the document.
const SizedImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: { default: null },
      height: { default: null },
    };
  },
});

const textStyle = [TextStyle, Color, FontSize, TextAlign.configure({ types: ["heading", "paragraph"] })];

export const documentExtensions: Extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    blockquote: false,
    code: false,
    codeBlock: false,
    horizontalRule: false,
    strike: false,
    link: false,
  }),
  ...textStyle,
  BorderedTable.configure({ resizable: false }),
  TableRow,
  TableHeader,
  TableCell,
  SizedImage.configure({ inline: true, allowBase64: true }),
  PageBreak,
];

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
