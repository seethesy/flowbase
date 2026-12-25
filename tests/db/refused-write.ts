import { sql } from "drizzle-orm";
import type { Db } from "../../worker/db/client";

// Runs `task` while a table refuses every row that breaks `check`, as when a write
// meets one of the database's own rules. Rows already there are left alone.
export async function whileRefusing<T>(db: Db, table: string, constraint: string, check: string, task: () => Promise<T>): Promise<T> {
  await db.execute(sql.raw(`alter table ${table} add constraint ${constraint} check (${check}) not valid`));
  try {
    return await task();
  } finally {
    await db.execute(sql.raw(`alter table ${table} drop constraint ${constraint}`));
  }
}
