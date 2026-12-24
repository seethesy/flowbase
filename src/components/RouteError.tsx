import { useEffect, useState } from "react";
import { useRouteError } from "react-router-dom";
import { T } from "../app/copy";
import { isChunkLoadError, reloadForStaleChunk } from "../app/appUpdate";
import { dismissSplash } from "../app/entrance";
import { usageErrorShown } from "../app/usage";

// A screen that failed to load. A screen chunk removed by a deploy
// reloads the app once, which loads the new version; anything else shows a
// plain message instead of a broken screen.
export function RouteError() {
  const error = useRouteError();
  const [reloading] = useState(() => isChunkLoadError(error) && reloadForStaleChunk());
  useEffect(() => {
    if (reloading) return;
    console.error(error);
    usageErrorShown("page");
  }, [error, reloading]);
  // Nothing covers the message: not the first-load dark screen.
  useEffect(() => dismissSplash(), []);
  if (reloading) {
    return <p role="status"><T id="app-update.route-error.loading-new-version">{"Loading the new version of {crmName}…"}</T></p>;
  }
  return (
    <p role="alert">
      <T id="app-update.route-error.unable-to-display">Unable to display this page. Please refresh to retry.</T>
    </p>
  );
}
