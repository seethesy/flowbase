import * as Sentry from "@sentry/cloudflare";
import { ManyFileLinksError } from "./attachments/link-count";
import type { Bindings } from "./bindings";
import { BusyRequestError } from "./db/statement-count";
import { errorFields, reportableError } from "./errors";
import { APP_VERSION } from "../shared/version";

// Errors sent to Sentry: when SENTRY_DSN is set, and never with a request, a
// person or the values a database error carries.
export const sentryOptions = (env: Bindings) => ({
  dsn: env.SENTRY_DSN,
  enabled: Boolean(env.SENTRY_DSN),
  release: env.APP_VERSION ?? APP_VERSION,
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
  beforeSend(event: Sentry.ErrorEvent, hint: Sentry.EventHint) {
    delete event.request;
    delete event.user;
    // An error the SDK caught by itself, which nothing here described.
    const { source, error } = errorFields(hint.originalException);
    if (source === "database") {
      delete event.message;
      delete event.extra;
      event.exception = { values: [{ type: "DatabaseError", value: error }] };
    }
    return event;
  },
});

export function captureError(error: unknown, requestId: string) {
  // Each route that asks the database too often, or signs too many file links, is
  // a problem of its own.
  const fingerprint = error instanceof BusyRequestError ? ["busy-request", error.route]
    : error instanceof ManyFileLinksError ? ["many-file-links", error.method, error.route] : undefined;
  Sentry.captureException(reportableError(error), { tags: { requestId }, fingerprint });
}
