// @vitest-environment node
import * as Sentry from "@sentry/cloudflare";
import { DrizzleQueryError } from "drizzle-orm";
import { expect, it } from "vitest";
import type { Bindings } from "../../worker/bindings";
import { captureError, sentryOptions } from "../../worker/error-reporting";

const email = "marlow.quince@example.test";
const failedQuery = () => new DrizzleQueryError("update clients set email = $1", [email], Object.assign(
  new Error(`invalid input value: "${email}"`), { code: "22P02", severity: "ERROR", detail: `Failing row contains (${email}).` },
));

// Everything that left for Sentry; the SDK keeps its first transport.
const sent: string[] = [];
// What leaves when a Worker with the app's options runs `task`.
async function sentBy(task: () => void) {
  sent.length = 0;
  const options = (env: Bindings) => ({
    ...sentryOptions(env),
    transport: (transport: Parameters<typeof Sentry.createTransport>[0]) =>
      Sentry.createTransport(transport, async ({ body }) => {
        sent.push(typeof body === "string" ? body : new TextDecoder().decode(body));
        return { statusCode: 200 };
      }),
  });
  const worker = Sentry.withSentry(options, { fetch: () => (task(), new Response("ok")) });
  const waiting: Promise<unknown>[] = [];
  const ctx = { waitUntil: (work: Promise<unknown>) => void waiting.push(work), passThroughOnException: () => {}, props: {} };
  const env = { SENTRY_DSN: "https://key@sentry.example.test/1", ASSETS: { fetch } } as unknown as Bindings;
  await Promise.resolve((worker.fetch as unknown as (request: Request, env: Bindings, ctx: unknown) => Promise<Response>)(
    new Request("https://app.example.test/api/clients"), env, ctx)).catch(() => {});
  await Promise.all(waiting);
  await Sentry.flush(1000);
  return sent.join("\n");
}

it("sends a database error to Sentry without the statement or its values", async () => {
  const report = await sentBy(() => captureError(failedQuery(), "request-1"));
  expect(report).toContain("Database error 22P02");
  expect(report).toContain("request-1");
  for (const secret of [email, "update clients"]) expect(report).not.toContain(secret);
});

it("cleans a database error Sentry catches by itself", async () => {
  const report = await sentBy(() => {
    throw failedQuery();
  });
  expect(report).toContain("Database error 22P02");
  for (const secret of [email, "update clients"]) expect(report).not.toContain(secret);
});

it("keeps the message and the stack of any other error", async () => {
  const report = await sentBy(() => captureError(new TypeError("x is not a function"), "request-2"));
  expect(report).toContain('"type":"TypeError","value":"x is not a function"');
  expect(report).toContain("error-reporting.test.ts");
});
