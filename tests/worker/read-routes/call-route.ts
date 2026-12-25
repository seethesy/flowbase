import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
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

// The statement that ran more often with more rows, its values left out.
export function repeated(few: Statement[], many: Statement[]) {
  const count = (statements: Statement[]) => {
    const counts = new Map<string, number>();
    for (const { sql } of statements) {
      const text = sql.replace(/\$\d+(?:, \$\d+)*/g, "…").replace(/\s+/g, " ").trim();
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    return counts;
  };
  const before = count(few);
  const [text] = [...count(many)].map(([sql, times]) => [sql, times - (before.get(sql) ?? 0)] as const).sort((a, b) => b[1] - a[1])[0] ?? [""];
  return text;
}
