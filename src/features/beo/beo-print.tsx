import { useState, type ReactNode } from "react";
import { formatBusinessDate, formatBusinessDateTime, formatBusinessTime } from "../../../shared/time";
import { useParams } from "react-router-dom";
import {
  ANNOTATED_GROUP,
  areaPhotoGroups,
  beoPartLabels,
  beoStatusLabels,
  beoDrinkCourses,
  beoDrinkItemLine,
  isDrinkCourse,
  displayTimeRange,
  shownBeoParts,
  staffLine,
  type BeoContact,
  type BeoPart,
  type BeoView,
} from "../../../shared/beo";
import { box, contactLine, marks, qty } from "./beo-print-text";
import { BeoDownloadMenu } from "./beo-download";
import { useResource } from "../../app/useResource";
import { Button, LoadingSkeleton, ErrorText } from "../../components/shared";
import { PrintLayout } from "../../components/print/PrintLayout";
import { PrintBusy, usePdfPrint, usePrintDocument } from "../../components/print/print-document";
import { Printer } from "lucide-react";
import { beoApi } from "../../services/beo";
import { T } from "../../app/copy";
import "./structured-beo.css";
import { AreaPhotos } from "./beo-photos";
import "./beo-print.css";

// The printable BEO (ADR-17): generated in the browser from the viewer's
// own role-filtered projection, so a part-time user's printout never
// holds client or venue contact details. The parts print in the order of
// beoParts; the footer shows the BEO status and when it was printed,
// so an outdated printout can be recognised.

function Contact({ contact, hidden }: { contact: BeoContact; hidden: boolean }) {
  return <li>{contactLine(contact, hidden)}</li>;
}

// The printable BEO in the team's sample layout: Event summary, Menu,
// Drinks, Staff, Schedule (the short list, then the Time / Event / Details
// table), Layout, Setup/Decor list, the pull lists by location (Left / Arrived /
// Qty / Item / Unload) and Photos of space.
export function BeoPrint() {
  const { id = "" } = useParams();
  const beo = useResource(["event-beo", id], () => beoApi.get(id));
  // Taken when the page opens, which is when the printout is made.
  const [printedAt] = useState(() => formatBusinessDateTime(new Date()));
  if (beo.error) return <ErrorText message={beo.error} />;
  if (!beo.data) return <LoadingSkeleton />;
  // A structured BEO prints from its saved PDF.
  if (beo.data.structured)
    return (
      <main className="offline-page">
        {beo.data.savedPdf?.url ? (
          <>
            <p><a href={beo.data.savedPdf.url}><T id="beo-print.structured.open-pdf">Open the saved PDF to print it</T></a></p>
            <iframe title="Saved BEO PDF" src={beo.data.savedPdf.url} className="beo-print-pdf" />
          </>
        ) : <p><T id="beo-print.structured.no-pdf">This BEO hasn't been saved as a PDF yet. Open the BEO editor and save it.</T></p>}
      </main>
    );
  // Download (PDF of this layout, or Word) beside Print.
  return <BeoPrintDocument view={beo.data} printedAt={printedAt} toolbar={<BeoDownloadMenu view={beo.data} />} />;
}

// The printout itself, also drawn off-screen for the PDF download.
export function BeoPrintDocument({ view, printedAt, toolbar }: { view: BeoView; printedAt: string; toolbar?: ReactNode }) {
  const { content, status } = view;
  const hidden = content.event.contactHidden;
  const summary = content.summary;
  const courses = content.foodSetup.courses.filter((course) => !isDrinkCourse(course.course));
  const drinks = beoDrinkCourses(content);
  const transportation = (summary.transportation ?? []).join(" & ") || content.setupCleanup.transportationNotes;
  const courseList = (list: typeof courses, empty: string) => (
    <>
      {list.length === 0 && <p>{empty}</p>}
      {list.map((course) => (
        <div key={course.course}>
          <h3>{course.course}</h3>
          <ol>
            {course.lines.map((line, i) => (
              <li key={`${line.name}${i}`}>
                {line.name}
                {!line.tbd && line.quantity !== null ? ` × ${line.quantity}` : ""}
                {marks(line) && ` - ${marks(line)}`}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </>
  );
  const entries = content.timeline.flatMap((day) =>
    day.entries.map((entry) => ({ ...entry, date: day.date, isEventDay: day.isEventDay })),
  );
  const sections: Record<BeoPart, ReactNode> = {
    header: null,
    summary: (
      <>
        <table className="print-table">
          <tbody>
            <tr><th>Client Name</th><td>{content.event.client || "—"}</td></tr>
            <tr><th>Date</th><td>{formatBusinessDate(summary.date)}</td></tr>
            <tr><th>Address</th><td>{[content.event.venue, content.event.address].filter(Boolean).join(" · ") || "—"}</td></tr>
            <tr><th># of Guests</th><td>{summary.guestCount ?? "TBD"}</td></tr>
            <tr><th>Event Type</th><td>{[summary.eventType, summary.serviceType, summary.foodServiceStyle].filter(Boolean).join(" · ") || "—"}</td></tr>
            <tr><th>Components</th><td>{summary.components || "—"}</td></tr>
            <tr><th>Transportation</th><td>{transportation || "—"}</td></tr>
            <tr><th>Crew arrives</th><td>{formatBusinessTime(summary.arrivalTime) || "TBD"}</td></tr>
            <tr><th>Dress code</th><td>{summary.dressCode || "—"}</td></tr>
          </tbody>
        </table>
        <h3>Duration</h3>
        <ul className="beo-print-checklist">
          <li><strong>{displayTimeRange(summary.setupStart ?? null, summary.setupEnd ?? null) || "TBD"}</strong> Set Up</li>
          <li><strong>{formatBusinessTime(summary.startTime)}{summary.endTime ? `–${formatBusinessTime(summary.endTime)}` : ""}</strong> Event</li>
          <li><strong>{displayTimeRange(summary.breakdownStart ?? null, summary.breakdownEnd ?? null) || "TBD"}</strong> Breakdown</li>
        </ul>
        {(content.event.pointOfContact || content.event.clientContacts.length > 0 || content.event.venueContacts.length > 0) && (
          <>
            <h3>Contacts</h3>
            <ul>
              {content.event.pointOfContact && <Contact contact={content.event.pointOfContact} hidden={hidden} />}
              {content.event.clientContacts.map((c, i) => <Contact key={`c${i}`} contact={c} hidden={hidden} />)}
              {content.event.venueContacts.map((c, i) => <Contact key={`v${i}`} contact={c} hidden={hidden} />)}
            </ul>
            {hidden && <p>Your role can't see phone numbers and emails.</p>}
          </>
        )}
      </>
    ),
    menu: (
      <>
        {content.foodSetup.leavesKitchenTime && <p>Food leaves the kitchen at {formatBusinessTime(content.foodSetup.leavesKitchenTime)}.</p>}
        {courseList(courses, "No dishes yet.")}
      </>
    ),
    // The Drinks card's packages and their items, once it is in use.
    drinks: content.drinks ? (
      <>
        {content.drinks.packages.map((pack) => (
          <div key={pack.name} data-drink-package={pack.name}>
            <h3>{pack.name}</h3>
            <ol>{pack.items.map((item, i) => <li key={`${item.name}${i}`}>{beoDrinkItemLine(item)}</li>)}</ol>
          </div>
        ))}
        {content.drinks.others.length > 0 && (
          <div data-drink-package="Other drinks">
            <h3>Other drinks</h3>
            <ol>{content.drinks.others.map((item, i) => <li key={`${item.name}${i}`}>{beoDrinkItemLine(item)}</li>)}</ol>
          </div>
        )}
      </>
    ) : courseList(drinks, "No drinks yet."),
    staff: (
      <>
        <p>
          Captain: {content.staff.productionLead ?? "OPEN"}
          {content.staff.assistantLeads.length > 0 && ` · Assistants: ${content.staff.assistantLeads.join(", ")}`}
        </p>
        {content.staff.shifts.map((shift, i) => (
          <div key={`${shift.kind}${i}`}>
            <h3>
              {shift.kindLabel} · {formatBusinessDate(shift.date)} {formatBusinessTime(shift.startTime)}–{formatBusinessTime(shift.endTime)}
            </h3>
            {shift.activities && <p>{shift.activities}</p>}
            <ul className="beo-print-checklist">
              {shift.slots.map((slot, j) => <li key={`${slot.label}${j}`}>{staffLine(slot)}</li>)}
            </ul>
          </div>
        ))}
      </>
    ),
    schedule: (
      <>
        <h3>Schedule (list)</h3>
        <ul className="beo-print-checklist" data-testid="beo-schedule-list">
          {content.timeline.flatMap((day) => [
            ...day.shifts.map((shift, i) => (
              <li key={`${day.date}s${i}`}>
                {!day.isEventDay && `${formatBusinessDate(day.date)} `}{formatBusinessTime(shift.startTime)}–{formatBusinessTime(shift.endTime)} {shift.kindLabel}
                {shift.activities && `: ${shift.activities}`}
              </li>
            )),
            ...day.entries.map((entry, i) => (
              <li key={`${day.date}e${i}`}>
                {!day.isEventDay && `${formatBusinessDate(day.date)} `}{formatBusinessTime(entry.startTime)}{entry.endTime ? `–${formatBusinessTime(entry.endTime)}` : ""} {entry.activity}
              </li>
            )),
          ])}
        </ul>
        <h3>Schedule (table)</h3>
        <table className="print-table beo-print-grid" data-testid="beo-schedule-table">
          <thead>
            <tr><th>TIME</th><th>EVENT</th><th>DETAILS</th></tr>
          </thead>
          <tbody>
            {entries.map((entry, i) => (
              <tr key={i}>
                <td>{!entry.isEventDay && `${formatBusinessDate(entry.date)} `}{formatBusinessTime(entry.startTime)}{entry.endTime ? `–${formatBusinessTime(entry.endTime)}` : ""}</td>
                <td>{entry.activity}</td>
                <td>{[entry.who, entry.where].filter(Boolean).join(" · ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {content.runOfShow.enabled && content.runOfShow.rows.length > 0 && (
          <>
            <h3>Run of show</h3>
            <table className="print-table beo-print-grid">
              <thead>
                <tr><th>Time</th><th>Cue</th><th>Owner</th><th>Notes</th></tr>
              </thead>
              <tbody>
                {content.runOfShow.rows.map((row, i) => (
                  <tr key={i}><td>{formatBusinessTime(row.time)}</td><td>{row.cue}</td><td>{row.owner}</td><td>{row.notes}</td></tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </>
    ),
    layout: (
      <>
        {content.layout.areas.map((area) => (
          <div key={area.id} className="beo-print-area">
            <h3>{area.name}</h3>
            {area.notes && <p>{area.notes}</p>}
            <AreaPhotos area={area} groups={[ANNOTATED_GROUP]} />
          </div>
        ))}
        {content.layout.loadInNotes && <p>Load-in: {content.layout.loadInNotes}</p>}
        {content.layout.parkingNotes && <p>Parking: {content.layout.parkingNotes}</p>}
      </>
    ),
    setup_decor: (
      <>
        {content.setupCleanup.setupDetails && <p>{content.setupCleanup.setupDetails}</p>}
        {content.setupCleanup.areas.length > 0 && (
          <table className="print-table beo-print-grid">
            <thead>
              <tr><th>Item</th><th>Photo</th></tr>
            </thead>
            <tbody>
              {content.setupCleanup.areas.map((area) => (
                <tr key={area.id}>
                  <td><strong>{area.name}</strong>{area.notes && <p>{area.notes}</p>}</td>
                  <td><AreaPhotos area={area} groups={areaPhotoGroups.setup.map((g) => g.group)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {content.setupCleanup.cleanup.map((group) => (
          <div key={group.section}>
            <h3>{group.section}</h3>
            <ul className="beo-print-checklist">
              {group.items.map((item) => <li key={item.id}>☐ {item.label}</li>)}
            </ul>
          </div>
        ))}
      </>
    ),
    pull_lists: (
      <>
        {(content.pullLists ?? []).length === 0 && <p>No pull list yet.</p>}
        {(content.pullLists ?? []).map((list) => (
          <div key={list.location} className="beo-print-area">
            <h3>Inventory - {list.location}</h3>
            <table className="print-table beo-print-grid" data-testid="beo-pull-list">
              <thead>
                <tr><th>Left</th><th>Arrived</th><th>Qty</th><th>Item</th><th>Unload</th></tr>
              </thead>
              <tbody>
                {list.lines.map((line, i) => (
                  <tr key={`${line.name}${i}`}>
                    <td>{box(line.left)}</td>
                    <td>{box(false)}</td>
                    <td>{qty(line.quantity, line.tbd)}</td>
                    <td>{line.name}</td>
                    <td>{line.unload}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </>
    ),
    photos: (
      <>
        {content.layout.areas.map((area) => (
          <div key={area.id} className="beo-print-area">
            <h3>{area.name}</h3>
            <AreaPhotos area={area} groups={areaPhotoGroups.layout.map((g) => g.group)} />
          </div>
        ))}
        {content.layout.areas.length === 0 && <p>No photos yet.</p>}
      </>
    ),
    notes: <p>{content.notes.additionalNotes || "None."}</p>,
  };
  return (
    // The company header prints on page 1 only; the footer repeats.
    <PrintLayout
      headerOnce
      title={`BEO ${content.event.title}`}
      subtitle={formatBusinessDate(content.header.eventDate)}
      toolbar={toolbar}
      footer={
        <p data-testid="beo-print-footer">
          BEO status: {status ? beoStatusLabels[status] : "Not generated (preview)"} · Printed at {printedAt}
        </p>
      }
    >
      {shownBeoParts(content).filter((part) => part !== "header").map((part) => (
        <section className="print-section beo-print-section" key={part} data-section={part}>
          <h2>{beoPartLabels[part].toUpperCase()}</h2>
          {sections[part]}
        </section>
      ))}
    </PrintLayout>
  );
}

// Print on the BEO page: the print dialog opens over the page. A
// structured BEO prints its saved PDF; an older one draws the print view
// beside the app and prints that. Render `printout` anywhere on the page and
// `error` where the page shows its errors.
export function useBeoPrint(view: BeoView | null | undefined) {
  const printer = usePrintDocument();
  const pdf = usePdfPrint();
  const [printedAt, setPrintedAt] = useState("");
  const print = () => {
    if (!view) return;
    if (view.structured) {
      if (view.savedPdf?.url) void pdf.print(view.savedPdf.url);
      else pdf.setError("This BEO hasn't been saved as a PDF yet. Open the BEO editor and save it.");
      return;
    }
    // The footer says when it was printed.
    setPrintedAt(formatBusinessDateTime(new Date()));
    printer.print();
  };
  return {
    print,
    busy: pdf.busy,
    error: pdf.error,
    printout: view && !view.structured ? printer.portal(() => <BeoPrintDocument view={view} printedAt={printedAt} />, "beo-print-portal") : null,
  };
}

export function BeoPrintButton({ printer }: { printer: ReturnType<typeof useBeoPrint> }) {
  return (
    <Button variant="outline" disabled={printer.busy} aria-busy={printer.busy || undefined} onClick={printer.print}>
      {printer.busy ? <PrintBusy /> : <Printer size={14} aria-hidden />}
      <T id="event-beo.event-beo-section.print">Print</T>
    </Button>
  );
}
