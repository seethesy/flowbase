import * as Sentry from "@sentry/react";
import { APP_VERSION } from "../shared/version";

export function initializeObservability() {
  if (!import.meta.env.VITE_SENTRY_DSN) return;
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    release: APP_VERSION,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      stackFrameVariables: false,
    },
    tracesSampleRate: 0,
    beforeSend(event) {
      delete event.request;
      delete event.user;
      return event;
    },
  });
}

// A warning from a diagnostic the developer switched on (e.g. the refetch log),
// sent to error tracking with the few plain values it names.
export function reportDiagnostic(message: string, extra: Record<string, string>) {
  Sentry.captureMessage(message, { level: "warning", extra });
}
