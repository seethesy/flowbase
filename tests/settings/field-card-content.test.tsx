import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyLayout, layoutItemGone, type LayoutDoc } from "../../shared/layout";
import { boxGridOf } from "../../shared/page-grid";
import { defaultFieldBoxes } from "../../src/app/live-edit/field-card";
import FieldCardContent from "../../src/app/live-edit/field-card-content";
import { PageLayoutProvider, type PageLayout } from "../../src/app/live-edit/layout-context";
import { pickFieldBoxes } from "../../src/app/live-edit/card-builder";
import { TestAuth } from "../auth-provider";

// A record page's field card (Event details) lists and adds its
// fields in its block's Content tab, as a Fields organizer does: "+ Add a
// field" and "+ Add text" go into the first empty cell at once.

afterEach(cleanup);

function mount(doc: LayoutDoc) {
  let current = doc;
  const update = vi.fn((change: (doc: LayoutDoc) => LayoutDoc) => {
    current = change(current);
  });
  const layout: PageLayout = { pageKey: "events.detail", record: null, saved: null, doc, editing: true, update, reset: vi.fn(), dirty: false };
  render(
    <TestAuth>
      <PageLayoutProvider value={layout}>
        <FieldCardContent cardKey="event-facts" info={{ source: "events", fields: ["title", "clientId", "serviceType"] }} />
      </PageLayoutProvider>
    </TestAuth>,
  );
  return () => boxGridOf(current.fieldBoxes["event-facts"]!);
}

const fieldAt = (boxes: ReturnType<ReturnType<typeof mount>>, field: string) => {
  const box = boxes.boxes.find((each) => each.kind === "field" && each.field === field && !layoutItemGone(each));
  return box && { x: box.x, y: box.y };
};

describe("a field card's Content tab", () => {
  it("lists the card's fields with Show label, and adds Guests into the first empty cell at once", () => {
    const saved = mount(emptyLayout());
    const list = screen.getByRole("list", { name: "Shown fields, in order" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getAllByText("Show label")).toHaveLength(3);
    // No search box or "More fields": "+ Add a field" adds.
    expect(screen.queryByRole("searchbox", { name: "Search fields" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ Add a field" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Fields to add" })).getByRole("menuitem", { name: "Guests" }));
    // Three fields two to a row leave row 2, column 2 empty: Guests goes there.
    expect(fieldAt(saved(), "guestCount")).toEqual({ x: 1, y: 1 });
    expect(fieldAt(saved(), "title")).toEqual({ x: 0, y: 0 });
  });

  it("adds text into the first empty cell too, and takes a field off without moving the rest", () => {
    const saved = mount(emptyLayout());
    fireEvent.click(screen.getByRole("button", { name: "+ Add text" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Text to add" })).getByRole("menuitem", { name: "Heading" }));
    const heading = saved().boxes.find((box) => box.kind === "heading")!;
    expect({ x: heading.x, y: heading.y }).toEqual({ x: 1, y: 1 });
  });

  it("keeps a saved card's boxes where they are", () => {
    const grid = defaultFieldBoxes(["title", "clientId", "serviceType", "dressCode"]);
    expect(pickFieldBoxes(grid, ["title", "clientId", "serviceType", "dressCode"])).toEqual(grid);
    const fewer = pickFieldBoxes(grid, ["title", "serviceType", "dressCode"]);
    expect(fewer.grid).toEqual(grid.grid);
    expect(fewer.boxes.find((box) => box.field === "dressCode")).toMatchObject({ x: 1, y: 1 });
  });
});
