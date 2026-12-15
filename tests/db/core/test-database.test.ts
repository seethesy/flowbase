import { expect, it } from "vitest";
import { assertTestDatabaseUrl, dbTestWorkers, workerDatabaseName, workerDatabaseUrl } from "../test-database";

it("accepts only local or CI test databases", () => {
  for (const url of [
    "postgres://flowbase:flowbase@localhost:5432/flowbase_ci",
    "postgres://u:p@127.0.0.1:5432/test",
    "postgres://u:p@[::1]:5432/test",
    "postgresql://u:p@postgres:5432/test",
  ])
    expect(assertTestDatabaseUrl(url)).toBe(url);

  expect(() => assertTestDatabaseUrl(undefined)).toThrow(/DATABASE_URL must point/);
  expect(() => assertTestDatabaseUrl("not a url")).toThrow(/not a valid connection string/);
  for (const url of [
    "postgresql://postgres.abc:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    "postgres://u:p@db.example.com:5432/flowbase",
    "postgres://u:p@localhost.example.com/flowbase",
  ])
    expect(() => assertTestDatabaseUrl(url)).toThrow(/Refusing to run the DB tests/);
});

it("gives each parallel worker its own database copy", () => {
  const url = "postgres://flowbase:flowbase@localhost:5432/flowbase_ci?sslmode=disable";
  expect(workerDatabaseName(url, 3)).toBe("flowbase_ci_w3");
  expect(workerDatabaseUrl(url, 2, 4)).toBe("postgres://flowbase:flowbase@localhost:5432/flowbase_ci_w2?sslmode=disable");
  // One worker keeps the original database, as before parallel files.
  expect(workerDatabaseUrl(url, 1, 1)).toBe(url);
  // A pool id with no prepared copy fails loudly instead of sharing a database.
  expect(() => workerDatabaseUrl(url, 5, 4)).toThrow(/outside 1..4/);
  expect(() => workerDatabaseUrl(url, Number.NaN, 4)).toThrow(/outside 1..4/);
  expect(() => workerDatabaseName("postgres://u:p@localhost/bad-name", 1)).toThrow(/letters, digits and _/);
});

it("runs DB_TEST_WORKERS workers, else up to 4 leaving Postgres a CPU", () => {
  expect(dbTestWorkers({ DB_TEST_WORKERS: "2" }, 16)).toBe(2);
  expect(dbTestWorkers({ DB_TEST_WORKERS: "0" }, 16)).toBe(4);
  expect(dbTestWorkers({ DB_TEST_WORKERS: "x" }, 4)).toBe(3);
  expect(dbTestWorkers({}, 2)).toBe(1);
  expect(dbTestWorkers({}, 1)).toBe(1);
});
