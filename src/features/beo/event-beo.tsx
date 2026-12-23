import { useParams } from "react-router-dom";
import { T } from "../../app/copy";
import { TrailBackLink } from "../../app/navigation-trail";
import { useResource } from "../../app/useResource";
import { ErrorText, LoadingSkeleton, PageHeader } from "../../components/shared";
import { usePhone } from "../../components/shared/use-phone";
import { cachedBeo, isNetworkError } from "../../offline/db";
import { beoApi } from "../../services/beo";
import { eventsApi } from "../../services/core";
import { StructuredBeoEditor } from "./structured-beo-editor";
import "./event-beo.css";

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
