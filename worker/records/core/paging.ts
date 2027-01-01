import { and, asc, desc, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { ApiError } from "../../hono";

// Cursor paging for list endpoints. A page is the next `limit` rows in
// the list's own order after the cursor; the cursor is the last row's sort values,
// so paging returns every matching row exactly once even while rows are added.
// Every key list ends with the id, which makes the order total.
// `filter`: a table's picked filters, added to every page's query.
export type PageRequest = { cursor?: string; limit?: number; card?: CardSql; filter?: SQL };
// A custom card's query (worker/fields.ts): conditions on the list's
// own table, the order to read in before the list's own keys, and how many
// rows to read. The list keeps its own row scope and adds these, in one query
// with no cursor; the card's rows come back as one page.
export type CardSql = { where?: SQL; orderBy: SQL[]; limit: number };
// `total`: how many rows the whole list has, for a list that says it.
export type Page<T> = { rows: T[]; next: string | null; total?: number };

// A list that stops at a fixed number of rows, and whether that left rows out.
// Its query reads one row more than the list keeps (`limit + 1`).
export type Limited<T> = { rows: T[]; more: boolean };
export const stopAt = <T>(rows: T[], limit: number): Limited<T> => ({ rows: rows.slice(0, limit), more: rows.length > limit });

export const DEFAULT_PAGE_SIZE = 100;
export const MAX_PAGE_SIZE = 500;

type KeyType = "timestamp" | "text" | "uuid" | "number";
export type SortKey<R> = {
  column: AnyColumn | SQL;
  type: KeyType;
  desc?: boolean;
  of: (row: R) => Date | string | number;
};

const casts: Record<KeyType, string> = {
  timestamp: "timestamptz",
  text: "text",
  uuid: "uuid",
  number: "numeric",
};

// Postgres keeps microseconds and JavaScript dates only milliseconds, so time keys
// sort and compare at millisecond precision; otherwise a cursor could skip rows.
const expression = (key: SortKey<never>) =>
  key.type === "timestamp"
    ? sql`date_trunc('milliseconds', ${key.column})`
    : sql`${key.column}`;

// The form ids are written in. Postgres refuses anything else in a ::uuid cast.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const invalidCursor = () =>
  new ApiError(
    400,
    "INVALID_REQUEST",
    "That page of results is no longer valid. Reload the list.",
  );

function encode(values: (Date | string | number)[]) {
  const json = JSON.stringify(
    values.map((value) => (value instanceof Date ? value.toISOString() : value)),
  );
  return btoa(String.fromCharCode(...new TextEncoder().encode(json)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function decode(cursor: string, keys: SortKey<never>[]): (string | number)[] {
  let values: unknown;
  try {
    const base64 = cursor.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    values = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw invalidCursor();
  }
  if (!Array.isArray(values) || values.length !== keys.length) throw invalidCursor();
  values.forEach((value, i) => {
    const type = keys[i].type;
    const ok =
      type === "number"
        ? typeof value === "number" && Number.isFinite(value)
        : typeof value === "string" &&
          (type !== "timestamp" || !Number.isNaN(Date.parse(value))) &&
          (type !== "uuid" || UUID.test(value));
    if (!ok) throw invalidCursor();
  });
  return values as (string | number)[];
}

// Rows strictly after the cursor in this key order (lexicographic, per-key
// direction).
function after(keys: SortKey<never>[], values: (string | number)[]): SQL {
  const value = (i: number) =>
    sql`${values[i]}::${sql.raw(casts[keys[i].type])}`;
  const branches = keys.map((key, i) => {
    const equalBefore = keys
      .slice(0, i)
      .map((earlier, j) => sql`${expression(earlier)} = ${value(j)}`);
    const step = key.desc
      ? sql`${expression(key)} < ${value(i)}`
      : sql`${expression(key)} > ${value(i)}`;
    return and(...equalBefore, step) as SQL;
  });
  return or(...branches) as SQL;
}

export function pageSize(limit?: number, largest = MAX_PAGE_SIZE) {
  if (limit === undefined) return Math.min(DEFAULT_PAGE_SIZE, largest);
  return Math.min(Math.max(1, Math.floor(limit)), largest);
}

// Everything a list query needs for one page: the cursor condition to add to its
// where clause, the order, the row limit (one extra row tells whether more exist)
// and `page` to cut the rows and build the next cursor. `largest`: the most rows
// a page holds whatever is asked for, for a list whose rows cost more (file links).
export function keyset<R>(keys: SortKey<R>[], request: PageRequest = {}, largest = MAX_PAGE_SIZE) {
  const plain = keys as SortKey<never>[];
  const { card } = request;
  if (card)
    return {
      where: and(card.where, request.filter),
      // The list's own keys break ties, so equal card values keep list order.
      orderBy: [
        ...card.orderBy,
        ...plain.map((key) => (key.desc ? desc(expression(key)) : asc(expression(key)))),
      ],
      limit: card.limit,
      page<T = R>(rows: R[], map?: (rows: R[]) => T[] | Promise<T[]>): Promise<Page<T>> {
        const finish = (mapped: T[]): Page<T> => ({ rows: mapped, next: null });
        if (!map) return Promise.resolve(finish(rows as unknown as T[]));
        return Promise.resolve(map(rows)).then(finish);
      },
    };
  const limit = pageSize(request.limit, largest);
  return {
    where: and(request.cursor ? after(plain, decode(request.cursor, plain)) : undefined, request.filter),
    orderBy: plain.map((key) =>
      key.desc ? desc(expression(key)) : asc(expression(key)),
    ),
    limit: limit + 1,
    page<T = R>(rows: R[], map?: (rows: R[]) => T[] | Promise<T[]>): Promise<Page<T>> {
      const more = rows.length > limit;
      const kept = rows.slice(0, limit);
      const last = kept[kept.length - 1];
      const next = more && last ? encode(keys.map((key) => key.of(last))) : null;
      const finish = (mapped: T[]): Page<T> => ({ rows: mapped, next });
      if (!map) return Promise.resolve(finish(kept as unknown as T[]));
      return Promise.resolve(map(kept)).then(finish);
    },
  };
}

// Detail rows keyed by their parent's id, for joining a page in one pass
// instead of a .find or .filter per row.
export function groupBy<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}
export function indexBy<T, K>(rows: T[], key: (row: T) => K): Map<K, T> {
  const index = new Map<K, T>();
  for (const row of rows) if (!index.has(key(row))) index.set(key(row), row);
  return index;
}
