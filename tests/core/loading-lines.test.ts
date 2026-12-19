import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkFiles, findLoadingLines, isChecked } from "../../scripts/check-loading-lines.mjs";

// `npm run check:loading` (verify, CI's static job): screens load with the
// shared placeholders; only document and print views and buttons keep a
// "Loading…" indicator.
describe("loading line check", () => {
  it("fails on a bare Loading line, a LoadingIndicator or a spinner in a screen", () => {
    const screen = [
      'if (!list.data) return <p className="muted"><T id="x.loading">Loading…</T></p>;',
      "{!rows ? <LoadingIndicator /> : <Table />}",
      'return <span className="loading-spinner" aria-hidden="true" />;',
      'const text = "Loading orders...";',
    ].join("\n");
    expect(findLoadingLines("src/features/orders/orders.tsx", screen)).toEqual([
      "src/features/orders/orders.tsx:1 a \"Loading…\" line (use the matching placeholder)",
      "src/features/orders/orders.tsx:2 a LoadingIndicator (use the matching placeholder)",
      "src/features/orders/orders.tsx:3 a spinner (use the matching placeholder)",
      "src/features/orders/orders.tsx:4 a \"Loading…\" line (use the matching placeholder)",
    ]);
  });

  it("passes the placeholders, comments, in-button states and other words", () => {
    const screen = [
      "// Shows Loading… until the rows arrive.",
      "{!rows ? <TablePlaceholder columns={columns} /> : <Table />}",
      "<Button disabled={saving}>{saving ? <T id=\"x.saving\">Saving…</T> : \"Save\"}</Button>",
      "const loading = !rows;",
    ].join("\n");
    expect(findLoadingLines("src/features/orders/orders.tsx", screen)).toEqual([]);
  });

  it("allows print routes in the router, but no other route", () => {
    expect(findLoadingLines("src/app/router.tsx", '{ path: "/print/x", element: <Suspense fallback={<LoadingIndicator label="Loading document…" />}><X /></Suspense> },')).toEqual([]);
    expect(findLoadingLines("src/app/router.tsx", '{ path: "/x", element: <Suspense fallback={<LoadingIndicator />}><X /></Suspense> },')).toHaveLength(1);
  });

  it("checks screen code under src only", () => {
    expect(isChecked("src/features/leads/lead-inbox.tsx")).toBe(true);
    expect(isChecked("src/vite-env.d.ts")).toBe(false);
    expect(isChecked("docs/page-layouts.md")).toBe(false);
    expect(isChecked("tests/core/loading-lines.test.ts")).toBe(false);
  });

  it("finds nothing in the app as it is", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src"], { encoding: "utf8" }).split("\n").filter(Boolean);
    expect(checkFiles(files, (file) => readFileSync(file, "utf8"))).toEqual([]);
  });
});
