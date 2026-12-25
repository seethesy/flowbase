import { afterAll, afterEach, vi } from "vitest";
import { failOnReadWrites, recordStatement, watchReads } from "./read-only-gets";

// A setup file of the DB suite: every app a test file makes and every database
// it opens report to read-only-gets.ts, and a GET that writes fails its test.
vi.mock("drizzle-orm/postgres-js", async (original) => {
  const real = await original<typeof import("drizzle-orm/postgres-js")>();
  const drizzle = (client: Parameters<typeof real.drizzle>[0], config: { logger?: { logQuery: (query: string, params: unknown[]) => void } } = {}) =>
    real.drizzle(client as never, {
      ...config,
      logger: {
        logQuery: (query: string, params: unknown[]) => {
          recordStatement(query);
          config.logger?.logQuery(query, params);
        },
      },
    } as never);
  return { ...real, drizzle: Object.assign(drizzle, { mock: real.drizzle.mock }) };
});
vi.mock("../../worker/app", async (original) => {
  const real = await original<typeof import("../../worker/app")>();
  return { ...real, createApp: (options?: Parameters<typeof real.createApp>[0]) => watchReads(real.createApp(options)) };
});

afterEach(failOnReadWrites);
// A request of the file's own beforeAll or afterAll.
afterAll(failOnReadWrites);
