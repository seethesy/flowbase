import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import type { Actor, Role } from "../../../shared/access";
import { FIELD_AVAILABILITY_AUDIT_ID } from "../../../worker/records/settings/field-availability";

// Settings › Fields through the real API and database.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;

const signedInAs = (role: Role) => {
  const actor: Actor = { userId: "38700000-0000-4000-8000-000000000001", role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) },
      env,
    );
};
const admin = signedInAs("admin");

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table field_availability, audit_log`);
});
afterAll(async () => {
  await db.execute(sql`truncate table field_availability`);
  await client.end();
});

describe("Settings › Fields", () => {
  it("defaults to every field available, readable by everyone signed in", async () => {
    const response = await signedInAs("part_time_staff")("GET", "/api/settings/fields");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ event: [], client: [] });
  });

  it("saves for everyone, audit-logged, and stored data is still returned", async () => {
    const saved = await admin("PUT", "/api/settings/fields", { event: ["budget", "dressCode"], client: ["notes"] });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ event: ["budget", "dressCode"], client: ["notes"] });
    expect(await (await signedInAs("salesperson")("GET", "/api/settings/fields")).json()).toEqual({ event: ["budget", "dressCode"], client: ["notes"] });
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, FIELD_AVAILABILITY_AUDIT_ID));
    expect(audit).toHaveLength(1);
    expect(audit[0].entityType).toBe("field_availability");
    // Saving the same setting again writes nothing.
    await admin("PUT", "/api/settings/fields", { event: ["dressCode", "budget"], client: ["notes"] });
    expect(await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, FIELD_AVAILABILITY_AUDIT_ID))).toHaveLength(1);
  });

  it("refuses to make a required field unavailable, and unknown fields", async () => {
    const required = await admin("PUT", "/api/settings/fields", { event: ["title"], client: [] });
    expect(required.status).toBe(400);
    expect((await required.json()).error.code).toBe("INVALID_FIELDS");
    expect((await admin("PUT", "/api/settings/fields", { event: [], client: ["name"] })).status).toBe(400);
    expect((await admin("PUT", "/api/settings/fields", { event: ["nowhere"], client: [] })).status).toBe(400);
    expect((await admin("PUT", "/api/settings/fields", { event: [] })).status).toBe(400);
  });

  it("only an Admin saves", async () => {
    for (const role of ["sales_manager", "technical", "staff"] as const)
      expect((await signedInAs(role)("PUT", "/api/settings/fields", { event: ["budget"], client: [] })).status).toBe(403);
    expect(await db.select().from(schema.fieldAvailability)).toHaveLength(0);
  });
});
