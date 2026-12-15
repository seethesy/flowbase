import { TrailBackLink } from "../../app/navigation-trail";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";
import { Link, useParams } from "react-router-dom";
import { useResource } from "../../app/useResource";
import { Button, LoadingSkeleton } from "../../components/shared";
import { cachedBeo, cachedBeos } from "../../offline/db";
import { EventBeoSection } from "./event-beo";

// What Flowbase shows with no signal (ADR-18): the approved BEOs saved on
// this device, read-only. These screens sit outside the app shell, which needs the
// network. They open straight from the saved copy.

const when = formatBusinessDateTime;

export function OfflineBeoList() {
  const saved = useResource(["offline-beos"], cachedBeos);
  const count = saved.data?.length ?? 0;
  // The app's own type, spacing and cards, with a Reload button for
  // when the signal comes back.
  return (
    <main className="offline-page">
      <div className="page-heading offline-heading">
        <div>
          <h1>BEOs available offline</h1>
          <p className="muted">You're working offline. These BEOs are read-only copies saved on this device.</p>
        </div>
        <Button variant="outline" onClick={() => window.location.reload()}>Reload</Button>
      </div>
      <section className="panel">
        {!saved.data ? (
          <LoadingSkeleton />
        ) : count === 0 ? (
          <p>
            No BEOs are saved on this device. Open Flowbase with a connection before your event to save your BEOs.
          </p>
        ) : (
          <>
            <h2>{count === 1 ? "1 BEO saved on this device" : `${count} BEOs saved on this device`}</h2>
            <ul className="beo-list offline-beo-list">
              {saved.data.map((row) => (
                <li key={row.eventId}>
                  <Link to={`/offline/events/${row.eventId}`}>{row.event.title}</Link>
                  <small className="muted">
                    {formatBusinessDate(row.event.date)} · last synced {when(row.syncedAt)}
                  </small>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </main>
  );
}

export function OfflineBeoPage() {
  const { id = "" } = useParams();
  const saved = useResource(["offline-beo", id], () => cachedBeo(id));
  if (!saved.data && saved.loading) return <LoadingSkeleton />;
  return (
    <main className="offline-page">
      <TrailBackLink to="/offline">
        ← BEOs available offline
      </TrailBackLink>
      {saved.data ? (
        <>
          <div className="record-heading">
            <h1>{saved.data.event.title}</h1>
          </div>
          <EventBeoSection event={saved.data.event} standalone offline />
        </>
      ) : (
        <p role="alert">This BEO isn't saved on this device.</p>
      )}
    </main>
  );
}
