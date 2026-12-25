// What an unexpected error is, in words that are safe to log, store and send:
// the one description behind the request log, a failed scheduled check, a job's
// stored error and the errors sent to Sentry. A database error carries the
// statement and the values of the record it was about, in its message and in its
// stack, so nothing of either is kept: only the code and the names of the table,
// column and constraint. Every other error keeps its own message.
//
// Node runs files-backup.ts directly and that imports this file, so it imports
// nothing and keeps to syntax Node can strip.

// A failure of a service outside Flowbase. Its message names the service and
// what it answered.
export class ServiceError extends Error {}

export type ErrorSource = "database" | "service" | "app";
// The fields a log line takes from an error.
export type ErrorFields = {
  source: ErrorSource;
  error: string;
  dbCode?: string;
  table?: string;
  column?: string;
  constraint?: string;
  // The place in the code, for a failure of the app's own.
  at?: string;
};

const MAX_LENGTH = 1000;
const MAX_DEPTH = 5;
// A mistake in the code: the kind of error says as much as its message.
const CODE_MISTAKES = ["TypeError", "ReferenceError", "RangeError", "SyntaxError", "URIError", "EvalError"];
const NO_ANSWER = /fetch failed|failed to fetch|network connection lost|internal error; reference|^timeout$/i;

type Fields = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

// The error and what caused it, outermost first.
function chainOf(error: unknown): (Error & Fields)[] {
  const chain: (Error & Fields)[] = [];
  let current = error;
  while (current instanceof Error && chain.length < MAX_DEPTH) {
    chain.push(current as Error & Fields);
    current = current.cause;
  }
  return chain;
}

// Told by shape, not class name, which bundling may rename: postgres.js copies the
// server's fields, severity and the five-character code among them, onto its error.
const isPostgres = (error: Fields) =>
  /^[0-9A-Z]{5}$/.test(text(error.code) ?? "") && typeof error.severity === "string";
// The query's own error from Drizzle or postgres.js, or a lost connection.
const isQuery = (error: Fields) =>
  ("query" in error && ("params" in error || "parameters" in error)) ||
  /^(CONNECTION_|CONNECT_TIMEOUT)/.test(text(error.code) ?? "");

// The Postgres error in the chain, also when Drizzle or the app wraps it.
export const postgresError = (error: unknown): Fields | undefined => chainOf(error).find(isPostgres);

function databaseFields(error: unknown): ErrorFields | undefined {
  const chain = chainOf(error);
  const refused = chain.find(isPostgres);
  if (!refused && !chain.some(isQuery)) return undefined;
  const dbCode = text(refused?.code) ?? chain.map(({ code }) => text(code)).find(Boolean);
  const table = text(refused?.table_name);
  const column = text(refused?.column_name);
  const constraint = text(refused?.constraint_name);
  const where = [table && `table ${table}`, column && `column ${column}`, constraint && `constraint ${constraint}`].filter(Boolean);
  // Without a code the query never reached the database; the kind of error is all
  // that is safe to say.
  const what = dbCode ?? chain.at(-1)?.name ?? "";
  return {
    source: "database",
    error: `Database error ${what}`.trim() + (where.length ? ` (${where.join(", ")})` : ""),
    ...(dbCode && { dbCode }), ...(table && { table }), ...(column && { column }), ...(constraint && { constraint }),
  };
}

// The stack's own lines, without the message above them.
function framesOf(error: Error): string[] {
  const stack = text(error.stack) ?? "";
  const from = stack.indexOf(error.message);
  if (from < 0) return [];
  return stack.slice(from + error.message.length).split("\n").filter((line) => /^\s*at .+/.test(line));
}
const placeOf = (error: Error) => {
  const frame = framesOf(error).find((line) => /:\d+:\d+\)?$/.test(line) && !/node_modules|node:|<anonymous>:/.test(line));
  return frame?.trim().replace(/^at (async )?/, "");
};

export function errorFields(error: unknown): ErrorFields {
  const database = databaseFields(error);
  if (database) return database;
  if (!(error instanceof Error)) {
    const said = (error as Fields | null | undefined)?.message;
    return { source: "app", error: (text(said) ?? (typeof error === "object" ? "An error with no message." : String(error))).slice(0, MAX_LENGTH) };
  }
  const service = error instanceof ServiceError || "__isAuthError" in error ||
    ["TimeoutError", "AbortError"].includes(error.name) || NO_ANSWER.test(error.message);
  if (service) return { source: "service", error: (error.message || error.name).slice(0, MAX_LENGTH) };
  const at = placeOf(error);
  // A parse failure quotes the text it couldn't read.
  const message = error instanceof SyntaxError ? error.message.replace(/(["'])[\s\S]*\1/g, "$1…$1") : error.message;
  const mistake = CODE_MISTAKES.includes(error.name);
  const said = mistake ? `${error.name}: ${message}` : message || error.name;
  return { source: "app", error: said.slice(0, MAX_LENGTH), ...(at && { at }) };
}

// One line about an error, to store or to show a Software Engineer.
export function describeError(error: unknown): string {
  const { error: said, at } = errorFields(error);
  const mistake = error instanceof Error && CODE_MISTAKES.includes(error.name);
  return mistake && at ? `${said} (at ${at})`.slice(0, MAX_LENGTH) : said;
}

// The error to hand to Sentry or to the runtime: the same description and the
// lines of its stack, with nothing else of the original on it.
export function reportableError(error: unknown): Error {
  const { source, error: said } = errorFields(error);
  const name = source === "database" ? "DatabaseError" : error instanceof Error ? error.name : "Error";
  const clean = new Error(said.startsWith(`${name}: `) ? said.slice(name.length + 2) : said);
  clean.name = name;
  const frames = error instanceof Error ? framesOf(error) : [];
  clean.stack = [`${name}: ${clean.message}`, ...frames].join("\n");
  return clean;
}
