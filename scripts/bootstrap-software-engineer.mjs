// Gives an existing account the Software Engineer role: the first one, since only
// a Software Engineer gives the role in the app. Run only against the intended
// database, after migrations. Nothing is written to files or logs.
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";

const { DATABASE_URL, FLOWBASE_ENGINEER_EMAIL } = process.env;
const email = (FLOWBASE_ENGINEER_EMAIL ?? "").trim();
if (!DATABASE_URL || !/^\S+@\S+\.\S+$/.test(email)) {
  throw new Error("Set DATABASE_URL and FLOWBASE_ENGINEER_EMAIL in your shell.");
}
const connection = postgres(DATABASE_URL, { max: 1 });
try {
  const updated = await drizzle(connection).execute(sql`
    update public.users set role = 'software_engineer', updated_at = now()
    where lower(email) = ${email.toLowerCase()}
      and has_account and archived_at is null and status in ('active', 'pending')
    returning id`);
  console.log(updated.length ? `${updated.length} account updated` : "No account has that address. Nothing was changed.");
} finally {
  await connection.end();
}
