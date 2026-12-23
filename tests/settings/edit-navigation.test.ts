import { afterEach, describe, expect, it } from "vitest";
import type { Location } from "react-router-dom";
import { allowEditorMove, blocksEditorMove, changedPageCount, trackChangedPages } from "../../src/app/live-edit/edit-navigation";
import { lastRecord, recordOf, rememberRecord } from "../../src/app/last-record";
import type { Staged } from "../../src/app/copy";

// While editing, the page can't navigate; the Page menu moves and
// changes stay staged across pages.

const at = (pathname: string, search = ""): Location => ({ pathname, search, hash: "", state: null, key: pathname });
const move = (from: string, to: string, historyAction: string) => ({ currentLocation: at(from), nextLocation: at(to), historyAction });
const none: Staged = { pending: {}, layoutPending: {}, navPending: null, navLayoutPending: null, palettePending: null };
const edit = { text: "x", defaultText: "y", placeholders: [] };

afterEach(() => localStorage.clear());

describe("moves while editing", () => {
  it("stops a push to another page the Page menu didn't make", () => {
    expect(blocksEditorMove(move("/", "/sales/pricing", "PUSH"), 1000)).toBe(true);
  });
  it("lets the Page menu's move, its redirects, Back and Forward and same-page tabs go on", () => {
    allowEditorMove(1000);
    expect(blocksEditorMove(move("/", "/sales/pricing", "PUSH"), 1500)).toBe(false);
    expect(blocksEditorMove(move("/", "/sales/pricing", "PUSH"), 5000)).toBe(true);
    expect(blocksEditorMove(move("/sales/pricing", "/", "POP"), 5000)).toBe(false);
    expect(blocksEditorMove(move("/leads/l-1", "/events/l-1", "REPLACE"), 5000)).toBe(false);
    expect(blocksEditorMove({ currentLocation: at("/company-settings/staff"), nextLocation: at("/company-settings/staff", "?tab=roles"), historyAction: "PUSH" }, 5000)).toBe(false);
  });
});

describe("changes staged across pages", () => {
  it("counts the pages the staged changes were made on, and forgets what is no longer staged", () => {
    let pages = trackChangedPages({}, { ...none, layoutPending: { "dashboard.home": null } }, "dashboard.home");
    expect(changedPageCount(pages)).toBe(1);
    // On Pricing: a wording edit and Pricing's layout.
    pages = trackChangedPages(pages, { ...none, layoutPending: { "dashboard.home": null, "sales.pricing": null }, pending: { "sales.pricing.title": edit } }, "sales.pricing");
    expect(pages).toEqual({ "layout:dashboard.home": "dashboard.home", "layout:sales.pricing": "sales.pricing", "copy:sales.pricing.title": "sales.pricing" });
    expect(changedPageCount(pages)).toBe(2);
    // Back on the Dashboard, the earlier entries keep their pages.
    pages = trackChangedPages(pages, { ...none, layoutPending: { "dashboard.home": null, "sales.pricing": null }, pending: { "sales.pricing.title": edit } }, "dashboard.home");
    expect(changedPageCount(pages)).toBe(2);
    // Save or Cancel (nothing staged) empties it.
    expect(changedPageCount(trackChangedPages(pages, none, "dashboard.home"))).toBe(0);
  });
});

describe("the record a record page opens", () => {
  const id = "53800000-0000-4000-8000-000000000001";
  it("remembers the last record viewed per kind", () => {
    expect(lastRecord("events")).toBeNull();
    rememberRecord(`/events/${id}/beo/x`);
    rememberRecord("/inventory/bar");
    expect(lastRecord("events")).toBe(id);
    expect(lastRecord("inventory")).toBeNull();
    expect(recordOf(`/clients/${id}`)).toEqual({ kind: "clients", id });
    expect(recordOf("/sales/pricing")).toBeNull();
  });
});
