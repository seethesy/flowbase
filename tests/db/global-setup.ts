import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { assertTestDatabaseUrl, workerDatabaseName } from "./test-database";
import { seedDatabase } from "../../worker/db/seed";

// Runs once per `npm run test:db`: every run starts from an empty
// public schema with the committed migrations applied once, so the suite passes
// again on the same database.
export default async function setup() {
  await prepareDatabase(Number(process.env.DB_TEST_WORKERS ?? 1));
}

// Migrates and seeds DATABASE_URL's database, and copies it once per worker
// when more than one test file, or browser test, runs at a time.
export async function prepareDatabase(workers: number) {
  const url = assertTestDatabaseUrl(process.env.DATABASE_URL);
  const client = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await client`drop schema if exists drizzle cascade`;
    await client`drop schema if exists ci_fixture cascade`;
    await client`drop schema if exists public cascade`;
    await client`create schema public`;
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  } finally {
    await client.end();
  }
  await seedDatabase(url);
  await copyPerWorker(url, workers);
}

// Parallel files (vitest.db.config.ts) each get a fresh copy of the migrated and
// seeded database, so files on different workers never see each other's rows.
// Copies from an earlier run are replaced, which keeps a re-run on the same
// server starting from the same state.
async function copyPerWorker(url: string, workers: number) {
  if (workers <= 1) return;
  const template = decodeURIComponent(new URL(url).pathname.slice(1));
  const maintenance = new URL(url);
  maintenance.pathname = "/postgres";
  const admin = postgres(maintenance.toString(), { max: 1, onnotice: () => undefined });
  try {
    for (let poolId = 1; poolId <= workers; poolId += 1) {
      const name = workerDatabaseName(url, poolId);
      await admin`drop database if exists ${admin(name)} with (force)`;
      await admin`create database ${admin(name)} template ${admin(template)}`;
    }
  } finally {
    await admin.end();
  }
}
