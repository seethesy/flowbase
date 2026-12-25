import { Column, getTableName, is, SQL, type Query } from "drizzle-orm";
import { PgDatabase, PgDialect, PgTransaction, type PgQueryResultHKT } from "drizzle-orm/pg-core";
import { PgPreparedQuery, PgSession, type PreparedQueryConfig } from "drizzle-orm/pg-core/session";
import { Table } from "drizzle-orm/table";
import type { SelectedFieldsOrdered } from "drizzle-orm/pg-core/query-builders/select.types";
import type { Db } from "../../../worker/db/client";

// A database without Postgres: it answers every query a route runs with made-up
// rows, as many as asked for, and keeps the statements. A value follows its
// column's type and the query's own conditions ("this event", "one of these
// ids"), so rows of different tables belong together. What can't be guessed
// stands in ./samples.

// The nth made-up record. Every table's nth record has this id, so a row's
// lead, client and event are its own number's.
export const madeUpId = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;

export const list = <T>(length: number, make: (index: number) => T) => Array.from({ length }, (_, index) => make(index));

type Made = (index: number, rows: number) => unknown;
export type Samples = {
  // By "table.column", "*.column", or the name a query gives an expression.
  values?: Record<string, Made>;
  // The rows of a statement written as plain SQL, by a part of its text.
  statements?: { has: string; row: (index: number, rows: number) => Record<string, unknown>; one?: true }[];
  // What a route is asked for, by its path: its query strings (one call each),
  // the values of its path's names that aren't a record's id, and column values
  // for this route alone.
  routes?: Record<string, { queries?: string[]; params?: Record<string, string>; values?: Record<string, Made> }>;
};

export type Statement = { sql: string; params: unknown[] };

const aggregate = /^select (?:distinct )?(?:coalesce\()?(?:count|sum|max|min|avg|bool_or)\(/i;

// The value a condition such as `"events"."id" = $1` or `"kind" in ($1, $2)`
// gives a column, for the nth row.
function bound(statement: Statement, table: string, column: string, index: number): { value: unknown } | null {
  const name = `(?:"${table}"\\.)?"${column}"`;
  const equal = new RegExp(`(?<!["\\w.])${name} = \\$(\\d+)`).exec(statement.sql);
  if (equal) return { value: statement.params[Number(equal[1]) - 1] };
  const among = new RegExp(`(?<!["\\w.])${name} in \\((\\$\\d+(?:, \\$\\d+)*)\\)`).exec(statement.sql);
  if (!among) return null;
  const places = among[1].split(", ").map((place) => Number(place.slice(1)) - 1);
  return { value: statement.params[places[index % places.length]] };
}

// How many rows a statement answers: one for a total or a record by its id, one
// per id for records by their ids, never more than its limit.
function rowCount({ sql, params }: Statement, rows: number) {
  let count = rows;
  if (aggregate.test(sql) && !/ group by /i.test(sql)) return 1;
  const from = / from "(\w+)"(?: "(\w+)")?/.exec(sql);
  const main = from && (from[2] ?? from[1]);
  if (main) {
    if (new RegExp(`"${main}"\\."id" = \\$\\d`).test(sql)) return 1;
    const among = new RegExp(`"${main}"\\."id" in \\((\\$\\d+(?:, \\$\\d+)*)\\)`).exec(sql);
    if (among) count = Math.min(count, new Set(among[1].split(", ").map((place) => params[Number(place.slice(1)) - 1])).size);
  }
  const limit = / limit \$(\d+)(?: offset \$\d+)?(?: for \w+)?$/.exec(sql);
  return limit ? Math.min(count, Number(params[Number(limit[1]) - 1])) : count;
}

// Which made-up record a row is: the one asked for by id, else its place.
function recordNumber(statement: Statement, place: number) {
  const from = / from "(\w+)"(?: "(\w+)")?/.exec(statement.sql);
  const id = from && bound(statement, from[2] ?? from[1], "id", place)?.value;
  const number = typeof id === "string" && /^0{8}-0000-4000-8000-(\d{12})$/.exec(id);
  return number ? Number(number[1]) : place;
}

const today = () => new Date(Date.now() - (Date.now() % 3_600_000));
const hoursFromNow = (index: number) => new Date(today().getTime() + index * 3_600_000);

export class StandIn {
  statements: Statement[] = [];
  constructor(public rows: number, private samples: Samples[]) {}
  private sampled(key: string) {
    for (const { values } of this.samples) if (values && key in values) return values[key];
  }
  private columnValue(statement: Statement, column: Column, index: number) {
    const table = getTableName(column.table);
    const original = (column.table as unknown as Record<symbol, string>)[(Table as unknown as { Symbol: { OriginalName: symbol } }).Symbol.OriginalName] ?? table;
    const given = bound(statement, table, column.name, index);
    if (given && given.value !== null) return column.mapFromDriverValue(given.value);
    const sample = this.sampled(`${original}.${column.name}`) ?? this.sampled(`*.${column.name}`);
    if (sample) return sample(index, this.rows);
    if (!column.notNull && /^(archived|deleted|removed|dismissed|canceled|cancelled)_at$/.test(column.name)) return null;
    if (column.enumValues?.length) return column.enumValues[index % column.enumValues.length];
    switch (column.columnType) {
      case "PgUUID": return madeUpId(index);
      case "PgBoolean": return typeof column.default === "boolean" ? column.default : false;
      case "PgInteger": case "PgBigInt53": return index + 1;
      case "PgNumeric": return String(index + 1);
      case "PgTimestamp": return hoursFromNow(index);
      case "PgTimestampString": return hoursFromNow(index).toISOString();
      case "PgDateString": return hoursFromNow(index).toISOString().slice(0, 10);
      // A list kept inside a record gets as many entries as there are rows.
      case "PgJsonb": return Array.isArray(column.default) || is(column.default, SQL)
        ? Array.from({ length: this.rows }, (_, entry) => column.name.endsWith("_ids") ? madeUpId(entry) : `${column.name} ${entry}`)
        : column.notNull ? {} : null;
      default: return `${column.name} ${index}`;
    }
  }
  private expressionValue(name: string, text: string, index: number) {
    const sample = this.sampled(name);
    if (sample) return sample(index, this.rows);
    if (/^\(?\s*(?:coalesce\()?\s*(?:count|sum)\(/i.test(text)) return index + 1;
    if (/^\(?\s*(?:not )?exists|is (?:not )?null\)?$/i.test(text)) return true;
    return null;
  }
  answer(statement: Statement, fields: SelectedFieldsOrdered | undefined, dialect: PgDialect) {
    this.statements.push(statement);
    if (!fields) {
      for (const { statements = [] } of this.samples) for (const { has, row, one } of statements)
        if (statement.sql.includes(has)) return Array.from({ length: one ? 1 : this.rows }, (_, index) => row(index, this.rows));
      if (/^\s*(insert|update|delete)\b/i.test(statement.sql)) return [];
      throw new Error(`No made-up rows for this statement. Add them to tests/worker/read-routes/samples under statements: ${statement.sql}`);
    }
    return Array.from({ length: rowCount(statement, this.rows) }, (_, place) => {
      const index = recordNumber(statement, place);
      const row: Record<string, unknown> = {};
      for (const { path, field } of fields) {
        let into = row;
        for (const part of path.slice(0, -1)) into = (into[part] ??= {}) as Record<string, unknown>;
        const name = path[path.length - 1];
        into[name] = is(field, Column) ? this.columnValue(statement, field, index)
          : this.expressionValue(name, is(field, SQL) ? dialect.sqlToQuery(field).sql : "", index);
      }
      return row;
    });
  }
  // The database a route is given.
  get db(): Db {
    const dialect = new PgDialect({ casing: undefined });
    return new PgDatabase(dialect, new StandInSession(dialect, this), undefined) as unknown as Db;
  }
}

class StandInQuery extends PgPreparedQuery<PreparedQueryConfig> {
  constructor(private run: () => unknown[], query: Query) {
    super(query, undefined, undefined, undefined);
  }
  async execute() { return this.run(); }
  async all() { return this.run(); }
  isResponseInArrayMode() { return false; }
}

class StandInSession extends PgSession<PgQueryResultHKT> {
  constructor(private own: PgDialect, private standIn: StandIn) { super(own); }
  prepareQuery(query: Query, fields: SelectedFieldsOrdered | undefined) {
    return new StandInQuery(() => this.standIn.answer({ sql: query.sql, params: query.params }, fields, this.own), query) as never;
  }
  async transaction<T>(run: (tx: never) => Promise<T>): Promise<T> {
    return run(new StandInTransaction(this.own, this, undefined) as never);
  }
}
class StandInTransaction extends PgTransaction<PgQueryResultHKT> {
  async transaction<T>(run: (tx: never) => Promise<T>): Promise<T> { return run(this as never); }
}
