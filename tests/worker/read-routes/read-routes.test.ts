import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import { setPolicyHooks } from "../../../shared/policy";
import { callRoute, queriesOf, readRoutes, repeated } from "./call-route";
import { cannotAnswer } from "./cannot-answer";

// Every GET route the app has, asked with 20 and with 60 made-up rows in every
// table (stand-in-db.ts): more rows must not mean more statements.
const FEW = 20, MANY = 60;
const review = "A changed sample in tests/worker/read-routes needs a reviewer's eye: it can hide what this test looks for.";

// Every permission, so a new one doesn't break the test.
beforeAll(() => setPolicyHooks({ can: () => true, scope: () => "all" }));
afterAll(() => setPolicyHooks(null));
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const calls = readRoutes.filter((route) => !(route in cannotAnswer)).flatMap((route) => queriesOf(route).map((query) => ({ route, query, name: query ? `${route}?${query}` : route })));

type Call = (typeof calls)[number];

// What is wrong with a route's reads, in words; empty when nothing is.
async function problemOf({ route, query, name }: Call): Promise<string> {
  const few = await callRoute(route, query, FEW);
  const many = await callRoute(route, query, MANY);
  const refused = [few, many].find((answer) => answer.status !== 200);
  if (refused) return `GET ${name} answered ${refused.status}, not 200: ${refused.failure?.stack ?? refused.body}\n`
    + `Give it what it needs in tests/worker/read-routes/samples: its query string, a column's value or the rows of a plain SQL statement. ${review}`;
  if (many.statements.length > few.statements.length) return `GET ${name} ran ${few.statements.length} statements with ${FEW} rows and ${many.statements.length} with ${MANY}. This one repeats:\n${repeated(few.statements, many.statements)}\n`
    + `Ask once for all the rows (where id in (…), then put them together by id), not once per row. ${review}`;
  return "";
}

describe("what a GET route reads", () => {
  it.each(calls)("$name", async (call) => {
    expect(await problemOf(call)).toBe("");
  });

  it("knows only routes the app has among those that can't answer", () => {
    expect(Object.keys(cannotAnswer).filter((route) => !readRoutes.includes(route))).toEqual([]);
  });
});
