import { describe, expect, it } from "vitest";
import {
  apiMounts,
  buildIndex,
  lazyImports,
  listDocs,
  mapProblems,
  namedImports,
  pageRoutes,
  resolveImport,
} from "../../scripts/repo-map.mjs";

// REPO_MAP.md: the generated repository index (docs/repo-index.md) and the
// map's coverage check.
describe("repository index generator", () => {
  it("reads single-line and multi-line router mounts", () => {
    const source = `app.route("/api/leads", leadRoutes(options));\n  app.route(\n    "/api/imports",\n    importRoutes({ withDb }),\n  );`;
    expect(apiMounts(source)).toEqual([
      { path: "/api/leads", factory: "leadRoutes" },
      { path: "/api/imports", factory: "importRoutes" },
    ]);
  });

  it("reads named, aliased and type imports", () => {
    const names = namedImports(`import { a, b as c } from "./x";\nimport {\n  type D,\n  e,\n} from "../y";`);
    expect([...names]).toEqual([["a", "./x"], ["c", "./x"], ["D", "../y"], ["e", "../y"]]);
  });

  it("reads lazy screens and page routes, including wrapped screens and redirects", () => {
    const source = [
      `const Leads = lazy(() =>\n  import("../features/leads/leads").then((module) => ({ default: module.LeadInbox })),\n);`,
      `{ path: "/print/x", element: <Suspense fallback={<LoadingIndicator label="…" />}><PrintX /></Suspense>, errorElement: <RouteError /> },`,
      `{ path: "/leads", element: <Leads /> },`,
      `{ path: "/old", element: <Navigate replace to="/new" /> },`,
    ].join("\n");
    expect([...lazyImports(source)]).toEqual([["Leads", "../features/leads/leads"]]);
    expect(pageRoutes(source)).toEqual([
      { path: "/print/x", screen: "PrintX" },
      { path: "/leads", screen: "Leads" },
      { path: "/old", redirect: "/new" },
    ]);
  });

  it("resolves an import to a file with its extension", () => {
    const files = new Set(["src/features/leads/leads.tsx", "worker/routes/leads/index.ts"]);
    const exists = (path: string) => files.has(path);
    expect(resolveImport("src/app/router.tsx", "../features/leads/leads", exists)).toBe("src/features/leads/leads.tsx");
    expect(resolveImport("worker/app.ts", "./routes/leads", exists)).toBe("worker/routes/leads/index.ts");
    expect(resolveImport("worker/app.ts", "./routes/gone", exists)).toBeNull();
  });

  it("builds the same index twice, with every router and screen found", () => {
    const first = buildIndex();
    expect(first.problems).toEqual([]);
    expect(buildIndex().text).toBe(first.text);
    expect(first.text).not.toContain("unresolved");
    expect(first.text).toContain("| `/api/marketing` | `marketingRoutes` | `worker/routes/home/marketing.ts` | home |");
    expect(first.text).toMatch(/\| `\/marketing\/influencers\/:id` \| `InfluencerPage` \| `src\/features\/home\/[\w-]+\.tsx` \| home \|/);
  });

  it("lists each area's files one to a line, as sorted full paths without counts", () => {
    const areas = buildIndex().text.split("## API")[0];
    const items = areas.split("\n").filter((line) => line.startsWith("  - "));
    for (const line of items) expect(line).toMatch(/^ {2}- `[^`]+`$/);
    expect(items).toContain("  - `src/features/events/calendar.tsx`");
    expect(items).toContain("  - `src/services/closeout.ts`");
    expect(items).toContain("  - `tests/e2e/events/`");
    expect(areas).not.toMatch(/\(\d+\)/);
    for (const group of areas.split(/\n(?! {2}- )/)) {
      const names = group.split("\n").slice(1);
      expect(names).toEqual([...names].sort());
    }
  });

  it("finds an area with no map row and a doc the map does not link", () => {
    const map = "| Leads | `leads` | … | [Leads](docs/features/leads.md) |\n";
    expect(mapProblems(map, ["leads", "sales"], ["docs/features/leads.md", "docs/features/sales.md"])).toEqual([
      "REPO_MAP.md has no Feature index row for the area `sales`",
      "REPO_MAP.md does not link docs/features/sales.md",
    ]);
    expect(listDocs()).toContain("docs/features/marketing.md");
  });
});
