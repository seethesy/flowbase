import * as Sentry from "@sentry/cloudflare";
import { createApp } from "./app";
import { checkDatabase, checkJobs } from "./health";
import { withDb } from "./db/client";
import type { Bindings } from "./bindings";
import { createJobRegistry, runScheduledJobs } from "./jobs/cron";
import { captureError, sentryOptions } from "./error-reporting";
import { reportableError } from "./errors";
import { withFileStorage } from "./attachments/s3";

const app = createApp({
  checkDatabase,
  checkJobs,
  captureError,
  withDb,
});
const jobRegistry = createJobRegistry();
export default Sentry.withSentry(
  sentryOptions,
  {
    fetch: (
      request: Request,
      env: Bindings,
      ctx: Parameters<typeof app.fetch>[2],
    ) => app.fetch(request, withFileStorage(env), ctx),
    // Each tick's work follows its scheduled time.
    scheduled: async (controller: { scheduledTime: number }, env: Bindings) => {
      try {
        await runScheduledJobs(withFileStorage(env), jobRegistry, { scheduledTime: controller.scheduledTime });
      } catch (error) {
        // The runtime logs what is thrown here and Sentry reports it.
        throw reportableError(error);
      }
    },
  },
);
