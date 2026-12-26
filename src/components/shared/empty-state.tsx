import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Inbox, type LucideIcon } from "lucide-react";
import type { Action } from "../../../shared/policy";
import { Allowed } from "../../app/permissions";
import { T } from "../../app/copy";
import { Button } from "../ui/button";
import "./empty-state.css";

// The app's one empty look, for every empty table, card and list: an
// icon in a soft green circle, one line of text, and the card's or table's
// main action as an outline button, centred in the space the content would
// fill. A card keeps its size when it is empty.

// The main action: a button, or a link to another page. With `allowed`
// it shows only to someone who may do it; a card with nothing to add
// has none.
export type EmptyAction = {
  label: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  to?: string;
  allowed?: Action;
};

export function EmptyState({
  title = <T id="shared.empty-state.title">Nothing here yet.</T>,
  icon: Icon = Inbox,
  action,
  compact = false,
  heading = false,
}: {
  // The one line, e.g. "No tasks yet."
  title?: ReactNode;
  // What the card or table holds: a clipboard for tasks, people for
  // clients, a calendar for events, a check for approvals.
  icon?: LucideIcon;
  action?: EmptyAction;
  // In a small box inside a card (a record's notes or a section of a
  // card): less space around it.
  compact?: boolean;
  // The line is the page's heading: a whole page's message (a page
  // hidden for the viewer's role), not a card's.
  heading?: boolean;
}) {
  const button = action && (action.to
    ? <Link className="btn btn-outline" to={action.to}>{action.label}</Link>
    : <Button type="button" variant="outline" disabled={action.disabled} onClick={action.onClick}>{action.label}</Button>);
  return (
    <div className={compact ? "empty-state empty-state--compact" : "empty-state"}>
      <span className="empty-state__icon" aria-hidden="true"><Icon size={compact ? 18 : 22} strokeWidth={1.75} /></span>
      {heading ? <h2 className="empty-state__text">{title}</h2> : <p className="empty-state__text">{title}</p>}
      {button && (action.allowed
        ? <Allowed action={action.allowed}><div className="empty-state__action">{button}</div></Allowed>
        : <div className="empty-state__action">{button}</div>)}
    </div>
  );
}
