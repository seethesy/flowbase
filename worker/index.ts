import * as Sentry from "@sentry/cloudflare";
import { createApp } from "./app";
import { checkDatabase, checkJobs } from "./health";
import { withDb } from "./db/client";
import {
  createConnectionCheck,
  listConnectionChecks,
} from "./db/connection-checks";
import type { Bindings } from "./bindings";
import { createJobRegistry, runScheduledJobs } from "./jobs/cron";
import { APP_VERSION } from "../shared/version";
import { withFileStorage } from "./attachments/s3";

const app = createApp({
  checkDatabase,
  checkJobs,
  dbCheck: {
    list: (env) => withDb(env, (db) => listConnectionChecks(db)),
    create: (env, note) => withDb(env, (db) => createConnectionCheck(db, note)),
  },
  captureError: (error, requestId) => {
    Sentry.captureException(error, { tags: { requestId } });
  },
  withDb,
});
const jobRegistry = createJobRegistry();
export default Sentry.withSentry(
  (env: Bindings) => ({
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
    beforeSend(event) {
      delete event.request;
      delete event.user;
      return event;
    },
  }),
  {
    fetch: (
      request: Request,
      env: Bindings,
      ctx: Parameters<typeof app.fetch>[2],
    ) => app.fetch(request, withFileStorage(env), ctx),
    // Each tick's work follows its scheduled time.
    scheduled: async (controller: { scheduledTime: number }, env: Bindings) => {
      await runScheduledJobs(withFileStorage(env), jobRegistry, { scheduledTime: controller.scheduledTime });
    },
  },
);
