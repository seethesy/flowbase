import { assertTestDatabaseUrl, workerDatabaseUrl } from "../db/test-database";

// How many browser tests run at a time on one machine (E2E_WORKERS, default
// one). Each of them has a copy of the database and a server of its own, so
// two tests never see each other's records: tests/db/global-setup.ts makes the
// copies, playwright.config.ts starts one server per copy, and a test finds
// its own pair by the place Playwright gives it (TEST_PARALLEL_INDEX, from 0).
// With one test at a time there is one server on the first port and
// DATABASE_URL's own database.
const FIRST_PORT = 4173;

export const e2eWorkers = (env: NodeJS.ProcessEnv = process.env) => Math.max(1, Math.floor(Number(env.E2E_WORKERS ?? 1)) || 1);
const place = (env: NodeJS.ProcessEnv) => (e2eWorkers(env) > 1 ? Number(env.TEST_PARALLEL_INDEX ?? 0) : 0);

export const serverPort = (index: number) => FIRST_PORT + index;
export const serverUrl = (index: number) => `http://127.0.0.1:${serverPort(index)}`;
export const databaseUrlFor = (index: number, env: NodeJS.ProcessEnv = process.env) =>
  workerDatabaseUrl(assertTestDatabaseUrl(env.DATABASE_URL), index + 1, e2eWorkers(env));

// The server and the database of the test that is running in this process.
export const browserBaseUrl = (env: NodeJS.ProcessEnv = process.env) => serverUrl(place(env));
export const browserDatabaseUrl = (env: NodeJS.ProcessEnv = process.env) => databaseUrlFor(place(env), env);
