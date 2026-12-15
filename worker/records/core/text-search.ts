import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import { containsPattern, FOLD_FROM, FOLD_TO } from "../../../shared/text-search";

// A list route's `search`, matched as a table's Search box matches
// (shared/text-search.ts): any part of the value, case and accent insensitive.
// The folded expression can't use the pg_trgm indexes; the lists it searches
// are a business's own records (hundreds to a few thousand rows).
export const folded = (value: AnyColumn | SQL) => sql`translate(lower(${value}), ${FOLD_FROM}, ${FOLD_TO})`;

// The value holds the search somewhere.
export const contains = (value: AnyColumn | SQL, search: string): SQL =>
  sql`${folded(value)} like ${containsPattern(search)}`;
