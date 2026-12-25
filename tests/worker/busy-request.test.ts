// @vitest-environment node
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { Db } from "../../worker/db/client";
import { BusyRequestError, countStatements } from "../../worker/db/statement-count";
import type { RunWithDb } from "../../worker/hono";

// A client that has run this many statements by the end of a request.
const app = (statements: number) => {
  const captureError = vi.fn<(error: Error, requestId: string) => void>();
  const withDb: RunWithDb = async (_env, run) => {
    let count = 0;
    const db = drizzle(async () => { count++; return { rows: [] }; }) as unknown as Db;
    countStatements(db, () => count);
    for (let n = 0; n < statements - 1; n++) await db.execute(sql`select 1`);
    return run(db);
  };
  const made = createApp({ withDb, captureError, resolveActor: async () => ({ userId: "36000000-0000-4000-8000-000000000003", role: "admin", employmentType: "full_time" }) });
  return { captureError, ask: (path: string, method = "GET") => made.request(path, { method }) };
};

it("reports a GET request that runs more than 100 statements, once per route and without the address", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const { captureError, ask } = app(101);
  const id = "36000000-0000-4000-8000-0000000000aa";
  const response = await ask(`/api/roles?of=${id}`);
  expect(response.status).toBe(200);
  await ask("/api/roles");
  expect(captureError).toHaveBeenCalledTimes(1);
  const [error, requestId] = captureError.mock.calls[0];
  expect(error).toBeInstanceOf(BusyRequestError);
  expect(error.message).toBe("GET /api/roles ran 101 statements");
  expect(requestId).toBe(response.headers.get("X-Request-ID"));

  // Another route is another report, named by its pattern.
  await ask(`/api/help-guides/${id}`);
  expect(captureError.mock.calls[1]?.[0].message).toMatch(/^GET \/api\/help-guides\/:id ran \d+ statements$/);
});

it("reports neither 100 statements nor a write that runs more", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const few = app(100);
  await few.ask("/api/roles");
  expect(few.captureError).not.toHaveBeenCalled();
  const write = app(500);
  // Read from the database: there is no such photo.
  expect((await write.ask("/api/photos/36000000-0000-4000-8000-0000000000aa/archive", "POST")).status).toBe(404);
  expect(write.captureError).not.toHaveBeenCalled();
});
