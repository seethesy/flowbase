import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setPolicyHooks } from "../../../shared/policy";
import { callRoute, largestPage, queriesOf, readRoutes } from "./call-route";
import { cannotAnswer } from "./cannot-answer";
import { FEW, linksIn, listedRoutes, MANY, problemOf, strays, type Asked } from "./rules";
import { setUpTables } from "./set-up-tables";
import { isTable } from "./whole-reads";

// Every GET route the app has, asked with made-up rows (stand-in-db.ts), once for
// each query value that changes what it reads: more rows must not mean more
// statements, a list must not read a growing table from start to end, its rows
// carry no more than one file link each, and its largest page no more links than
// a request may sign (rules.ts).

beforeAll(() => {
  // The periods in ./samples are the first half of this year.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-30T16:00:00Z") });
  // Every permission, so a new one doesn't break the test.
  setPolicyHooks({ can: () => true, scope: () => "all" });
});
afterAll(() => {
  setPolicyHooks(null);
  vi.useRealTimers();
});
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("what a GET route reads", () => {
  it.each(readRoutes.filter((route) => !(route in cannotAnswer)))("%s", async (route) => {
    const asked: Asked[] = [];
    for (const query of queriesOf(route)) {
      const few = await callRoute(route, query, FEW), many = await callRoute(route, query, MANY);
      asked.push({ query, few, many, largest: linksIn(many.body) ? await largestPage(route, query) : undefined });
    }
    const problem = problemOf(route, asked);
    // Said in full: a compared text is cut short.
    expect(problem, problem).toBe("");
  });

  it.each(Object.entries(listedRoutes))("%s names only routes the app has, in order", (_, routes) => {
    expect(strays(routes, (route) => readRoutes.includes(route))).toEqual([]);
  });

  it("set-up-tables.ts names only tables the app has, in order", () => {
    expect(strays(setUpTables, isTable)).toEqual([]);
  });
});
