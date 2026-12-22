import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { FlowEvent } from "../../../shared/core-records";
import type { BeoView } from "../../../shared/beo";
import { T } from "../../app/copy";
import { TrailBackLink } from "../../app/navigation-trail";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, PageHeader, Section } from "../../components/shared";
import { usePhone } from "../../components/shared/use-phone";
import { cachedBeo, isNetworkError } from "../../offline/db";
import { beoApi } from "../../services/beo";
import { eventsApi } from "../../services/core";
import { ImportBeoButton } from "./import-beo";
import { StructuredBeoEditor } from "./structured-beo-editor";
import "./event-beo.css";

// The event's BEO on its Operations page as a summary tile: its
// guests and where it came from, with Open BEO; the document itself is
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
              <Link to={`/events/${event.id}/beo/${data.id}`} data-usage="beo.open"><T id="event-beo.event-beo-tile.open-beo">Open BEO</T></Link>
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
          {data.source?.version != null && <span><T id="event-beo.event-beo-tile.version" values={{ version: data.source.version }}>{"From proposal v{version}"}</T></span>}
          {guests != null && <span><T id="event-beo.event-beo-tile.guests" values={{ count: guests }}>{"{count} guests"}</T></span>}
        </p>
      ) : (
        <p className="muted"><T id="event-beo.event-beo-tile.none-yet">None yet</T></p>
      )}
    </Section>
  );
}

// The BEO editor, /events/<event id>/beo/<beo id>/edit: the BEO page's Edit
// lands here, whatever the BEO was made from. Time here is credited to the BEO
// as BEO editing. The beo id in the address must belong to the event.
export function EventBeoEditorPage() {
  const { id = "", beoId = "" } = useParams();
  const event = useResource(["beo-page-event", id], async () => {
    try {
      return await eventsApi.get(id);
    } catch (error) {
      // With no signal, the event saved with the offline BEO.
      const saved = isNetworkError(error) ? await cachedBeo(id) : undefined;
      if (!saved) throw error;
      return saved.event;
    }
  });
  const beo = useResource(["event-beo", id], () => beoApi.get(id));
  // On a phone the editor's own header names the BEO, and the top bar's back
  // arrow leads back to it.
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
  return (
    <>
      {!phone && back}
      {!phone && <PageHeader pageKey="events.beo" title={event.data.title} />}
      <StructuredBeoEditor event={event.data} view={beo.data} onView={beo.replace} />
    </>
  );
}
