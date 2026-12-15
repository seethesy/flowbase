import { afterAll, beforeAll, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";

// The private live-updates channel. CI's Postgres has no Supabase
// `realtime` or `auth` schema, so each test builds stand-ins for them (and the
// anon / authenticated roles) inside a transaction it rolls back, installs the
// migration's policy with flowbase_private.install_realtime_policies(), and
// reads realtime.messages as Supabase Realtime does on join: as the
// connection's role, with the joining topic and the token's user set.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => {} });

const ids = {
  active: "c6440000-0000-4000-8000-000000000001",
  deactivated: "c6440000-0000-4000-8000-000000000002",
  archived: "c6440000-0000-4000-8000-000000000003",
};
const authOf = {
  active: "c6440000-0000-4000-8000-00000000a001",
  deactivated: "c6440000-0000-4000-8000-00000000a002",
  archived: "c6440000-0000-4000-8000-00000000a003",
  stranger: "c6440000-0000-4000-8000-00000000a009",
};
const TOPIC = "flowbase-changes";

class Rollback extends Error {}
// Runs `check` in a transaction with the Supabase stand-ins and the policy in
// place, then rolls everything back.
async function withRealtime(check: (sql: postgres.TransactionSql) => Promise<void>) {
  await client
    .begin(async (sql) => {
      await sql.unsafe(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        END $$;
        CREATE SCHEMA realtime;
        CREATE TABLE realtime.messages (id bigserial PRIMARY KEY, topic text NOT NULL, extension text NOT NULL);
        ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
        CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $f$ SELECT current_setting('realtime.topic', true) $f$;
        CREATE SCHEMA auth;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
        GRANT USAGE ON SCHEMA realtime, auth TO anon, authenticated;
        GRANT SELECT, INSERT ON realtime.messages TO anon, authenticated;
        GRANT USAGE ON SEQUENCE realtime.messages_id_seq TO anon, authenticated;
        INSERT INTO realtime.messages (topic, extension) VALUES ('${TOPIC}', 'broadcast');
      `);
      await sql`select flowbase_private.install_realtime_policies()`;
      await sql`
        insert into users (id, email, name, role, mobile, status, auth_id, archived_at) values
          (${ids.active}, 'active@realtime-policies.example', 'Active', 'salesperson', '2025559001', 'active', ${authOf.active}, null),
          (${ids.deactivated}, 'gone@realtime-policies.example', 'Gone', 'salesperson', '2025559002', 'deactivated', ${authOf.deactivated}, null),
          (${ids.archived}, 'old@realtime-policies.example', 'Old', 'salesperson', '2025559003', 'active', ${authOf.archived}, now())`;
      await check(sql);
      throw new Rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
}

// How many changes-channel messages a connection may read when joining `topic`
// as `role` with a token for `user`: more than none means it may join.
async function readable(sql: postgres.TransactionSql, role: "anon" | "authenticated", user: string | null, topic = TOPIC) {
  return sql.savepoint(async (inner) => {
    await inner`select set_config('request.jwt.claim.sub', ${user ?? ""}, true), set_config('realtime.topic', ${topic}, true)`;
    await inner.unsafe(`SET LOCAL ROLE ${role}`);
    const [row] = await inner<{ count: number }[]>`select count(*)::int as count from realtime.messages`;
    await inner.unsafe("RESET ROLE");
    return row.count;
  });
}
// Whether `role` (with a token for `user`) can run `statement`.
async function allowed(sql: postgres.TransactionSql, role: "anon" | "authenticated", user: string | null, statement: string) {
  try {
    await sql.savepoint(async (inner) => {
      await inner`select set_config('request.jwt.claim.sub', ${user ?? ""}, true), set_config('realtime.topic', ${TOPIC}, true)`;
      await inner.unsafe(`SET LOCAL ROLE ${role}`);
      await inner.unsafe(statement);
      throw new Rollback();
    });
  } catch (error) {
    if (error instanceof Rollback) return true;
    return false;
  }
  return true;
}

beforeAll(async () => {
  await migrate(drizzle(client, { schema }), { migrationsFolder: "drizzle" });
});
afterAll(async () => {
  await client.end();
});

it("lets an active staff session listen on the changes topic", async () => {
  await withRealtime(async (sql) => {
    expect(await readable(sql, "authenticated", authOf.active)).toBe(1);
    // Only the changes topic.
    expect(await readable(sql, "authenticated", authOf.active, "some-other-topic")).toBe(0);
  });
});

it("refuses the publishable key alone, strangers, and deactivated or archived staff", async () => {
  await withRealtime(async (sql) => {
    expect(await readable(sql, "anon", null)).toBe(0);
    expect(await readable(sql, "authenticated", authOf.stranger)).toBe(0);
    expect(await readable(sql, "authenticated", authOf.deactivated)).toBe(0);
    expect(await readable(sql, "authenticated", authOf.archived)).toBe(0);
  });
});

it("lets no client send on the channel, and keeps the staff check out of the API", async () => {
  await withRealtime(async (sql) => {
    const send = `INSERT INTO realtime.messages (topic, extension) VALUES ('${TOPIC}', 'broadcast')`;
    expect(await allowed(sql, "authenticated", authOf.active, send)).toBe(false);
    expect(await allowed(sql, "anon", null, send)).toBe(false);
    const check = `SELECT flowbase_private.is_active_staff('${authOf.active}')`;
    expect(await allowed(sql, "anon", null, check)).toBe(false);
    expect(await allowed(sql, "anon", null, "SELECT flowbase_private.install_realtime_policies()")).toBe(false);
    expect(await allowed(sql, "authenticated", authOf.active, "SELECT flowbase_private.install_realtime_policies()")).toBe(false);
  });
});

it("installs the policy again without error", async () => {
  await withRealtime(async (sql) => {
    await sql`select flowbase_private.install_realtime_policies()`;
    expect(await readable(sql, "authenticated", authOf.active)).toBe(1);
  });
});

// Each person's private message-ping topic. A session joins only its
// own topic; a stranger, a deactivated or archived person, or the publishable
// key alone joins none; nobody can send there.
it("lets an active staff session listen on its own message topic and no one else's", async () => {
  await withRealtime(async (sql) => {
    const own = `flowbase-messages:${ids.active}`;
    await sql.unsafe(`INSERT INTO realtime.messages (topic, extension) VALUES ('${own}', 'broadcast'), ('flowbase-messages:${ids.deactivated}', 'broadcast')`);
    expect(await readable(sql, "authenticated", authOf.active, own)).toBeGreaterThan(0);
    expect(await readable(sql, "authenticated", authOf.active, `flowbase-messages:${ids.deactivated}`)).toBe(0);
    expect(await readable(sql, "authenticated", authOf.stranger, own)).toBe(0);
    expect(await readable(sql, "anon", null, own)).toBe(0);
    expect(await readable(sql, "authenticated", authOf.deactivated, `flowbase-messages:${ids.deactivated}`)).toBe(0);
    expect(await readable(sql, "authenticated", authOf.archived, `flowbase-messages:${ids.archived}`)).toBe(0);
    expect(await allowed(sql, "authenticated", authOf.active, `INSERT INTO realtime.messages (topic, extension) VALUES ('${own}', 'broadcast')`)).toBe(false);
    expect(await allowed(sql, "anon", null, `SELECT flowbase_private.own_messages_topic('${authOf.active}')`)).toBe(false);
  });
});
