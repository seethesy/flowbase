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

// Company settings › Setup › Events › Fields through the real API and database.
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

describe("Company settings › Setup › Events › Fields", () => {
  it("defaults to every field available, readable by everyone signed in", async () => {
    const response = await signedInAs("part_time_staff")("GET", "/api/settings/fields");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ lead: [], event: [], client: [] });
  });

  it("saves for everyone, audit-logged, and stored data is still returned", async () => {
    const setting = { lead: ["budget", "guestCount"], event: ["dressCode"], client: ["notes"] };
    const saved = await admin("PUT", "/api/settings/fields", setting);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual(setting);
    expect(await (await signedInAs("salesperson")("GET", "/api/settings/fields")).json()).toEqual(setting);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, FIELD_AVAILABILITY_AUDIT_ID));
    expect(audit).toHaveLength(1);
    expect(audit[0].entityType).toBe("field_availability");
    // Saving the same setting again writes nothing.
    await admin("PUT", "/api/settings/fields", { lead: ["guestCount", "budget"], event: ["dressCode"], client: ["notes"] });
    expect(await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, FIELD_AVAILABILITY_AUDIT_ID))).toHaveLength(1);
  });

  it("refuses to make a required field unavailable, and unknown fields", async () => {
    const required = await admin("PUT", "/api/settings/fields", { lead: [], event: ["title"], client: [] });
    expect(required.status).toBe(400);
    expect((await required.json()).error.code).toBe("INVALID_FIELDS");
    expect((await admin("PUT", "/api/settings/fields", { lead: ["name"], event: [], client: [] })).status).toBe(400);
    expect((await admin("PUT", "/api/settings/fields", { lead: [], event: [], client: ["name"] })).status).toBe(400);
    expect((await admin("PUT", "/api/settings/fields", { lead: [], event: ["nowhere"], client: [] })).status).toBe(400);
    expect((await admin("PUT", "/api/settings/fields", { event: [], client: [] })).status).toBe(400);
  });

  it("keeps a lead's fields and an event's apart: Source and Budget are a lead's alone", async () => {
    for (const key of ["source", "budget", "message", "email"]) {
      expect((await admin("PUT", "/api/settings/fields", { lead: [key], event: [], client: [] })).status, key).toBe(200);
      expect((await admin("PUT", "/api/settings/fields", { lead: [], event: [key], client: [] })).status, key).toBe(400);
    }
    expect((await admin("PUT", "/api/settings/fields", { lead: ["dressCode"], event: [], client: [] })).status).toBe(400);
  });

  it("only an Admin saves", async () => {
    for (const role of ["sales_manager", "technical", "staff"] as const)
      expect((await signedInAs(role)("PUT", "/api/settings/fields", { lead: ["budget"], event: [], client: [] })).status).toBe(403);
    expect(await db.select().from(schema.fieldAvailability)).toHaveLength(0);
  });
});
