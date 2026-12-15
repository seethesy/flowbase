import { afterAll, beforeAll, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";

// The Supabase security advisor fixes in drizzle/0143. Search results
// themselves are covered by tests/db/home/search.test.ts and the recipe
// name search in tests/db/kitchen/recipes.test.ts, which run on the moved pg_trgm.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => {} });

beforeAll(async () => {
  await migrate(drizzle(client, { schema }), { migrationsFolder: "drizzle" });
});
afterAll(async () => {
  await client.end();
});

it("pins the search path of the four trigger functions", async () => {
  const rows = await client<{ name: string; config: string[] | null }[]>`
    select p.proname as name, p.proconfig as config from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('flow_375_leads_read_only', 'proposals_follow_event', 'events_sync_proposals', 'lead_warning_dismissals_follow_event')
    order by p.proname`;
  expect(rows.map((row) => row.name)).toEqual(["events_sync_proposals", "flow_375_leads_read_only", "lead_warning_dismissals_follow_event", "proposals_follow_event"]);
  for (const row of rows) expect(row.config).toEqual(["search_path=public, pg_temp"]);
});

it("keeps pg_trgm in the extensions schema, still usable unqualified", async () => {
  const [extension] = await client<{ schema: string }[]>`
    select n.nspname as schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm'`;
  expect(extension.schema).toBe("extensions");
  // A new connection, as the Worker opens, resolves the functions, the %
  // operator and the index operator class without naming the schema.
  const fresh = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const [row] = await fresh<{ score: number; matches: boolean }[]>`
      select similarity('Maya Ortiz', 'Maya Ortíz') as score, 'Juniper Example' % 'Juniper Exampel' as matches`;
    expect(row.score).toBeGreaterThan(0.3);
    expect(row.matches).toBe(true);
    await fresh.begin(async (sql) => {
      await sql`create temporary table trgm_probe (name text)`;
      await sql`create index on trgm_probe using gin (name gin_trgm_ops)`;
    });
  } finally {
    await fresh.end();
  }
});

it("lets only Supabase Auth run the sign-up hook, never the API roles", async () => {
  const [hook] = await client<{ acl: string[] | null }[]>`
    select p.proacl::text[] as acl from pg_proc p where p.proname = 'flowbase_before_user_created'`;
  // No grant to PUBLIC ("=X/owner"), so no API role inherits EXECUTE.
  expect((hook.acl ?? []).some((entry) => entry.startsWith("="))).toBe(false);
  for (const role of ["anon", "authenticated"])
    expect((hook.acl ?? []).some((entry) => entry.startsWith(`${role}=`))).toBe(false);
  // A role like Supabase's anon, made now, can't call it.
  class Rollback extends Error {}
  let refused = false;
  await client
    .begin(async (sql) => {
      await sql.unsafe(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      END $$; GRANT USAGE ON SCHEMA public TO anon;`);
      await sql.savepoint(async (inner) => {
        await inner.unsafe("SET LOCAL ROLE anon");
        await inner`select public.flowbase_before_user_created('{}'::jsonb)`;
      }).catch((error: { code?: string }) => {
        refused = error.code === "42501";
      });
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
  expect(refused).toBe(true);
});
