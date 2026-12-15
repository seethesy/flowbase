import type { ReactNode } from "react";
import { fillTokens, type RichDoc, type RichNode } from "../../../../shared/document-template";

// Locked client text shown read-only, with its field tokens filled
// from the event's values (or shown as chips in the builder). Record data, so
// not live-edited wording.

function marked(node: RichNode, content: ReactNode, key: number) {
  let out = content;
  for (const mark of node.marks ?? []) {
    if (mark.type === "bold") out = <strong>{out}</strong>;
    else if (mark.type === "italic") out = <em>{out}</em>;
    else if (mark.type === "underline") out = <u>{out}</u>;
  }
  return <span key={key}>{out}</span>;
}

function render(node: RichNode, key: number, fill: (text: string) => ReactNode): ReactNode {
  const children = (node.content ?? []).map((child, index) => render(child, index, fill));
  const align = (node.attrs?.textAlign as "left" | "center" | "right" | undefined) ?? undefined;
  switch (node.type) {
    case "text": return marked(node, fill(node.text ?? ""), key);
    case "hardBreak": return <br key={key} />;
    case "paragraph": return <p key={key} style={align ? { textAlign: align } : undefined}>{children}</p>;
    case "heading": return <h4 key={key} style={align ? { textAlign: align } : undefined}>{children}</h4>;
    case "bulletList": return <ul key={key}>{children}</ul>;
    case "orderedList": return <ol key={key}>{children}</ol>;
    case "listItem": return <li key={key}>{children}</li>;
    case "table": return <table key={key} className="rich-view-table"><tbody>{children}</tbody></table>;
    case "tableRow": return <tr key={key}>{children}</tr>;
    case "tableCell": case "tableHeader": return <td key={key}>{children}</td>;
    default: return <span key={key}>{children}</span>;
  }
}

export function RichView({ doc, values, tokens = "fill" }: { doc: RichDoc; values?: Partial<Record<string, string>>; tokens?: "fill" | "chips" }) {
  const fill = (text: string): ReactNode => {
    if (tokens === "fill") return fillTokens(text, values ?? {});
    // The builder shows each token as a chip.
    return text.split(/(\{[^{}\n]{1,80}\})/g).map((part, index) =>
      /^\{.*\}$/.test(part) ? <span key={index} className="template-token">{part}</span> : part);
  };
  return <div className="rich-view">{doc.content.map((node, index) => render(node, index, fill))}</div>;
}
