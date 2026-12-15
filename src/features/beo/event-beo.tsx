import { PageHeader } from "../../components/shared";
import { TimeInput } from "../../components/shared/time-input";
import { formatBusinessDate, formatBusinessDateTime, formatBusinessTime } from "../../../shared/time";
import { formatPhone } from "../../../shared/phone";
import { TrailBackLink } from "../../app/navigation-trail";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Check, Printer, Send } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import {
  ANNOTATED_GROUP,
  areaPhotoGroups,
  beoPartLabels,
  beoPartSections,
  beoDrinkCourses,
  beoDrinkItemLine,
  shownBeoParts,
  beoStatusLabels,
  isDrinkCourse,
  displayTimeRange,
  staffLine,
  type BeoContact,
  type BeoPart,
  type BeoView,
} from "../../../shared/beo";
import { AreaPhotos } from "./beo-photos";
import { useResource } from "../../app/useResource";
import { Button, LoadingSkeleton, Section, ErrorText } from "../../components/shared";
import { usePhone } from "../../components/shared/use-phone";
import { cachedBeo, isNetworkError } from "../../offline/db";
import { beoApi } from "../../services/beo";
import { eventsApi } from "../../services/core";
import { BeoAreaList, BeoCleanup } from "./beo-areas";
import { BeoSchedule } from "./beo-schedule";
import { T, LabelT, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import "./event-beo.css";
import { ImportBeoButton } from "./import-beo";
import { BeoDownloadMenu } from "./beo-download";
import { BeoPrintButton, useBeoPrint } from "./beo-print";
import { StructuredBeoEditor } from "./structured-beo-editor";
import { cachedFile, savedPdfKey } from "../../offline/db";

// The banquet event order (FLOW-143, 144, 148): its parts in the team's sample BEO
// order (FLOW-361, beoParts), what is still open or TBD marked, and what changed
// since approval marked until the next approval. Contacts arrive already limited
// to what this role may see.

const Tbd = () => <span className="beo-tbd"><T id="event-beo.tbd.tbd">TBD</T></span>;
const Open = () => <span className="beo-open"><T id="event-beo.open.open">OPEN</T></span>;
const when = formatBusinessDateTime;

// FLOW-521: a structured BEO's saved PDF, to print or read: the stored link
// online, the copy saved on this device offline.
function SavedPdfLink({ eventId, url }: { eventId: string; url: string | null }) {
  const saved = useResource(["offline-pdf", eventId], async () => {
    const file = await cachedFile(savedPdfKey(eventId));
    return file ? URL.createObjectURL(file.blob) : null;
  });
  const href = url ?? saved.data ?? null;
  if (!href) return null;
  return (
    <Button variant="outline" asChild>
      <a href={href} target="_blank" rel="noreferrer"><Printer size={14} /><T id="event-beo.structured.saved-pdf">Saved PDF</T></a>
    </Button>
  );
}

// Says the BEO is saved on this device for reading offline, and when it was last
// saved (FLOW-150).
function OfflineStatus({ eventId }: { eventId: string }) {
  const saved = useResource(["offline-copy", eventId], () => cachedBeo(eventId));
  if (!saved.data) return null;
  return (
    <p className="muted" data-testid="offline-status">
      <T id="event-beo.offline-status.available-offline-last-synced" values={{ when: when(saved.data.syncedAt) }}>{"Available offline · last synced {when}"}</T>
    </p>
  );
}

function Contact({ contact, hidden }: { contact: BeoContact; hidden: boolean }) {
  return (
    <li>
      <strong>{contact.name}</strong> <small>{contact.role}</small>
      {!hidden && (contact.phone || contact.email) && (
        <small>{[formatPhone(contact.phone), contact.email].filter(Boolean).join(" · ")}</small>
      )}
    </li>
  );
}

// FLOW-718: the event's BEO on its Operations page as a summary tile: its
// status, guests and where it came from, with Open BEO; the document itself is
// on the BEO's own page. Before there is a BEO the tile makes or imports one.
export function EventBeoTile({ event }: { event: FlowEvent }) {
  const beo = useResource(["event-beo", event.id], () => beoApi.get(event.id));
  const [error, setError] = useState("");
  const title = <T id="event-beo.event-beo-tile.beo">BEO</T>;
  if (beo.error)
    return (
      <Section title={title}>
        <ErrorText message={beo.error} />
      </Section>
    );
  if (!beo.data) return <LoadingSkeleton />;
  const data: BeoView = beo.data;
  const generate = async () => {
    setError("");
    try {
      beo.replace(await beoApi.generate(event.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const guests = data.content.summary.guestCount;
  return (
    <Section
      title={title}
      action={
        <span className="page-actions">
          {data.exists && data.id ? (
            <Button variant="outline" asChild>
              <Link to={`/events/${event.id}/beo/${data.id}`}><T id="event-beo.event-beo-tile.open-beo">Open BEO</T></Link>
            </Button>
          ) : data.canEdit && (
            <>
              <ImportBeoButton event={event} onImported={() => beo.reload()} />
              <Button onClick={() => void generate()}><T id="event-beo.event-beo-section.generate-beo">Generate BEO</T></Button>
            </>
          )}
        </span>
      }
    >
      <ErrorText message={error} />
      {data.exists ? (
        <p className="beo-tile-summary">
          {data.status && <span className={`badge ${data.status === "approved" ? "success" : "neutral"}`}><LabelT id="labels.beo-status" value={data.status}>{beoStatusLabels[data.status]}</LabelT></span>}
          {data.source?.version != null && <span><T id="event-beo.event-beo-tile.version" values={{ version: data.source.version }}>{"From proposal v{version}"}</T></span>}
          {guests != null && <span><T id="event-beo.event-beo-tile.guests" values={{ count: guests }}>{"{count} guests"}</T></span>}
          {data.approvedAt && <span><T id="event-beo.event-beo-tile.approved" values={{ when: when(data.approvedAt) }}>{"Approved {when}"}</T></span>}
        </p>
      ) : (
        <p className="muted"><T id="event-beo.event-beo-tile.none-yet">None yet</T></p>
      )}
    </Section>
  );
}

// standalone: shown on the BEO's own page (/events/<id>/beo/<beo id>, FLOW-221),
// where time is credited to the BEO; the hub's copy links to that page.
export function EventBeoSection({
  event,
  standalone = false,
  offline = false,
}: {
  event: FlowEvent;
  standalone?: boolean;
  // FLOW-521: on the offline page (no editor, the saved PDF only).
  offline?: boolean;
}) {
  const componentsPlaceholder = useCopy("event-beo.event-beo-section.components.placeholder", "food, drinks, staffing, rentals");
  const beo = useResource(["event-beo", event.id], () => beoApi.get(event.id));
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<{ setup: string; transportation: string; extra: string; components: string; setupStart: string; setupEnd: string; breakdownStart: string; breakdownEnd: string; guests: string } | null>(null);
  // FLOW-682: Print opens the print dialog over this page.
  const printer = useBeoPrint(beo.data);
  if (beo.error)
    return (
      <Section title={<T id="event-beo.event-beo-section.banquet-event-order">Banquet event order</T>}>
        <ErrorText message={beo.error} />
      </Section>
    );
  if (!beo.data) return <LoadingSkeleton />;
  const data: BeoView = beo.data;
  const { content } = data;
  const run = async (action: () => Promise<BeoView>) => {
    setError("");
    try {
      beo.replace(await action());
      setNotes(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  // FLOW-521: a BEO built from a structured proposal: its editor on the BEO's
  // page (online), its saved PDF everywhere else; approval as before.
  // FLOW-615: on its page the editor's toolbar holds Request approval.
  const editorOpen = Boolean(standalone && !offline);
  // FLOW-844: on the editor page the editor's header is the one block: the
  // status and approval move into it, with no card around the editor.
  const approve = data.exists && data.status !== "approved" && data.canApprove && (
    <Button onClick={() => void run(() => beoApi.approve(event.id))}>
      <Check size={14} />
      <T id="event-beo.event-beo-section.approve">Approve</T>
    </Button>
  );
  if (data.structured && editorOpen)
    return (
      <>
        <ErrorText message={error} />
        <OfflineStatus eventId={event.id} />
        <StructuredBeoEditor eventId={event.id} approval={{
          canRequest: data.canRequestApproval && !data.canApprove && data.status !== "approved",
          onRequest: () => run(() => beoApi.requestApproval(event.id)),
          status: (
            <>
              {data.status && <span className={`badge ${data.status === "approved" ? "success" : "neutral"}`}><LabelT id="labels.beo-status" value={data.status}>{beoStatusLabels[data.status]}</LabelT></span>}
              {data.approvedAt && (
                <span className="muted">
                  <T id="event-beo.event-beo-section.approved" values={{ when: when(data.approvedAt) }}>{"Approved {when}"}</T>
                  {data.approvedBy && <T id="event-beo.event-beo-section.by" values={{ name: data.approvedBy.name }}>{" by {name}"}</T>}
                </span>
              )}
            </>
          ),
          links: <SavedPdfLink eventId={event.id} url={data.savedPdf?.url ?? null} />,
          approve: approve || undefined,
        }} />
      </>
    );
  if (data.structured)
    return (
      <Section
        title={<T id="event-beo.event-beo-section.banquet-event-order">Banquet event order</T>}
        action={
          <span className="page-actions">
            {data.status && <span className={`badge ${data.status === "approved" ? "success" : "neutral"}`}><LabelT id="labels.beo-status" value={data.status}>{beoStatusLabels[data.status]}</LabelT></span>}
            {!standalone && data.id && (
              <Button variant="outline" asChild>
                <Link to={`/events/${event.id}/beo/${data.id}/edit`}><T id="event-beo.structured.open-editor">Open BEO editor</T></Link>
              </Button>
            )}
            <SavedPdfLink eventId={event.id} url={data.savedPdf?.url ?? null} />
            {data.canRequestApproval && !data.canApprove && !editorOpen && (
              <Button variant="outline" onClick={() => void run(() => beoApi.requestApproval(event.id))}>
                <Send size={14} />
                <T id="event-beo.event-beo-section.request-approval">Request approval</T>
              </Button>
            )}
            {approve}
          </span>
        }
      >
        <ErrorText message={error} />
        <OfflineStatus eventId={event.id} />
        {data.approvedAt && (
          <p className="muted">
            <T id="event-beo.event-beo-section.approved" values={{ when: when(data.approvedAt) }}>{"Approved {when}"}</T>
            {data.approvedBy && <T id="event-beo.event-beo-section.by" values={{ name: data.approvedBy.name }}>{" by {name}"}</T>}.
          </p>
        )}
        {data.source && !editorOpen && (
          <p className="muted">
            <T id="event-beo.structured.built-from" values={{ title: data.source.title, version: data.source.version ?? "–" }}>{"Built from Proposal v{version} ({title})"}</T>
          </p>
        )}
        {!data.savedPdf && <p className="muted"><T id="event-beo.structured.no-pdf">Not saved as a PDF yet. Open the BEO editor and save it.</T></p>}
      </Section>
    );
  const changed = (part: BeoPart) => data.changedFields.filter((field) => beoPartSections[part].includes(field.section));
  const marks = (part: BeoPart) =>
    changed(part).length > 0 && (
      <p className="beo-changed" role="note">
        <T id="event-beo.marks.changed-since-approval">{"Changed since approval: "}</T>{changed(part).map((field) => field.label).join(", ")}
      </p>
    );
  const part = (key: BeoPart, body: ReactNode) => (
    <div className="beo-section" key={key} data-section={key}>
      {/* FLOW-532: on the BEO tab a section's heading and details are parts of
          its card; the printed and offline BEO keep the BEO editor's layout (Q1 A). */}
      <LayoutItem id={`event-beo.${blockIds[key]}.heading`} name={`${beoPartLabels[key]} heading`}>
        <h3>
          <LabelT id="labels.beo-part" value={key}>{beoPartLabels[key]}</LabelT>
        </h3>
      </LayoutItem>
      {marks(key)}
      <LayoutItem id={`event-beo.${blockIds[key]}.details`} name={`${beoPartLabels[key]} details`}>{body}</LayoutItem>
    </div>
  );
  const courseList = (drinks: boolean) => {
    const courses = drinks ? beoDrinkCourses(content) : content.foodSetup.courses.filter((course) => !isDrinkCourse(course.course));
    return (
      <>
        {courses.length === 0 && (
          <p className="muted">{drinks ? <T id="event-beo.event-beo-section.no-drinks-yet">No drinks yet.</T> : <T id="event-beo.event-beo-section.no-dishes-yet">No dishes yet.</T>}</p>
        )}
        {courses.map((course) => (
          <div key={course.course}>
            <h4>{course.course}</h4>
            <ol className="beo-list">
              {course.lines.map((line, i) => (
                <li key={`${line.name}${i}`}>
                  <strong>{line.name}</strong> × {line.tbd ? <Tbd /> : line.quantity}
                  <small>
                    {[line.notes, ...line.dietaryTags.map((tag) => `*${tag}`), ...line.allergens.map((allergen) => `**${allergen} allergy`)]
                      .filter(Boolean)
                      .join(", ")}
                  </small>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </>
    );
  };
  const hidden = content.event.contactHidden;
  const summary = content.summary;
  const transportation = (summary.transportation ?? []).join(" & ") || content.setupCleanup.transportationNotes;
  const bodies: Record<BeoPart, ReactNode> = {
    header: (
      <p>
        <strong><T id="event-beo.event-beo-section.beo-title" values={{ title: content.event.title }}>{"BEO {title}"}</T></strong> · {formatBusinessDate(content.header.eventDate)}
      </p>
    ),
    summary: (
      <>
        <dl className="beo-facts">
          <dt><T id="event-beo.event-beo-section.client-name">Client name</T></dt>
          <dd>{content.event.client || "—"}</dd>
          <dt><T id="event-beo.event-beo-section.date">Date</T></dt>
          <dd>{formatBusinessDate(summary.date)}</dd>
          <dt><T id="event-beo.event-beo-section.address">Address</T></dt>
          <dd>{[content.event.venue, content.event.address].filter(Boolean).join(" · ") || "—"}</dd>
          <dt><T id="event-beo.event-beo-section.guests">Guests</T></dt>
          <dd>{summary.guestCount ?? <Tbd />}</dd>
          <dt><T id="event-beo.event-beo-section.event-type">Event type</T></dt>
          <dd>{[summary.eventType, summary.serviceType, summary.foodServiceStyle].filter(Boolean).join(" · ") || "—"}</dd>
          <dt><T id="event-beo.event-beo-section.components">Components</T></dt>
          <dd>{summary.components || "—"}</dd>
          <dt><T id="event-beo.event-beo-section.transportation-label">Transportation</T></dt>
          <dd>{transportation || "—"}</dd>
          <dt><T id="event-beo.event-beo-section.set-up">Set up</T></dt>
          <dd>{displayTimeRange(summary.setupStart ?? null, summary.setupEnd ?? null) || <Tbd />}</dd>
          <dt><T id="event-beo.event-beo-section.event-time">Event</T></dt>
          <dd>{formatBusinessTime(summary.startTime)}{summary.endTime && `–${formatBusinessTime(summary.endTime)}`}</dd>
          <dt><T id="event-beo.event-beo-section.breakdown">Breakdown</T></dt>
          <dd>{displayTimeRange(summary.breakdownStart ?? null, summary.breakdownEnd ?? null) || <Tbd />}</dd>
          <dt><T id="event-beo.event-beo-section.crew-arrives">Crew arrives</T></dt>
          <dd>{formatBusinessTime(summary.arrivalTime) || <Tbd />}</dd>
          <dt><T id="event-beo.event-beo-section.servings">Servings</T></dt>
          <dd>{summary.servings ?? <Tbd />}</dd>
          <dt><T id="event-beo.event-beo-section.dress-code">Dress code</T></dt>
          <dd>{summary.dressCode || "—"}</dd>
        </dl>
        {content.event.pointOfContact && (
          <ul className="beo-list">
            <Contact contact={content.event.pointOfContact} hidden={hidden} />
          </ul>
        )}
        {hidden && <p className="muted"><T id="event-beo.event-beo-section.phone-numbers-and-emails-are">Your role can't see phone numbers and emails.</T></p>}
        {content.event.clientContacts.length > 0 && (
          <ul className="beo-list" aria-label="Client contacts">
            {content.event.clientContacts.map((c, i) => (
              <Contact key={`c${i}`} contact={c} hidden={hidden} />
            ))}
          </ul>
        )}
        {content.event.venueContacts.length > 0 && (
          <ul className="beo-list" aria-label="Venue contacts">
            {content.event.venueContacts.map((c, i) => (
              <Contact key={`v${i}`} contact={c} hidden={hidden} />
            ))}
          </ul>
        )}
      </>
    ),
    menu: (
      <>
        {content.foodSetup.leavesKitchenTime && <p><T id="event-beo.event-beo-section.food-leaves-the-kitchen-at" values={{ leavesKitchenTime: formatBusinessTime(content.foodSetup.leavesKitchenTime) }}>{"Food leaves the kitchen at {leavesKitchenTime}."}</T></p>}
        {courseList(false)}
        {content.foodSetup.allergens.length > 0 && (
          <p>
            <strong><T id="event-beo.event-beo-section.allergens">Allergens:</T></strong> {content.foodSetup.allergens.join(", ")}
          </p>
        )}
        {content.foodSetup.dietaryTags.length > 0 && (
          <p>
            <strong><T id="event-beo.event-beo-section.dietary">Dietary:</T></strong> {content.foodSetup.dietaryTags.join(", ")}
          </p>
        )}
      </>
    ),
    // FLOW-491: the Drinks card's packages and their items, once it is in use.
    drinks: content.drinks ? (
      <>
        {content.drinks.packages.map((pack) => (
          <div key={pack.name} data-drink-package={pack.name}>
            <h4>{pack.name}</h4>
            <ol className="beo-list">{pack.items.map((item, i) => <li key={`${item.name}${i}`}>{beoDrinkItemLine(item)}</li>)}</ol>
          </div>
        ))}
        {content.drinks.others.length > 0 && (
          <div data-drink-package="Other drinks">
            <h4><T id="event-beo.event-beo-section.other-drinks">Other drinks</T></h4>
            <ol className="beo-list">{content.drinks.others.map((item, i) => <li key={`${item.name}${i}`}>{beoDrinkItemLine(item)}</li>)}</ol>
          </div>
        )}
      </>
    ) : courseList(true),
    staff: (
      <>
        <p>
          <T id="event-beo.event-beo-section.production-lead">{"Production lead: "}</T>{content.staff.productionLead ?? <Open />}
          {content.staff.assistantLeads.length > 0 && <T id="event-beo.event-beo-section.assistants" values={{ join: content.staff.assistantLeads.join(", ") }}>{" · Assistants: {join}"}</T>}
        </p>
        {content.staff.shifts.map((shift, i) => (
          <div key={`${shift.kind}${i}`}>
            <h4>
              {shift.kindLabel} · {formatBusinessDate(shift.date)} {formatBusinessTime(shift.startTime)}–{formatBusinessTime(shift.endTime)}
            </h4>
            {shift.activities && <p>{shift.activities}</p>}
            <ul className="beo-list">
              {shift.slots.map((slot, j) => (
                <li key={`${slot.label}${j}`} className={slot.assignee ? undefined : "beo-open"}>{staffLine(slot)}</li>
              ))}
            </ul>
          </div>
        ))}
        {content.staff.openSlots > 0 && <p className="beo-open"><T id="event-beo.event-beo-section.open" values={{ openSlots: content.staff.openSlots }}>{"{openSlots} open"}</T></p>}
      </>
    ),
    schedule: <BeoSchedule eventId={event.id} data={data} onChange={beo.replace} />,
    layout: (
      <>
        <BeoAreaList kind="layout" event={event} data={data} areas={content.layout.areas} onChange={beo.replace} />
        {content.layout.loadInNotes && <p><T id="event-beo.event-beo-section.load-in" values={{ loadInNotes: content.layout.loadInNotes }}>{"Load-in: {loadInNotes}"}</T></p>}
        {content.layout.parkingNotes && <p><T id="event-beo.event-beo-section.parking" values={{ parkingNotes: content.layout.parkingNotes }}>{"Parking: {parkingNotes}"}</T></p>}
      </>
    ),
    setup_decor: (
      <>
        <p>{content.setupCleanup.setupDetails || <span className="muted"><T id="event-beo.event-beo-section.no-setup-details-yet">No setup details yet.</T></span>}</p>
        <BeoAreaList kind="setup" event={event} data={data} areas={content.setupCleanup.areas} onChange={beo.replace} />
        <BeoCleanup eventId={event.id} data={data} onChange={beo.replace} />
      </>
    ),
    pull_lists: (
      <>
        {(content.pullLists ?? []).length === 0 && <p className="muted"><T id="event-beo.event-beo-section.no-pull-list-yet">No pull list yet. It is built when the event is booked.</T></p>}
        {(content.pullLists ?? []).map((list) => (
          <div key={list.location} className="table-scroll">
            <h4>{list.location}</h4>
            <table className="beo-pull-table" aria-label={`Pull list: ${list.location}`}>
              <thead>
                <tr>
                  <th><T id="event-beo.event-beo-section.left">Left</T></th>
                  <th><T id="event-beo.event-beo-section.arrived">Arrived</T></th>
                  <th><T id="event-beo.event-beo-section.qty">Qty</T></th>
                  <th><T id="event-beo.event-beo-section.item">Item</T></th>
                  <th><T id="event-beo.event-beo-section.unload">Unload</T></th>
                </tr>
              </thead>
              <tbody>
                {list.lines.map((line, i) => (
                  <tr key={`${line.name}${i}`}>
                    <td>{line.left ? "☑" : "☐"}</td>
                    <td>☐</td>
                    <td>{line.tbd ? <Tbd /> : line.quantity}</td>
                    <td>{line.name}</td>
                    <td>{line.unload || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </>
    ),
    photos: (
      <div className="beo-photos">
        {content.layout.areas.length === 0 && <p className="muted"><T id="event-beo.event-beo-section.no-photos-yet">No photos yet. Add them to the layout areas.</T></p>}
        {content.layout.areas.map((area) => (
          <figure key={area.id}>
            <figcaption>{area.name}</figcaption>
            <AreaPhotos area={area} groups={[...areaPhotoGroups.layout.map((g) => g.group), ANNOTATED_GROUP]} className="beo-photo" />
          </figure>
        ))}
      </div>
    ),
    notes: <p>{content.notes.additionalNotes || <span className="muted"><T id="event-beo.event-beo-section.none">None.</T></span>}</p>,
  };
  // The page grid's block for each part; earlier ids are kept so saved layouts follow.
  const blockIds: Record<BeoPart, string> = {
    header: "header", summary: "summary", menu: "food-setup", drinks: "drinks", staff: "staff", schedule: "timeline",
    layout: "layout", setup_decor: "setup-cleanup", pull_lists: "equipment", photos: "photos", notes: "notes",
  };

  return (
    <Section
      title={<T id="event-beo.event-beo-section.banquet-event-order">Banquet event order</T>}
      action={
        <span className="page-actions">
          {data.status && <span className={`badge ${data.status === "approved" ? "success" : "neutral"}`}><LabelT id="labels.beo-status" value={data.status}>{beoStatusLabels[data.status]}</LabelT></span>}
          {!standalone && data.id && (
            <Button variant="outline" asChild>
              <Link to={`/events/${event.id}/beo/${data.id}`}><T id="event-beo.event-beo-section.open-beo-page">Open BEO page</T></Link>
            </Button>
          )}
          {/* FLOW-604: Print on the BEO page only, not on the event's BEO card. */}
          {standalone && <BeoPrintButton printer={printer} />}
          {standalone && printer.printout}
          {/* FLOW-402: the print layout as a PDF, or the BEO as Word. */}
          <BeoDownloadMenu view={data} />
          {/* FLOW-338: a Word or PDF BEO into this event's BEO. */}
          {data.canEdit && <ImportBeoButton event={event} onImported={() => beo.reload()} />}
          {!data.exists && data.canEdit && (
            <Button onClick={() => void run(() => beoApi.generate(event.id))}><T id="event-beo.event-beo-section.generate-beo">Generate BEO</T></Button>
          )}
          {data.canRequestApproval && !data.canApprove && (
            <Button variant="outline" onClick={() => void run(() => beoApi.requestApproval(event.id))}>
              <Send size={14} />
              <T id="event-beo.event-beo-section.request-approval">Request approval</T>
            </Button>
          )}
          {data.exists && data.status !== "approved" && data.canApprove && (
            <Button onClick={() => void run(() => beoApi.approve(event.id))}>
              <Check size={14} />
              <T id="event-beo.event-beo-section.approve">Approve</T>
            </Button>
          )}
        </span>
      }
    >
      <ErrorText message={error} />
      <PageGrid pageKey="events.beo" blockIds={["status", "header", "summary", "food-setup", "drinks", "staff", "timeline", "layout", "setup-cleanup", "equipment", "photos", "notes", "edit-notes", "changes"]}>
      <Block id="status" name="BEO status" h={4}>
      <OfflineStatus eventId={event.id} />
      {!data.exists && <p className="muted"><T id="event-beo.event-beo-section.this-is-a-preview-generate">This is a preview. Generate the BEO to start working on it.</T></p>}
      {data.approvedAt && (
        <p className="muted">
          <T id="event-beo.event-beo-section.approved" values={{ when: when(data.approvedAt) }}>{"Approved {when}"}</T>
          {data.approvedBy && <T id="event-beo.event-beo-section.by" values={{ name: data.approvedBy.name }}>{" by {name}"}</T>}.
        </p>
      )}
      {/* FLOW-337: the proposal it was generated from. */}
      {data.source && (
        <p className="muted">
          <T id="event-beo.event-beo-section.from-proposal" values={{ title: data.source.title, version: data.source.version ?? "–" }}>{"From proposal: {title} v{version}"}</T>
        </p>
      )}
      </Block>
      {shownBeoParts(content).map((key) => <Block key={key} id={blockIds[key]} name={beoPartLabels[key]} h={12}>{part(key, bodies[key])}</Block>)}
      <Block id="edit-notes" name="Edit BEO notes" h={8}>
      {data.exists && data.canEdit && (
        <div className="beo-edit">
          {notes ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(() =>
                  beoApi.saveNotes(event.id, {
                    setupDetails: notes.setup,
                    transportationNotes: notes.transportation,
                    additionalNotes: notes.extra,
                    components: notes.components,
                    setupStart: notes.setupStart || null,
                    setupEnd: notes.setupEnd || null,
                    breakdownStart: notes.breakdownStart || null,
                    breakdownEnd: notes.breakdownEnd || null,
                    guestCount: notes.guests.trim() === "" ? null : Number(notes.guests),
                  }),
                );
              }}
            >
              {/* FLOW-395: the event's guest count; saving updates the Events record. */}
              <label className="form-field">
                <span><T id="event-beo.event-beo-section.guests-field">Guests</T></span>
                <input type="number" min={0} max={100000} step={1} value={notes.guests}
                  onChange={(e) => setNotes({ ...notes, guests: e.target.value })} />
              </label>
              {/* FLOW-361: the Event summary's Components and Set Up / Breakdown times. */}
              <label className="form-field">
                <span><T id="event-beo.event-beo-section.components-field">Components</T></span>
                <input value={notes.components} maxLength={500} placeholder={componentsPlaceholder}
                  data-copy-id="event-beo.event-beo-section.components.placeholder"
                  onChange={(e) => setNotes({ ...notes, components: e.target.value })} />
              </label>
              <div className="form-grid">
                {([
                  ["setupStart", "Set up from", <T key="a" id="event-beo.event-beo-section.set-up-from">Set up from</T>],
                  ["setupEnd", "Set up to", <T key="b" id="event-beo.event-beo-section.set-up-to">Set up to</T>],
                  ["breakdownStart", "Breakdown from", <T key="c" id="event-beo.event-beo-section.breakdown-from">Breakdown from</T>],
                  ["breakdownEnd", "Breakdown to", <T key="d" id="event-beo.event-beo-section.breakdown-to">Breakdown to</T>],
                ] as const).map(([key, name, label]) => (
                  <label className="form-field" key={key}>
                    <span>{label}</span>
                    <TimeInput aria-label={name} value={notes[key]} onChange={(e) => setNotes({ ...notes, [key]: e.target.value })} />
                  </label>
                ))}
              </div>
              <label className="form-field">
                <span><T id="event-beo.event-beo-section.setup-details">Setup details</T></span>
                <textarea value={notes.setup} onChange={(e) => setNotes({ ...notes, setup: e.target.value })} />
              </label>
              {/* FLOW-678: the BEO's own; a new BEO starts empty. */}
              <label className="form-field">
                <span><T id="event-beo.event-beo-section.transportation-notes">Transportation notes</T></span>
                <textarea maxLength={5000} value={notes.transportation} onChange={(e) => setNotes({ ...notes, transportation: e.target.value })} />
              </label>
              <label className="form-field">
                <span><T id="event-beo.event-beo-section.additional-notes">Additional notes</T></span>
                <textarea value={notes.extra} onChange={(e) => setNotes({ ...notes, extra: e.target.value })} />
              </label>
              <Button type="submit"><T id="event-beo.event-beo-section.save">Save</T></Button>
              <Button type="button" variant="ghost" onClick={() => setNotes(null)}>
                <T id="event-beo.event-beo-section.cancel">Cancel</T>
              </Button>
            </form>
          ) : (
            <Button
              variant="outline"
              onClick={() =>
                setNotes({
                  setup: content.setupCleanup.setupDetails,
                  transportation: content.setupCleanup.transportationNotes,
                  extra: content.notes.additionalNotes,
                  components: content.summary.components ?? "",
                  setupStart: content.summary.setupStart ?? "",
                  setupEnd: content.summary.setupEnd ?? "",
                  breakdownStart: content.summary.breakdownStart ?? "",
                  breakdownEnd: content.summary.breakdownEnd ?? "",
                  guests: summary.guestCount == null ? "" : String(summary.guestCount),
                })
              }
            >
              <T id="event-beo.event-beo-section.edit-summary-setup-and-notes">Edit summary times, setup details and notes</T>
            </Button>
          )}
        </div>
      )}
      </Block>
      <Block id="changes" name="BEO changes" h={10}>
      {data.changes.length > 0 && (
        <div className="beo-log">
          <h3><T id="event-beo.event-beo-section.changes-after-approval">Changes after approval</T></h3>
          <ul className="beo-list">
            {data.changes.map((change) => (
              <li key={change.id} data-marked={change.marked || undefined}>
                <strong>{change.fieldLabel}</strong>: {change.from || <T id="event-beo.event-beo-section.empty">(empty)</T>} → {change.to || <T id="event-beo.event-beo-section.empty">(empty)</T>}
                <small>
                  {change.changedBy?.name ?? <T id="event-beo.event-beo-section.someone">Someone</T>} · {when(change.changedAt)}
                </small>
              </li>
            ))}
          </ul>
        </div>
      )}
      </Block>
      </PageGrid>
    </Section>
  );
}

// The BEO editor, /events/<event id>/beo/<beo id>/edit (FLOW-612): the BEO
// page's Open BEO editor lands here. A structured BEO opens FLOW-615's editor;
// a classic or imported one its parts, as before. Time here is credited to the
// BEO as BEO editing (FLOW-221). The beo id in the address must belong to the event.
export function EventBeoEditorPage() {
  const { id = "", beoId = "" } = useParams();
  const event = useResource(["beo-page-event", id], async () => {
    try {
      return await eventsApi.get(id);
    } catch (error) {
      // With no signal, the event saved with the offline BEO (FLOW-150).
      const saved = isNetworkError(error) ? await cachedBeo(id) : undefined;
      if (!saved) throw error;
      return saved.event;
    }
  });
  const beo = useResource(["event-beo", id], () => beoApi.get(id));
  // FLOW-847: on a phone the structured editor's own header names the BEO,
  // and the top bar's back arrow leads back to it.
  const phone = usePhone();
  const back = (
    <TrailBackLink to={`/events/${id}/beo/${beoId}`}>
      <T id="event-beo.event-beo-page.back-to-beo">← Back to BEO</T>
    </TrailBackLink>
  );
  if (event.error || beo.error)
    return (
      <>
        {back}
        <ErrorText message={(event.error ?? beo.error)!} />
      </>
    );
  if (!event.data || !beo.data) return <LoadingSkeleton />;
  if (beo.data.id !== beoId.toLowerCase())
    return (
      <>
        {back}
        <ErrorText message="BEO not found." />
      </>
    );
  const phoneEditor = phone && beo.data.structured;
  return (
    <>
      {!phoneEditor && back}
      {!phoneEditor && <PageHeader pageKey="events.beo" title={event.data.title} />}
      <EventBeoSection event={event.data} standalone />
    </>
  );
}
