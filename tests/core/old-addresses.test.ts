import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isRemovedAddress, removedAddresses } from "../fixtures/removed-addresses";

// The old addresses that only forwarded to a newer page are gone.
const router = readFileSync("src/app/router.tsx", "utf8");
const routePaths = [...router.matchAll(/\bpath: "([^"]+)"/g)].map((match) => match[1]);

describe("removed old addresses", () => {
  it("has no forwarding route left in the router", () => {
    expect(router).not.toMatch(/\bLegacyRoute\b/);
    // The signed-out sign-in page's address opens the first page once signed in.
    // Two old Marketing addresses: Marketing's Movies and Other Events open its
    // Events tab. Inventory's old Photos page opens the Photos card of Inventory.
    // A person's own profile is a tab of their Settings. Three old
    // Settings addresses: the former Collector health, Usage and Operations
    // pages open their Developer › Connections sub-tab.
    expect([...router.matchAll(/<Navigate\b[^>]*to="([^"]+)"/g)].map((match) => match[1])).toEqual([
      "/",
      "/marketing/events",
      "/marketing/events",
      "/inventory#photos",
      "/settings?tab=profile",
      "/developer/connections?tab=collector",
      "/developer/connections?tab=usage",
      "/developer/connections?tab=status",
    ]);
    // The ninth is Payroll's old address under Staffing: it opens Payroll, or Hours
    // for someone who can't open Payroll.
    expect(router.match(/<Navigate\b/g)).toHaveLength(9);
    expect(router).toMatch(/path: "\/staffing\/payroll", element: <PayrollRedirect \/>/);
    for (const path of removedAddresses)
      expect(routePaths, path).not.toContain(path.replace(/\/(cus-1|master_inventory)$/, "/:id"));
  });

  it("opens the old profile address on Settings' Profile tab", () => {
    expect(router).toMatch(/path: "\/profile", element: <Navigate replace to="\/settings\?tab=profile" \/>/);
  });

  it("tells removed addresses from the pages that stay", () => {
    for (const path of removedAddresses) expect(isRemovedAddress(path), path).toBe(true);
    for (const path of ["/clients/cli-1", "/events/overview", "/events/e-1", "/inventory/orders/o-1", "/inventory/counts/c-1",
      "/settings/imports/master_inventory", "/company-settings/imports", "/sales/network?view=venues", "/kitchen/ingredients"])
      expect(isRemovedAddress(path), path).toBe(false);
    expect(isRemovedAddress("/calendar?date=2026-09-17")).toBe(true);
    expect(isRemovedAddress("/crm/cus-7")).toBe(true);
  });

  // In the code: every in-app link the app writes (Link and TrailBackLink
  // `to`, navigate(), nav tabs, notification and approval links, Button pages
  // and hash URLs) points at a page that exists.
  it("leaves no in-app link to a removed address", () => {
    const files = ["src", "worker", "shared"].flatMap((folder) =>
      readdirSync(folder, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.(ts|tsx)$/.test(file))
        .map((file) => join(folder, file)),
    );
    const linkShaped = /(?:\b(?:to|href)=\{?\s*|\bto\(\s*|\bnavigate\(\s*|\b(?:link|page|to|url)\s*:\s*)["'`](\/[^"'`\s]*)|["'`]\/?#(\/[^"'`\s]*)/g;
    const found = files.flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(linkShaped)]
        .map((match) => match[1] ?? match[2])
        .filter((path) => isRemovedAddress(path))
        .map((path) => `${file}: ${path}`),
    );
    expect(found).toEqual([]);
  });
});
