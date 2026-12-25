// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { baseRole, roleInfo, type Actor } from "../../shared/access";
import { can } from "../../shared/policy";
import { defaultMatrix, policyMatrix, type Matrix } from "../../shared/role-permissions";
import { createApp } from "../../worker/app";
import type { Db } from "../../worker/db/client";
import { JobRegistry, runDueJobs } from "../../worker/jobs/queue";
import { withPolicyScope } from "../../worker/policy-scope";
import {
  bindPolicy,
  invalidatePolicy,
  loadMatrix,
  POLICY_FALLBACK_MS,
  saveMatrix,
} from "../../worker/records/settings/permissions";
import { fakeDb } from "./fake-db";

const admin: Actor = { userId: "31600000-0000-4000-8000-000000000001", role: "admin" };
const staff: Actor = { userId: "31600000-0000-4000-8000-000000000002", role: "staff" };
const noRecipes: Matrix = { ...defaultMatrix, staff: { ...defaultMatrix.staff, recipes_menus: "none" } };
const revoked = [{ role: "staff", area: "recipes_menus", level: "none" }];
const ownerRole = { key: "owner", label: "Owner", builtIn: false, basedOn: "admin", sortOrder: 20, archivedAt: null };
const readFails = () => Promise.reject(new Error("connection reset"));

const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};

// A database holding roles and role_permissions. Its permission rows are the
// ones given plus every row written to it, later rows winning as upserts do;
// its roles read can be made to fail, or to wait.
function policyDb(given: unknown[] = [], roles: unknown[] = []) {
  const state: { failing: boolean; pause: { reached: () => void; until: Promise<unknown[]> } | null } = {
    failing: false,
    pause: null,
  };
  const fake = fakeDb({
    get roles(): unknown[] {
      if (state.failing) throw new Error("connection reset");
      if (!state.pause) return roles;
      state.pause.reached();
      return state.pause.until as unknown as unknown[];
    },
    get role_permissions(): unknown[] {
      return [...given, ...fake.writes.filter((write) => write.table === "role_permissions").flatMap((write) => [write.values].flat())];
    },
  });
  // Holds the next roles read until the returned release is called.
  const pauseRoles = () => {
    const reached = deferred();
    const until = deferred<unknown[]>();
    state.pause = { reached: reached.resolve, until: until.promise };
    return {
      reached: reached.promise,
      release: () => {
        state.pause = null;
        until.resolve(roles);
      },
    };
  };
  return Object.assign(fake, { state, pauseRoles });
}

// A job database that hands out one "demo" job.
function jobDb(): Db {
  let updates = 0;
  const chain = (rows: unknown[]): unknown =>
    new Proxy(
      {},
      {
        get: (_target, key) =>
          key === "then" ? (resolve: (value: unknown) => void) => resolve(rows) : () => chain(rows),
      },
    );
  const at = new Date();
  const job = { id: "31600000-0000-4000-8000-000000000003", type: "demo", attempts: 1, runAt: at, lockedAt: at, startedAt: null };
  // After the update that skips events: the claim, the start and the result.
  return { select: () => chain([]), update: () => chain(++updates > 1 ? [job] : []) } as unknown as Db;
}

const appFor = (db: ReturnType<typeof policyDb>, actor: Actor = staff) =>
  createApp({ withDb: db.withDb, resolveActor: async () => actor, loadPolicy: true, isolateCaches: false });
const get = (app: ReturnType<typeof createApp>, path: string) => app.request(path, {}, { ASSETS: { fetch } });
// What the staff role may do once a failing reload has bound whatever stands in.
const recipesAfterFailedReload = (now?: number) =>
  withPolicyScope(async () => {
    await bindPolicy(readFails, now);
    return can(staff, "recipes.read");
  });

beforeEach(() => {
  invalidatePolicy();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  invalidatePolicy();
});

it("answers 503 without running the route when the matrix can't be read and nothing is cached", async () => {
  const db = policyDb(revoked);
  db.state.failing = true;
  const response = await get(appFor(db), "/api/recipes");
  expect(response.status).toBe(503);
  expect((await response.json()).error.code).toBe("POLICY_UNAVAILABLE");
  // The failed roles read is the only statement: no route query ran.
  expect(db.statements.map((row) => row.table)).toEqual(["roles"]);
});

it("keeps serving the last snapshot within the fallback window, so a revoked action stays revoked", async () => {
  const db = policyDb(revoked);
  const app = appFor(db);
  expect((await get(app, "/api/recipes")).status).toBe(403);
  db.state.failing = true;
  expect((await get(app, "/api/recipes")).status).toBe(403);
  // The built-in rules, which the request never fell back to, would allow it.
  expect(can(staff, "recipes.read")).toBe(true);
});

it("stops standing in once the snapshot is older than the fallback window", async () => {
  const now = Date.now();
  await withPolicyScope(() => loadMatrix(policyDb(revoked).db, now));
  expect(await recipesAfterFailedReload(now + POLICY_FALLBACK_MS - 1)).toBe(false);
  await expect(recipesAfterFailedReload(now + POLICY_FALLBACK_MS)).rejects.toMatchObject({
    status: 503,
    code: "POLICY_UNAVAILABLE",
  });
});

it("never grants an action a save revoked when the next reload fails, in this isolate or a cold one", async () => {
  const db = policyDb();
  await withPolicyScope(() => saveMatrix(db.db, admin, noRecipes));
  db.state.failing = true;
  const app = appFor(db);
  expect((await get(app, "/api/recipes")).status).toBe(403);
  invalidatePolicy();
  expect((await get(app, "/api/recipes")).status).toBe(503);
});

it("swaps the saved snapshot in whole: while a save reads its result back, the previous one still stands", async () => {
  const db = policyDb();
  await withPolicyScope(() => loadMatrix(db.db));
  const paused = db.pauseRoles();
  const saving = withPolicyScope(() => saveMatrix(db.db, admin, noRecipes));
  await paused.reached;
  expect(await recipesAfterFailedReload()).toBe(true);
  paused.release();
  await saving;
  expect(await recipesAfterFailedReload()).toBe(false);
});

it("never lets a reload that began before a save replace the saved snapshot", async () => {
  const stale = policyDb();
  const paused = stale.pauseRoles();
  const reloading = withPolicyScope(() => loadMatrix(stale.db, Date.now(), 0));
  await paused.reached;
  await withPolicyScope(() => saveMatrix(policyDb().db, admin, noRecipes));
  paused.release();
  // The reload still answers its own request with what it read...
  expect((await reloading).staff.recipes_menus).toBe(defaultMatrix.staff.recipes_menus);
  // ...but the snapshot that stands in is the saved one.
  expect(await recipesAfterFailedReload()).toBe(false);
});

it("gives requests running at once their own matrix and roles", async () => {
  const restricted = policyDb(revoked, [ownerRole]);
  const open = policyDb();
  const bound = deferred();
  const resume = deferred();
  const first = withPolicyScope(async () => {
    await bindPolicy(() => loadMatrix(restricted.db, Date.now(), 0));
    bound.resolve();
    await resume.promise;
    return { recipes: can(staff, "recipes.read"), owner: baseRole("owner") };
  });
  await bound.promise;
  const second = await withPolicyScope(async () => {
    await bindPolicy(() => loadMatrix(open.db, Date.now(), 0));
    return { recipes: can(staff, "recipes.read"), owner: baseRole("owner") };
  });
  resume.resolve();
  expect(await first).toEqual({ recipes: false, owner: "admin" });
  expect(second).toEqual({ recipes: true, owner: "part_time_staff" });
  // Nothing either bound is left for the isolate.
  expect(policyMatrix()).toBe(defaultMatrix);
  expect(roleInfo("owner")).toBeUndefined();
});

it("keeps a cron job's matrix while a request binds another", async () => {
  const bound = deferred();
  const resume = deferred();
  let jobSees: boolean | undefined;
  const registry = new JobRegistry().register("demo", async () => {
    await bindPolicy(() => loadMatrix(policyDb().db, Date.now(), 0));
    bound.resolve();
    await resume.promise;
    jobSees = can(staff, "recipes.read");
  });
  const running = runDueJobs(jobDb(), registry);
  await bound.promise;
  expect((await get(appFor(policyDb(revoked)), "/api/recipes")).status).toBe(403);
  resume.resolve();
  expect(await running).toMatchObject({ claimed: 1, succeeded: 1 });
  expect(jobSees).toBe(true);
});
