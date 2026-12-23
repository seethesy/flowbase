import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "./styles/globals.css";
import { App } from "./app/App";
import { ErrorBoundary } from "@sentry/react";
import { initializeObservability } from "./observability";
import { registerSW } from "virtual:pwa-register";
import { startAppUpdates } from "./app/appUpdate";
import { startAppearance } from "./app/appearance";
import { dismissSplash } from "./app/entrance";
import { startRefetchDiagnostic } from "./app/refetch-causes";
import { queryClient } from "./app/queryClient";
import { startSoundCues } from "./app/sound-cues";
import "./app/sound-setting";
initializeObservability();
// The refetch log, when this browser has it switched on (src/app/refetch-causes.ts).
startRefetchDiagnostic(queryClient);
// Light, Dark or Match my device; public/theme.js painted it first.
startAppearance();
// The app's soft sounds (the person's sound switches are read from this browser first).
startSoundCues(queryClient);
// Offline BEO service worker and new-version updates.
startAppUpdates(registerSW);
// Nothing covers the message: not the first-load dark screen.
function Crashed() {
  React.useEffect(() => dismissSplash(), []);
  return <p role="alert">Unable to display this page. Please refresh to retry.</p>;
}
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary fallback={<Crashed />}>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
