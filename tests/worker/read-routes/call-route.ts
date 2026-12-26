import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import { MAX_PAGE_SIZE } from "../../../worker/records/core/paging";
import type { Actor } from "../../../shared/access";
import { madeUpId, StandIn, type Samples, type Statement } from "./stand-in-db";

const samples = Object.values(import.meta.glob<Samples>("./samples/*.ts", { eager: true, import: "default" }));
// One area's samples add to another's; the same route in two is a mistake.
const asked = new Map(samples.flatMap((each) => Object.entries(each.routes ?? {})));

const actor: Actor = { userId: madeUpId(0), role: "admin", employmentType: "full_time" };
const env = {
  STORAGE_BUCKET: "files", SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3", SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key", SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  SUPABASE_URL: "https://test.supabase.co", SUPABASE_PUBLISHABLE_KEY: "key", USAGE_CODE_SECRET: "secret",
  FILES: { get: async () => new Response("file"), put: async () => undefined },
} as unknown as Bindings;

let standIn: StandIn;
let failure: Error | undefined;
const app = createApp({
  withDb: (_env, run) => run(standIn.db),
  resolveActor: async () => actor,
  isolateCaches: false,
  captureError: (error) => { failure = error; },
});

// Every GET route the app has, from the app itself.
export const readRoutes = [...new Set(app.routes.filter((route) => route.method === "GET").map((route) => route.path))].sort();
export const queriesOf = (route: string) => asked.get(route)?.queries ?? [""];

export type Answer = { status: number; body: string; statements: Statement[]; failure?: Error };

// A list's largest page, with as many rows in every table: a limit past what any
// list allows. Nothing for a route that has no limit of its own, which reads the
// same whatever it is asked for.
export async function largestPage(route: string, query: string): Promise<Answer | undefined> {
  const withLimit = (limit: number) => [query, `limit=${limit}`].filter(Boolean).join("&");
  const read = ({ statements }: Answer) => JSON.stringify(statements.map(({ params }) => params));
  const one = await callRoute(route, withLimit(1), 3), all = await callRoute(route, withLimit(1_000_000), 3);
  return read(one) === read(all) ? undefined : callRoute(route, withLimit(1_000_000), MAX_PAGE_SIZE + 1);
}

// Asks a route with this many made-up rows in every table.
export async function callRoute(route: string, query: string, rows: number): Promise<Answer> {
  const { params, values } = asked.get(route) ?? {};
  const path = route.replace(/:(\w+)/g, (_, name: string) => params?.[name] ?? madeUpId(0));
  standIn = new StandIn(rows, [{ values }, ...samples]);
  failure = undefined;
  const response = await app.request(query ? `${path}?${query}` : path, {}, env);
  const body = await response.text();
  return { status: response.status, body, statements: standIn.statements, failure };
}
