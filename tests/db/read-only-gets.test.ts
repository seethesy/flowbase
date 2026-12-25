import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../worker/db/schema";
import { createApp } from "../../worker/app";
import type { RunWithDb } from "../../worker/hono";
import { readWriteMessage, recordStatement, takeReadWrites, watchReads, writesIn } from "./read-only-gets";

// The check that a GET never writes, itself: a trial write in a read is found
// and named, though the route still answers. Invented names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const trial = "Synthetic trial client";
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
afterAll(async () => {
  await db.delete(schema.clients).where(eq(schema.clients.name, trial));
  await client.end();
});

describe("a read that writes", () => {
  // Each request adds a client before it does its work; a write that fails is swallowed.
  const withDb: RunWithDb = async (_env, run) => {
    await db.insert(schema.clients).values({ name: trial, kind: "organization" }).catch(() => undefined);
    return run(db);
  };
  const app = createApp({ withDb, resolveActor: async () => ({ userId: "f0110000-0000-4000-8000-000000000001", role: "admin", employmentType: "full_time" }) });

  it("fails with the request and the table, and says who decides on an exception", async () => {
    expect((await app.request("/api/leads", {}, { ASSETS: { fetch } })).status).toBe(200);
    const found = takeReadWrites();
    expect(found).toEqual([{ method: "GET", path: "/api/leads", kind: "insert", table: "clients" }]);
    const message = readWriteMessage(found);
    expect(message).toContain('GET /api/leads: insert on "clients"');
    expect(message).toContain("needs the developer's yes");
  });

  it("leaves a request that saves alone", async () => {
    await app.request("/api/leads", { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } }, { ASSETS: { fetch } });
    expect(takeReadWrites()).toEqual([]);
  });
});

describe("a first sign-in", () => {
  const signIn = 'update "users" set "auth_id" = $1, "status" = $2 where "users"."id" = $3';
  const entry = 'insert into "audit_log" ("id", "entity_type") values ($1, $2)';
  const read = async (...statements: string[]) => {
    const app = watchReads({ fetch: async (request: Request) => {
      statements.forEach(recordStatement);
      return new Response(request.url);
    } });
    await app.fetch(new Request("https://flowbase.example/api/me"));
    return takeReadWrites();
  };

  it("may write its history entry, and no other read may write one", async () => {
    expect(await read(signIn, entry)).toEqual([]);
    const refused = [{ method: "GET", path: "/api/me", kind: "insert", table: "audit_log" }];
    expect(await read(entry)).toEqual(refused);
    expect(await read('update "users" set "name" = $1', entry)).toEqual([{ ...refused[0], kind: "update", table: "users" }, ...refused]);
  });
});

describe("what a statement writes", () => {
  it("finds every kind of write, inside a with too", () => {
    expect(writesIn('insert into "clients" ("name") values ($1) on conflict do update set "name" = $1')).toEqual([{ kind: "insert", table: "clients" }]);
    expect(writesIn('update "public"."leads" set "name" = $1')).toEqual([{ kind: "update", table: "leads" }]);
    expect(writesIn('with gone as (delete from "jobs" returning id) select * from gone')).toEqual([{ kind: "delete", table: "jobs" }]);
    expect(writesIn("truncate table notes_docs")).toEqual([{ kind: "delete", table: "notes_docs" }]);
  });

  it("takes a read for a read, a locking one and one that mentions a write included", () => {
    for (const read of [
      'select "id" from "leads" where "leads"."id" = $1 for update',
      'select "id" from "leads" for update of "leads"',
      'select "id" from "leads" for no key update skip locked',
      `select 'delete from leads', "updated_at" from "leads"`,
    ]) expect(writesIn(read), read).toEqual([]);
  });
});
