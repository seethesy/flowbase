import type { JSONContent } from "@tiptap/core";

// Plain-text helpers for stored rich text (TipTap JSON), usable in the Worker
// and the browser (no DOM). An event's notes are rich text.

const inline = (node: JSONContent): string =>
  node.type === "text" ? (node.text ?? "") : node.type === "hardBreak" ? "\n" : (node.content ?? []).map(inline).join("");

// The document's text, one line per paragraph or heading (list items included).
export function richTextPlain(doc: JSONContent | null | undefined): string {
  if (!doc || typeof doc !== "object") return "";
  const lines: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "paragraph" || node.type === "heading") lines.push(inline(node));
    else if (node.type === "text") lines.push(node.text ?? "");
    else for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return lines.join("\n").trim();
}

// A short one-line excerpt, for a table cell or a search result.
export function richTextExcerpt(doc: JSONContent | null | undefined, max = 140): string {
  const text = richTextPlain(doc).replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export const isRichTextEmpty = (doc: JSONContent | null | undefined) => richTextPlain(doc) === "";

// Whether a value is a stored rich-text document.
export const isRichTextDoc = (value: unknown): value is JSONContent =>
  typeof value === "object" && value !== null && !Array.isArray(value) && (value as { type?: unknown }).type === "doc";

// Plain text as a document: one paragraph per line (blank lines kept as empty
// paragraphs). Empty text is null.
export function paragraphsDoc(text: string | null | undefined): JSONContent | null {
  const value = (text ?? "").replace(/\r\n?/g, "\n").trim();
  if (!value) return null;
  return {
    type: "doc",
    content: value.split("\n").map((line) => (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" })),
  };
}

// Equal documents, whatever the key order (Postgres jsonb reorders keys).
export function sameRichText(a: JSONContent | null | undefined, b: JSONContent | null | undefined): boolean {
  return canonical(a ?? null) === canonical(b ?? null);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value).filter((key) => (value as Record<string, unknown>)[key] !== undefined).sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
