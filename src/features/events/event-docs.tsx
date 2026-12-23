import { EventInvoiceStatus } from "../sales/invoices/invoice-status";
import { Link } from "react-router-dom";
import { useRef, useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { creatableEventDocTypes, type CreatableEventDocType, type EventDocLink, type EventDocType } from "../../../shared/event-hub";
import { useResource } from "../../app/useResource";
import { T, useCopy } from "../../app/copy";
import { ErrorText } from "../../components/shared";
import { eventsApi } from "../../services/core";
import "./event-docs.css";
import { Dropdown, type DropdownOption } from "../../components/ui/Dropdown";
import { formatBusinessDate } from "../../../shared/time";
import { useNavigate } from "react-router-dom";

const menuTypes = ["contract", "proposal", "payment", "beo", "invoice"] as const;
const isCreatable = (type: EventDocType): type is CreatableEventDocType =>
  (creatableEventDocTypes as readonly string[]).includes(type);

// What a menu row does. A document opens; a missing Proposal, BEO or
// Invoice the viewer may make is created on click; anything else is "None yet"
// and disabled.
export function docMenuState(type: EventDocType, link: EventDocLink | undefined): "hidden" | "open" | "create" | "none" {
  if (!link?.allowed) return "hidden";
  if (link.url) return "open";
  return isCreatable(type) && link.creatable ? "create" : "none";
}

// The event's documents, what the viewer may do with each, and making a missing
// one: the Documents menu, and the event page's At a glance, More › Invoice and
// Financials card. `create` answers the new document's page, null when it failed.
export function useEventDocs(eventId: string) {
  const docs = useResource(["event-docs", eventId], () => eventsApi.docs(eventId));
  const [creating, setCreating] = useState<CreatableEventDocType | null>(null);
  const [error, setError] = useState("");
  // A second click while the first is still making it does nothing here (the
  // server would answer the same document anyway).
  const busy = useRef(false);
  const create = async (type: CreatableEventDocType): Promise<string | null> => {
    if (busy.current) return null;
    busy.current = true;
    setCreating(type);
    setError("");
    try {
      const link = await eventsApi.ensureDoc(eventId, type);
      docs.reload();
      return link.url;
    } catch (cause) {
      setError(`Couldn't create the ${failureNames[type]}: ${(cause as Error).message}`);
      return null;
    } finally {
      busy.current = false;
      setCreating(null);
    }
  };
  return { docs, creating, create, error, stateOf: (type: EventDocType) => docMenuState(type, docs.data?.[type]) };
}

// The Documents menu in the header of an event's Operations page and of its
// proposal, BEO and invoice pages. `current`: the document whose page this is,
// marked as chosen; choosing it does nothing.
export function EventDocsMenu({ eventId, current }: { eventId: string; current?: EventDocType }) {
  const { docs, creating, create, error, stateOf: menuState } = useEventDocs(eventId);
  const navigate = useNavigate();
  const name = (type: EventDocType) => (type === "proposal" ? <T id="events.docs.active-proposal">Active proposal</T> : labels[type]);
  // One line per document: its name, its state in grey ("Not
  // created yet", or the version and date), and "+ Create" when one click makes
  // it. Those that exist come first, then those that can be made, then, under a
  // divider, those that can't ("None yet").
  const rows = menuTypes.map((type) => ({ type, link: docs.data?.[type], state: menuState(type) }))
    .filter((row) => row.state !== "hidden");
  const rank = { open: 0, create: 1, none: 2, hidden: 3 } as const;
  const ordered = [...rows].sort((a, b) => rank[a.state] - rank[b.state]);
  const firstNone = ordered.find((row) => row.state === "none");
  const stateOf = (link: EventDocLink | undefined) =>
    [link?.version, link?.at ? formatBusinessDate(link.at) : null].filter(Boolean).join(" · ");
  return <span className="event-docs-menu"><Dropdown variant="button" aria-label="Documents" value={current ?? ""} disabled={creating !== null}
    summary={creating
      ? <span className="event-docs-creating" role="status"><span className="loading-spinner event-doc-spinner" aria-hidden="true" /><T id="events.docs.creating">Creating…</T></span>
      : <T id="events.docs.title">Documents</T>}
    options={ordered.map(({ type, link, state }): DropdownOption => ({
      value: type,
      disabled: state === "none",
      text: `${type} ${state === "create" ? "not created yet" : state === "none" ? "none yet" : ""}`.trim(),
      label: (
        <span className={`event-doc-row event-doc-row--${state}${firstNone && type === firstNone.type && ordered[0] !== firstNone ? " event-doc-row--divider" : ""}`}>
          <span className="event-doc-name">{name(type)}</span>
          <span className="event-doc-state">
            {state === "create" ? <T id="events.docs.not-created">Not created yet</T>
              : state === "none" ? <T id="events.docs.none-yet">None yet</T>
              : stateOf(link)}
          </span>
          {state === "create" && <span className="event-doc-create-button"><Plus size={13} aria-hidden /><T id="events.docs.create">Create</T></span>}
        </span>
      ),
    }))}
    onValueChange={(value) => {
      const type = value as EventDocType;
      const link = docs.data?.[type];
      if (link?.url) navigate(link.url);
      else if (isCreatable(type) && menuState(type) === "create") void create(type).then((url) => { if (url) navigate(url); });
    }} />
    <ErrorText message={error || docs.error} /></span>;
}

const failureNames: Record<CreatableEventDocType, string> = { proposal: "proposal", beo: "BEO", invoice: "invoice" };

// The Documents field box: Proposal, Contract,
// Payment and BEO as four equal buttons. One with a document opens its page in
// Flowbase (never a download); one with nothing attached yet is greyed out and
// does nothing. A type the viewer may not see is hidden.
const labels: Record<EventDocType, ReactNode> = {
  proposal: <T id="events.docs.proposal">Proposal</T>,
  contract: <T id="events.docs.contract">Contract</T>,
  payment: <T id="events.docs.payment">Payment</T>,
  beo: <T id="events.docs.beo">BEO</T>,
  invoice: <T id="events.docs.invoice">Invoice</T>,
};

// The row keeps its four buttons; the Invoice is in the menu and
// beside them as its status (EventInvoiceStatus).
const rowTypes = ["proposal", "contract", "payment", "beo"] as const;
type RowDocType = (typeof rowTypes)[number];

const missingIds: Record<RowDocType, string> = {
  proposal: "events.docs.missing.proposal",
  contract: "events.docs.missing.contract",
  payment: "events.docs.missing.payment",
  beo: "events.docs.missing.beo",
};

// Hidden when the viewer may not see the type, disabled when there
// is nothing to open yet, enabled otherwise.
export function docButtonState(link: EventDocLink | undefined): "hidden" | "disabled" | "enabled" {
  if (!link?.allowed) return "hidden";
  return link.url ? "enabled" : "disabled";
}

function DocButton({ type, link, missing }: { type: RowDocType; link: EventDocLink; missing: string }) {
  if (docButtonState(link) === "disabled")
    return <span className="btn btn-outline event-doc-button" data-doc={type} role="link" aria-disabled="true" title={missing}
      data-copy-id={missingIds[type]}>{labels[type]}</span>;
  return <Link className="btn btn-outline event-doc-button" data-doc={type} to={link.url!}>{labels[type]}</Link>;
}

export function EventDocsRow({ eventId }: { eventId: string }) {
  const docs = useResource(["event-docs", eventId], () => eventsApi.docs(eventId));
  const missing: Record<RowDocType, string> = {
    proposal: useCopy("events.docs.missing.proposal", "No proposal attached yet"),
    contract: useCopy("events.docs.missing.contract", "No contract attached yet"),
    payment: useCopy("events.docs.missing.payment", "No payment recorded yet"),
    beo: useCopy("events.docs.missing.beo", "No BEO attached yet"),
  };
  return (
    <div className="event-docs" aria-label="Event documents">
      <strong><T id="events.docs.title">Documents</T></strong>
      <EventInvoiceStatus eventId={eventId} />
      <ErrorText message={docs.error} />
      <nav className="event-docs-links" aria-label="Event document links">
        {rowTypes.map((type) => {
          const link = docs.data?.[type];
          return link && docButtonState(link) !== "hidden" ? <DocButton key={type} type={type} link={link} missing={missing[type]} /> : null;
        })}
      </nav>
    </div>
  );
}
