import { lazy, Suspense, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { pageReady, revealWhenReady } from "../../app/page-transition";
import { setOpenEvent, useOpenEventId } from "./open-event";

const EventPagesData = lazy(() => import("./event-pages-data").then((module) => ({ default: module.EventPagesData })));

// How long an event stays loaded once the person has gone to other pages.
export const KEEP_AWAY_MS = 10 * 60_000;

// An event's page and its Operations page load together and stay loaded, so
// going from one to the other shows it at once. The page that was opened draws
// first; then this loads the code and the data of the other, out of sight, and
// goes on watching both, so a change by anyone reaches them as it reaches an open
// page. Opening another event puts that one in its place.
export function LoadedEventPages({ preload }: { preload: () => void }) {
  const id = useOpenEventId();
  const { pathname } = useLocation();
  const [ready, setReady] = useState<string | null>(null);
  const away = id !== null && pathname !== `/events/${id}` && !pathname.startsWith(`/events/${id}/`);
  useEffect(() => {
    setReady(null);
    if (!id) return;
    return revealWhenReady(pageReady, () => {
      setReady(id);
      preload();
    }, Infinity);
  }, [id, preload]);
  useEffect(() => {
    if (!away) return;
    const timer = setTimeout(() => setOpenEvent(null), KEEP_AWAY_MS);
    return () => clearTimeout(timer);
  }, [away]);
  if (!id || ready !== id) return null;
  return <Suspense fallback={null}><EventPagesData key={id} eventId={id} /></Suspense>;
}
