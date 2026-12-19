import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import { dashboardPartSchemas, dashboardParts, homeDashboardSchema } from "../../../shared/home-dashboard";

// The Dashboard's built-in cards each load their own part, and together the
// parts answer exactly what the whole Dashboard answers.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: { id: "d1a60000-0000-4000-8000-000000000001", role: "admin" as Role },
  sam: { id: "d1a60000-0000-4000-8000-000000000002", role: "staff" as Role },
};
const signedInAs = (person: { id: string; role: Role }) => {
  const actor: Actor = { userId: person.id, role: person.role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return async (path: string) => {
    const response = await app.request(`/api/home/${path}`, {}, env);
    return { status: response.status, body: await response.json() as unknown };
  };
};

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(sql`truncate table tasks, users cascade`);
  await db.insert(schema.users).values(Object.entries(people).map(([name, person], index) => ({
    id: person.id, role: person.role, email: `${name}@parts.example.test`, name, mobile: `202555150${index}`, status: "active" as const,
  })));
  await db.insert(schema.tasks).values({ title: "Synthetic task", createdBy: people.admin.id });
});
afterAll(async () => { await client.end(); });

it.each(Object.keys(people) as (keyof typeof people)[])("each part matches its share of the whole Dashboard for %s", async (who) => {
  const get = signedInAs(people[who]);
  const whole = await get("dashboard");
  expect(whole.status).toBe(200);
  const full = homeDashboardSchema.parse(whole.body);
  const joined: Record<string, unknown> = {};
  for (const part of dashboardParts) {
    const answer = await get(`dashboard/${part}`);
    expect(answer.status, part).toBe(200);
    Object.assign(joined, dashboardPartSchemas[part].strict().parse(answer.body));
  }
  expect(joined).toEqual(full);
});

it("an unknown part is not found", async () => {
  expect((await signedInAs(people.admin)("dashboard/everything")).status).toBe(404);
});
