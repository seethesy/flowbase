import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import * as schema from "../../worker/db/schema";

// A database that keeps the SQL of each query it runs, for tests that a read
// takes the same number of queries whatever the number of rows.
export function countingDb(client: Sql) {
  const queries: string[] = [];
  const db = drizzle(client, { schema, logger: { logQuery: (query) => void queries.push(query) } });
  // The queries one run makes.
  const during = async (run: () => Promise<unknown>) => {
    const from = queries.length;
    await run();
    return queries.slice(from);
  };
  return { db, during };
}
