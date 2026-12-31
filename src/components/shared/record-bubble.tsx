import { createContext, useContext, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { BookOpen, Building2, CalendarDays, ChefHat, ClipboardList, FileText, Inbox, MapPin, Megaphone, Package, Receipt, SquareCheck, Truck, User, type LucideIcon } from "lucide-react";
import { proposalPath } from "../../../shared/proposals";
import { usePicture } from "../../app/profile-pictures";
import "./record-bubble.css";

// A record's name in a bubble that opens its page, the one look for
// every clickable record (option A: pale green, thin green edge, a small icon
// for the record type). It never looks like a Status bubble, which is solid and
// never a link. Buttons, tabs, plain values and links that leave Flowbase stay
// as they are.

// Recipes, vendors and SOPs bubble too. influencers.
export const recordKinds = ["event", "client", "venue", "person", "proposal", "beo", "invoice", "document", "task", "lead", "item", "recipe", "vendor", "sop", "influencer"] as const;
export type RecordKind = (typeof recordKinds)[number];

const icons: Record<RecordKind, LucideIcon> = {
  event: CalendarDays,
  client: Building2,
  venue: MapPin,
  person: User,
  proposal: FileText,
  beo: ClipboardList,
  invoice: Receipt,
  document: FileText,
  task: SquareCheck,
  lead: Inbox,
  item: Package,
  recipe: ChefHat,
  vendor: Truck,
  sop: BookOpen,
  influencer: Megaphone,
};

// The page a record of each kind opens. A BEO lives under its event, so it
// passes its own `to`.
export function recordHref(kind: Exclude<RecordKind, "beo">, id: string): string {
  const key = encodeURIComponent(id);
  switch (kind) {
    case "event": return `/events/${key}`;
    case "client": return `/clients/${key}`;
    case "venue": return `/venues/${key}`;
    // A person's staff page.
    case "person": return `/staff/${key}`;
    case "proposal": return proposalPath(id);
    case "invoice": return `/sales/invoices/${key}`;
    case "document": return `/documents/${key}`;
    case "task": return `/tasks/${key}`;
    case "lead": return `/leads/${key}`;
    case "item": return `/inventory/${key}`;
    case "recipe": return `/recipes/${key}`;
    case "vendor": return `/vendors/${key}`;
    case "sop": return `/sops/${key}`;
    case "influencer": return `/marketing/influencers/${key}`;
  }
}

// The record kind a registry link opens, from its route.
export function recordKindOf(href: string): RecordKind {
  if (/^\/events\/[^/]+\/beo\//.test(href)) return "beo";
  const [, area] = href.split("/");
  const byArea: Record<string, RecordKind> = {
    events: "event", clients: "client", venues: "venue", staff: "person", proposals: "proposal",
    documents: "document", tasks: "task", leads: "lead", inventory: "item",
    recipes: "recipe", vendors: "vendor", sops: "sop",
  };
  if (href.startsWith("/sales/invoices/")) return "invoice";
  if (href.startsWith("/marketing/influencers/")) return "influencer";
  return byArea[area] ?? "document";
}

// Inside another link or button (a table's first cell that opens the row) a
// bubble can't be a link of its own: it keeps the look, and the row opens.
const InsideLink = createContext(false);
export function InsideRecordLink({ children }: { children: ReactNode }) {
  return <InsideLink.Provider value>{children}</InsideLink.Provider>;
}

// A person's profile picture in the icon's place, when they have one. The name
// beside it says who it is.
function BubblePicture({ id, name }: { id: string | undefined; name: string }) {
  const picture = usePicture(id);
  return picture && (
    <span className="record-bubble__picture" aria-hidden="true">
      <img className="avatar-picture" src={picture.url} alt={name} draggable={false} onError={picture.failed} />
    </span>
  );
}

type Target = { kind: Exclude<RecordKind, "beo">; id: string; to?: string } | { kind: RecordKind; to: string; id?: string };

// A word this long can be wider than a phone's line, where it ends in "…".
const longWord = /\S{20}/;

// `oneLine`: the name stays on one line and ends in "…" when it
// doesn't fit, with the full name on hover (so does a very long word).
// `draggable={false}` keeps a bubble inside a draggable row from dragging as a
// link; `onClick` runs before it opens the page (closing a form, or keeping a
// table row from opening too). `state` goes with the link, for the page it opens.
export function RecordBubble({ children, className, oneLine, draggable, state, onClick, ...target }: Target & { children: ReactNode; className?: string; oneLine?: boolean; draggable?: boolean; state?: Record<string, unknown>; onClick?: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  const Icon = icons[target.kind];
  const nested = useContext(InsideLink);
  const to = target.to ?? recordHref(target.kind as Exclude<RecordKind, "beo">, target.id!);
  const classes = ["record-bubble", oneLine && "record-bubble--one-line", className].filter(Boolean).join(" ");
  const title = typeof children === "string" && (oneLine || longWord.test(children)) ? children : undefined;
  const icon = <>
    {target.kind === "person" && <BubblePicture id={target.id ?? to.match(/^\/staff\/([\w-]+)$/)?.[1]} name={typeof children === "string" ? children : ""} />}
    <Icon aria-hidden="true" className="record-bubble__icon" />
  </>;
  if (nested)
    return (
      <span className={classes} data-record-kind={target.kind} title={title}>
        {icon}
        <span className="record-bubble__name">{children}</span>
      </span>
    );
  return (
    <Link to={to} className={classes} data-record-kind={target.kind} title={title} state={state} draggable={draggable} onClick={onClick}>
      {icon}
      <span className="record-bubble__name">{children}</span>
    </Link>
  );
}
