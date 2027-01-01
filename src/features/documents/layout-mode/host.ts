import type { ReactNode } from "react";
import { blockTitle, type RichDoc, type RichNode, type TemplateBlock, type TemplateContent } from "../../../../shared/document-template";
import { customSectionId, textKey, type DocumentSection, type PageMarks, type RenderInput } from "../../../../shared/proposal-model";
import { inOrder, withCustomSections, type DocumentLayout } from "../../../../shared/section-layout";
import type { StructuredDocument } from "../../../../shared/structured-document";
import type { AddedPicture } from "./dialogs";
import type { TypedText } from "./use-page-text";

// What Layout mode works on: a BEO, a proposal or a template of either. It says what
// to change; its editor holds the document, with its Undo.

export type LayoutChange = {
  layout?: DocumentLayout | null;
  // The texts that changed, by the name the pages give them.
  texts?: Record<string, RichDoc>;
};
export type LayoutHost = {
  input: RenderInput;
  of: PageMarks["of"];
  editable: boolean;
  // `step`: a change that can join the one before it as one step of Undo.
  onChange: (change: LayoutChange, step?: string) => void;
  history: { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void };
  eventId: string | null;
  upload: (file: File) => Promise<AddedPicture>;
  onPictures: (urls: Record<string, string>) => void;
  // Under the list of sections. A function is told the chosen section, and what
  // chooses another.
  footer?: ReactNode | ((at: { section: string | null; choose: (id: string) => void }) => ReactNode);
  // Takes a section out of the document, for the sections that can go.
  removal?: { can: (section: DocumentSection) => boolean; remove: (id: string) => void };
};

const textOf = (src: string, name: string, doc: RichDoc): TypedText => ({ src, label: `Text of ${name || "Untitled Section"}`, doc });
// The texts someone types: a document's custom sections, or a template's locked text.
export const typedTexts = ({ document, template }: RenderInput, of: PageMarks["of"]): TypedText[] => (of === "document"
  ? document.customSections.map((section) => textOf(textKey(customSectionId(section)), section.title, section.content))
  : (template.content.blocks as TemplateBlock[]).flatMap((block) => (block.kind === "locked" ? [textOf(textKey(block.id), blockTitle(block), block.content)] : [])));

export const changedDocument = (document: StructuredDocument, { layout, texts }: LayoutChange): StructuredDocument => ({
  ...document,
  ...(layout !== undefined && { layout }),
  ...(texts && { customSections: document.customSections.map((section) => { const content = texts[textKey(customSectionId(section))]; return content ? { ...section, content } : section; }) }),
});

// A template's sections are its blocks, so their order is the blocks'; a page break
// between two of them is then the page the next one starts.
export function changedTemplate(content: TemplateContent, { layout, texts }: LayoutChange): TemplateContent {
  const blocks = texts ? content.blocks.map((block) => (block.kind === "locked" && texts[textKey(block.id)] ? { ...block, content: texts[textKey(block.id)] } : block)) : content.blocks;
  if (!layout) return { ...content, blocks };
  return { ...content, blocks: layout.order.length ? inOrder(blocks.filter((block) => block.kind !== "page_break"), layout.order) : blocks, layout: { ...layout, order: [] } };
}

// A text without the pages someone started in it.
export function withoutBreaks(doc: RichDoc): RichDoc {
  const clean = (node: RichNode): RichNode => ({ ...node, ...(node.attrs?.pageBefore ? { attrs: { ...node.attrs, pageBefore: null } } : {}), ...(node.content && { content: node.content.map(clean) }) });
  return JSON.stringify(doc).includes('"pageBefore":"') ? { ...doc, content: doc.content.map(clean) } : doc;
}

// A document whose custom sections were changed in Content: its layout still has each
// where it was, without the ones that are gone.
export function keepingPlaces(before: StructuredDocument, next: StructuredDocument): StructuredDocument {
  if (!next.layout || next.layout !== before.layout || next.customSections === before.customSections) return next;
  const ids = ({ customSections }: StructuredDocument) => customSections.map(customSectionId);
  return { ...next, layout: withCustomSections(next.layout, ids(before), ids(next)) };
}
