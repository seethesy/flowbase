import { sql, type AnyColumn, type SQL } from "drizzle-orm";

// Whether the column holds one of these ids, for a list that can be hundreds
// long. The ids go to the database as one value: `inArray` sends each as a value
// of its own, and writing such a statement can take longer than making the rows.
export const among = (column: AnyColumn, ids: readonly string[]): SQL => sql`${column} = any(${`{${ids.join(",")}}`}::uuid[])`;
