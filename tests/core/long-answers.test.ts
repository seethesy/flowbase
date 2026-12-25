import { beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";

const { authFetch, reportDiagnostic } = vi.hoisted(() => ({ authFetch: vi.fn(), reportDiagnostic: vi.fn() }));
vi.mock("../../src/services/auth", () => ({ authFetch }));
vi.mock("../../src/observability", () => ({ reportDiagnostic }));

import { allPages, request, requestPage } from "../../src/services/core";

const rows = (count: number) => Array.from({ length: count }, (_, id) => ({ id, name: `Client ${id}` }));
const answer = (body: unknown, headers?: Record<string, string>) => authFetch.mockImplementation(async () => Response.json(body, { headers }));
const anything = z.unknown();
const id = "36000000-0000-4000-8000-0000000000aa";

beforeEach(() => { reportDiagnostic.mockClear(); });

it("reports an answer of more than 1,000 rows once per route, with the route and the number alone", async () => {
  answer(rows(1001));
  await request(anything, "/api/long-list?search=synthetic");
  await request(anything, "/api/long-list");
  expect(reportDiagnostic.mock.calls).toEqual([
    ["An answer of more than 1,000 rows isn't paged: /api/long-list", { route: "/api/long-list", rows: "1001" }],
  ]);
  // The same under `rows`, and an address names no record.
  answer({ rows: rows(1001), total: 1001 });
  await request(anything, `/api/events/${id}/long-table`);
  expect(reportDiagnostic.mock.calls[1]).toEqual(
    ["An answer of more than 1,000 rows isn't paged: /api/events/:id/long-table", { route: "/api/events/:id/long-table", rows: "1001" }]);
});

it("reports no shorter list, no page and no import", async () => {
  answer(rows(1000));
  await request(anything, "/api/short-list");
  answer(rows(500), { "X-Has-More": "true", "X-Next-Cursor": "next" });
  expect(await requestPage(anything, "/api/paged-list")).toMatchObject({ next: "next" });
  answer({ rows: rows(1001) });
  await request(anything, "/api/imports/clients/preview", "POST", {});
  expect(reportDiagnostic).not.toHaveBeenCalled();
});

it("reports a picker that stops before the last page", async () => {
  answer(rows(2), { "X-Has-More": "true", "X-Next-Cursor": "next" });
  expect(await allPages((cursor) => requestPage(anything, `/api/endless-list?cursor=${cursor ?? ""}`))).toHaveLength(100);
  expect(reportDiagnostic.mock.calls).toEqual([["A picker stopped after 50 pages: /api/endless-list", { route: "/api/endless-list", rows: "100" }]]);
  // One that ends with its fiftieth page is complete.
  let page = 0;
  authFetch.mockImplementation(async () => Response.json(rows(2), { headers: ++page < 50 ? { "X-Has-More": "true", "X-Next-Cursor": "next" } : { "X-Has-More": "false" } }));
  expect(await allPages(() => requestPage(anything, "/api/whole-list"))).toHaveLength(100);
  expect(reportDiagnostic).toHaveBeenCalledTimes(1);
});
