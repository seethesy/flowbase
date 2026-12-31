import type { CSSProperties, ReactNode } from "react";
import { fillTokens, type RichDoc, type RichNode } from "../../../../shared/document-template";
import { attachmentOf } from "../../../../shared/rich-text";
import { indentEm } from "../proposal-editor/extensions";

// Locked client text shown read-only, with its field tokens filled
// from the event's values (or shown as chips in the builder). Record data, so
// not live-edited wording.

function marked(node: RichNode, content: ReactNode, key: number) {
  let out = content;
  for (const mark of node.marks ?? []) {
    if (mark.type === "bold") out = <strong>{out}</strong>;
    else if (mark.type === "italic") out = <em>{out}</em>;
    else if (mark.type === "underline") out = <u>{out}</u>;
    else if (mark.type === "strike") out = <s>{out}</s>;
    else if (mark.type === "textStyle") out = <span style={{ ...(mark.attrs?.color ? { color: String(mark.attrs.color) } : {}), ...(mark.attrs?.backgroundColor ? { backgroundColor: String(mark.attrs.backgroundColor) } : {}) }}>{out}</span>;
  }
  return <span key={key}>{out}</span>;
}

type Look = { fill: (text: string) => ReactNode; pictures: Record<string, string> };
function render(node: RichNode, key: number, look: Look): ReactNode {
  const { fill, pictures } = look;
  const children = (node.content ?? []).map((child, index) => render(child, index, look));
  const align = node.attrs?.textAlign as CSSProperties["textAlign"];
  // Styled as the text fields show them (structured-editor.css).
  const line = { style: { ...(align && { textAlign: align }), ...(node.attrs?.indent ? { marginLeft: indentEm(Number(node.attrs.indent)) } : {}) }, "data-look": node.attrs?.look as string | undefined };
  switch (node.type) {
    case "text": return marked(node, fill(node.text ?? ""), key);
    case "hardBreak": return <br key={key} />;
    case "paragraph": return <p key={key} {...line}>{children}</p>;
    case "heading": return <h4 key={key} {...line}>{children}</h4>;
    case "bulletList": return <ul key={key}>{children}</ul>;
    case "orderedList": return <ol key={key}>{children}</ol>;
    case "listItem": return <li key={key}>{children}</li>;
    case "table": return <table key={key} className="rich-view-table"><tbody>{children}</tbody></table>;
    case "tableRow": return <tr key={key}>{children}</tr>;
    case "tableCell": case "tableHeader": return <td key={key}>{children}</td>;
    case "horizontalRule": return <hr key={key} />;
    case "image": { const url = pictures[attachmentOf(node.attrs?.src) ?? ""]; return url ? <img key={key} src={url} alt={String(node.attrs?.alt ?? "")} width={Number(node.attrs?.width) || undefined} /> : null; }
    default: return <span key={key}>{children}</span>;
  }
}

export function RichView({ doc, values, pictures = {}, tokens = "fill" }: { doc: RichDoc; values?: Partial<Record<string, string>>; pictures?: Record<string, string>; tokens?: "fill" | "chips" }) {
  const fill = (text: string): ReactNode => {
    if (tokens === "fill") return fillTokens(text, values ?? {});
    // The builder shows each token as a chip.
    return text.split(/(\{[^{}\n]{1,80}\})/g).map((part, index) =>
      /^\{.*\}$/.test(part) ? <span key={index} className="template-token">{part}</span> : part);
  };
  return <div className="rich-view">{doc.content.map((node, index) => render(node, index, { fill, pictures }))}</div>;
}
