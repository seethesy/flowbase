import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import type { Actor } from "../../shared/access";
import type { LayoutBlock } from "../../shared/layout";
import { emptyNavHidden, setNavHidden } from "../../shared/nav-visibility";
import { roleSeesNothing } from "../../src/app/live-edit/page-grid";
import { setNavLayout, visibleGroups } from "../../src/app/navigation";
import { RecordLoadError } from "../../src/components/shared";

// A page with nothing for the viewer's role says so, and a heading
// with no tab for the role (its Overview aside) is hidden. A 403 on
// a record page is a no-access page, not a red error line.

const actor = (role: Actor["role"]): Actor => ({ userId: "71600000-0000-4000-8000-000000000001", role });
const partTime = actor("part_time_staff");
const headings = (who: Actor) => visibleGroups(who).map((group) => group.copyId);
const builtin = (id: string, visibleTo?: string[]): LayoutBlock =>
  ({ kind: "builtin", id, x: 0, y: 0, w: 12, h: 8, ...(visibleTo ? { visibleTo } : {}) }) as LayoutBlock;
const text = { kind: "text", id: "t1", variant: "body", text: "Hello", x: 0, y: 0, w: 12, h: 2 } as unknown as LayoutBlock;

afterEach(() => {
  setNavLayout(null);
  setNavHidden(emptyNavHidden());
});

describe("Nothing here for your role", () => {
  const rendered = new Set(["table", "notes"]);
  it("shows when every part is hidden from the role", () => {
    expect(roleSeesNothing("sales.overview", [builtin("table", ["admin"]), builtin("notes", ["admin"])], rendered, "staff")).toBe(true);
    // The Admin still sees the page.
    expect(roleSeesNothing("sales.overview", [builtin("table", ["admin"])], rendered, "admin")).toBe(false);
  });
  it("shows when the code left the content out for the role (withheld) and nothing else shows", () => {
    expect(roleSeesNothing("sales.overview", [], new Set(), "staff", true)).toBe(true);
    // A card or text the Admin placed that the role sees keeps the page.
    expect(roleSeesNothing("sales.overview", [text], new Set(), "staff", true)).toBe(false);
    expect(roleSeesNothing("sales.overview", [builtin("table", ["admin"]), builtin("notes")], rendered, "staff")).toBe(false);
  });
  it("doesn't show for a page that is only empty for now (loading, another tab) or empty by design", () => {
    expect(roleSeesNothing("sales.overview", [builtin("table")], new Set(), "staff")).toBe(false);
    expect(roleSeesNothing("sales.overview", [], new Set(), "staff")).toBe(false);
  });
});

describe("headings with no tab for the role", () => {
  it("hides a heading left with none of its tabs, e.g. when they moved under another heading", () => {
    expect(headings(partTime)).toContain("sales");
    setNavLayout({
      version: 1,
      groups: [
        { id: "sales", tabs: [{ id: "pipeline" }] },
        { id: "events", tabs: [{ id: "network", from: "sales" }, { id: "time-tracking", from: "sales" }] },
      ],
    });
    // Part-time Staff can open none of Sales' other tabs where they sit now.
    expect(headings(partTime)).not.toContain("sales");
    expect(visibleGroups(partTime).find((group) => group.copyId === "events")?.tabs.map((tab) => tab.copyId)).toEqual(
      expect.arrayContaining(["network", "time-tracking"]),
    );
  });
  it("hides a heading whose tabs are all hidden for the role", () => {
    setNavHidden({ ...emptyNavHidden(), part_time_staff: ["sales.time-tracking"] });
    expect(headings(partTime)).not.toContain("sales");
    expect(headings(actor("staff"))).toContain("sales");
  });
});

describe("no-access record page", () => {
  const reference = "7f3a91c2-0000-4000-8000-000000000717";
  const show = (load: { error?: string; errorStatus?: number; errorReference?: string }, unseen = false) =>
    render(
      <MemoryRouter>
        <RecordLoadError load={load} unseen={unseen} backTo="/sales/network" title="You can't open this client" trail={<a href="/back">All clients</a>} />
      </MemoryRouter>,
    );
  it("a 403 shows the message, Back and the reference in a small line, not an alert", () => {
    show({ error: `You don't have access to this. Reference: ${reference}`, errorStatus: 403, errorReference: reference });
    expect(screen.getByRole("heading", { name: "You can't open this client" })).toBeTruthy();
    expect(screen.getByText("Ask an Admin if you need it.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe("/sales/network");
    expect(screen.getByText(`Reference ${reference}`).className).toContain("no-access__reference");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("a 404 is the same card where it may only mean the person can't see the record", () => {
    show({ error: `Event not found. Reference: ${reference}`, errorStatus: 404, errorReference: reference }, true);
    expect(screen.getByRole("heading", { name: "You can't open this client" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("any other 404 still shows the error text", () => {
    show({ error: `Client not found. Reference: ${reference}`, errorStatus: 404, errorReference: reference });
    expect(screen.getByRole("alert").textContent).toContain("Client not found.");
  });
  it("a 500 still shows the error text", () => {
    show({ error: `Something went wrong. Reference: ${reference}`, errorStatus: 500, errorReference: reference });
    expect(screen.getByRole("alert").textContent).toBe(`Something went wrong. Reference: ${reference}`);
    expect(screen.getByRole("link", { name: "All clients" })).toBeTruthy();
    expect(screen.queryByTestId("no-access")).toBeNull();
  });
});
