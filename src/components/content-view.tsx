import { Link } from "react-router-dom";
import type { ButtonLink } from "../../shared/layout";
import type { TextKind } from "../../shared/text-style";

// Content an Admin adds to a page or into an organizer: a Button
// opens a Flowbase page or a web link; a List shows one item per line,
// bulleted or numbered. The words are the Admin's plain text, rendered as
// text, never as HTML. In live edit the page-level guard keeps the
// button inert, so it only selects.

// The kind of text each content kind is, for its S/M/L sizes.
export const contentTextKind = (kind: string): TextKind | undefined =>
  kind === "heading" ? "heading" : kind === "button" ? "label" : kind === "text" || kind === "note" || kind === "list" ? "body" : undefined;

// A web link opens in a new tab; a Flowbase page in the app.
export function ContentButton({ text, link }: { text: string; link: ButtonLink | undefined }) {
  const words = text.trim() || "Button";
  if (link && "page" in link)
    return (
      <Link className="btn btn-primary layout-content-button" to={link.page} draggable={false}>
        {words}
      </Link>
    );
  if (link && "url" in link)
    return (
      <a className="btn btn-primary layout-content-button" href={link.url} target="_blank" rel="noopener noreferrer" draggable={false}>
        {words}
      </a>
    );
  // No destination yet: shown, but it goes nowhere.
  return (
    <span className="btn btn-primary layout-content-button is-unlinked" aria-disabled="true">
      {words}
    </span>
  );
}

// The list's items: one per non-empty line.
export const listItems = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

export function ContentList({ text, listStyle }: { text: string; listStyle?: "bullet" | "number" }) {
  const items = listItems(text);
  const List = listStyle === "number" ? "ol" : "ul";
  return (
    <List className="layout-content-list">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </List>
  );
}
