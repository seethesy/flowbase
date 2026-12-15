// The DB suite drops and re-creates the public and drizzle schemas, so
// it may only ever run against a local or CI test database.
const testHosts = new Set(["localhost", "127.0.0.1", "[::1]", "postgres"]);

export function assertTestDatabaseUrl(url: string | undefined): string {
  if (!url)
    throw new Error(
      "DATABASE_URL must point to the disposable CI Postgres service.",
    );
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error("DATABASE_URL is not a valid connection string.");
  }
  if (!testHosts.has(host))
    throw new Error(
      `Refusing to run the DB tests against "${host}": they drop and re-create the public and drizzle schemas. Point DATABASE_URL at a local or CI test database (localhost, 127.0.0.1, ::1 or the postgres service).`,
    );
  return url;
}

// The DB suite runs its files in parallel, one Postgres database per Vitest
// worker: global-setup.ts migrates and seeds DATABASE_URL's database once, then
// copies it (CREATE DATABASE ... TEMPLATE) to `<name>_w1` .. `<name>_wN`, and
// worker-database.ts points each worker's files at its own copy. With one
// worker the files use DATABASE_URL's database itself, as before.
export function dbTestWorkers(env: NodeJS.ProcessEnv, cpus: number): number {
  const requested = Number(env.DB_TEST_WORKERS);
  if (Number.isInteger(requested) && requested > 0) return requested;
  // Postgres shares the machine, so leave it a CPU on larger hosts.
  return Math.max(1, Math.min(4, cpus - 1));
}

export function workerDatabaseName(url: string, poolId: number): string {
  const base = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!/^\w+$/.test(base))
    throw new Error(`DATABASE_URL's database name "${base}" must be letters, digits and _ to be copied per worker.`);
  return `${base}_w${poolId}`;
}

export function workerDatabaseUrl(url: string, poolId: number, workers: number): string {
  if (workers <= 1) return url;
  if (!Number.isInteger(poolId) || poolId < 1 || poolId > workers)
    throw new Error(`Vitest pool id ${poolId} is outside 1..${workers}; no database was prepared for it.`);
  const next = new URL(url);
  next.pathname = `/${workerDatabaseName(url, poolId)}`;
  return next.toString();
}
