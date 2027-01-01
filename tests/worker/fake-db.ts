import { getTableName, getViewName, is, View, type Table } from "drizzle-orm";
import type { Db } from "../../worker/db/client";
import type { RunWithDb } from "../../worker/hono";

// A recording stand-in for the database: every select, insert,
// update and transaction is logged with its table, and selects answer the rows
// given per table name. Enough for middleware and route plumbing, not for SQL.
export type Statement = { kind: "select" | "insert" | "update" | "delete" | "transaction"; table?: string };

const nameOf = (source: Table | View) => is(source, View) ? getViewName(source) : getTableName(source);

export function fakeDb(rows: Record<string, unknown[]> = {}) {
  const statements: Statement[] = [];
  // The rows each insert and update wrote, as given to values() and set().
  const writes: { table?: string; values: unknown }[] = [];
  const chain = (statement: Statement, result: () => unknown[]) => {
    const builder: Record<string | symbol, unknown> = {};
    const self = new Proxy(builder, {
      get(_target, key) {
        if (key === "then")
          return (resolve: (value: unknown) => void, reject: (error: unknown) => void) =>
            Promise.resolve(result()).then(resolve, reject);
        if ((key === "values" || key === "set") && statement.kind !== "select")
          return (values: unknown) => {
            writes.push({ table: statement.table, values });
            return self;
          };
        if (key === "from")
          return (table: Table | View) => {
            statement.table = nameOf(table);
            return self;
          };
        return () => self;
      },
    });
    statements.push(statement);
    return self;
  };
  const select = () => {
    const statement: Statement = { kind: "select" };
    return chain(statement, () => (statement.table ? rows[statement.table] ?? [] : []));
  };
  const db: Record<string, unknown> = {
    select,
    selectDistinctOn: select,
    insert: (table: Table) => chain({ kind: "insert", table: getTableName(table) }, () => []),
    update: (table: Table) => chain({ kind: "update", table: getTableName(table) }, () => []),
    delete: (table: Table) => chain({ kind: "delete", table: getTableName(table) }, () => []),
    execute: () => Promise.resolve([]),
    transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      statements.push({ kind: "transaction" });
      return run(db);
    },
  };
  let connections = 0;
  const withDb: RunWithDb = (_env, run) => {
    connections++;
    return run(db as unknown as Db);
  };
  return {
    db: db as unknown as Db,
    withDb,
    statements,
    writes,
    get connections() {
      return connections;
    },
  };
}
