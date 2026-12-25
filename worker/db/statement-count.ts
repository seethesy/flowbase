// How many statements a client has run so far. The client that counts them
// (client.ts) says so here, and the request that shares it asks (request.ts).
const counters = new WeakMap<object, () => number>();
export const countStatements = (db: object, count: () => number) => { counters.set(db, count); };
export const statementsOf = (db: object) => counters.get(db)?.() ?? 0;

// A page's request that asks the database this often reads one row after another.
export const MAX_STATEMENTS = 100;

// Named by its route, never by the address, which can hold a record's id.
export class BusyRequestError extends Error {
  constructor(readonly route: string, readonly statements: number) {
    super(`GET ${route} ran ${statements} statements`);
    this.name = "BusyRequestError";
  }
}
