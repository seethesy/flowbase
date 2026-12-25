import { AsyncLocalStorage } from "node:async_hooks";
import { allowedReadWrites, type AllowedWrite, type WriteKind } from "./allowed-read-writes";

// Records what a request that only reads (GET) writes to the database, whatever
// app and database a test file builds: read-only-gets.setup.ts, a setup file of
// the DB suite, hands it every app and every statement, and fails the test. It
// records rather than refuses, so a route that catches the error and only logs
// it is still found, and so is a write made after the answer.

type Read = { method: string; path: string };
export type ReadWrite = Read & { table: string; kind: WriteKind };
// `allowed`: the tables this request has made an allowed write to.
const reading = new AsyncLocalStorage<Read & { allowed: Set<string> }>();
let found: ReadWrite[] = [];

// The tables a statement writes to, a `with` part's included. Quoted values
// can't look like SQL to it, and neither can `for update` or `on conflict do update`.
export function writesIn(statement: string): { kind: WriteKind; table: string }[] {
  const text = statement.replace(/--.*$/gm, " ").replace(/'(?:[^']|'')*'/g, "''");
  return [...text.matchAll(/\b(?<!(?:for|do|key|on)\s+)(insert\s+into|merge\s+into|update|delete\s+from|truncate(?:\s+table)?)\s+(?:only\s+)?(?:"?\w+"?\.)?"?(\w+)"?/gi)]
    .map(([, verb, table]) => ({ kind: /^(insert|merge)/i.test(verb) ? "insert" : /^update/i.test(verb) ? "update" : "delete", table }));
}

const allows = (rule: AllowedWrite, write: ReadWrite, statement: string) =>
  rule.table === write.table && rule.kind === write.kind && (!rule.statement || rule.statement.test(statement))
  && (rule.path.endsWith("*") ? write.path.startsWith(rule.path.slice(0, -1)) : write.path === rule.path);

// Every statement of the suite passes here; one outside a GET is a test's own.
export function recordStatement(statement: string) {
  const read = reading.getStore();
  if (!read) return;
  const { method, path, allowed } = read;
  for (const { kind, table } of writesIn(statement)) {
    const write = { method, path, kind, table };
    if (allowedReadWrites.some((rule) => allows(rule, write, statement) && (!rule.after || allowed.has(rule.after)))) allowed.add(table);
    else found.push(write);
  }
}

type App = { fetch: (request: Request, ...rest: never[]) => Response | Promise<Response> };
// Every request to the app runs as what it is, so its statements name it.
export function watchReads<T extends App>(app: T): T {
  const answer = app.fetch;
  app.fetch = (request, ...rest) => {
    const { method, url } = request;
    if (method !== "GET" && method !== "HEAD") return reading.exit(() => answer(request, ...rest));
    return reading.run({ method, path: new URL(url).pathname, allowed: new Set() }, () => answer(request, ...rest));
  };
  return app;
}

// What was found since the last call, each once.
export function takeReadWrites(): ReadWrite[] {
  const taken = [...new Map(found.map((write) => [JSON.stringify(write), write])).values()];
  found = [];
  return taken;
}

export const readWriteMessage = (writes: ReadWrite[]) => [
  "A request that only reads wrote to the database:",
  ...writes.map((write) => `  ${write.method} ${write.path}: ${write.kind} on "${write.table}"`),
  "Loading a page must never change data. Move the write to a request that saves (POST, PUT, PATCH or DELETE).",
  "A new exception in tests/db/allowed-read-writes.ts needs the developer's yes.",
].join("\n");

export function failOnReadWrites() {
  const writes = takeReadWrites();
  if (writes.length) throw new Error(readWriteMessage(writes));
}
