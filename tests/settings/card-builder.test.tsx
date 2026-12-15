import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import {
  CardContent,
  cardSaveProblem,
  pickedFields,
  switchDisplay,
  withPickedFields,
} from "../../src/app/live-edit/card-builder";
import { cardConfigSchema, type CardConfig } from "../../shared/layout";
import { TestAuth } from "../auth-provider";

// A card's Content tab: one Fields picker for Table and
// Boxes, every change applied at once, "Not applied yet" with a reason while
// the settings are incomplete, and an existing card's config round-trips
// unchanged.

const eventsTable: CardConfig = cardConfigSchema.parse({
  title: "Upcoming events",
  source: { type: "list", list: "events" },
  filters: [{ field: "status", op: "is_not", value: "lost" }],
  sort: { field: "date", dir: "desc" },
  limit: 5,
  display: { type: "table", columns: [{ key: "title", width: 180 }, { key: "date" }] },
});
const boxesCard: CardConfig = cardConfigSchema.parse({
  title: "Facts",
  source: { type: "record" },
  // On the card's own grid: the heading across both columns, the
  // fields side by side below it.
  display: {
    type: "boxes",
    grid: { rows: [{ height: 600, cols: [5000, 5000], merges: [{ x: 0, w: 2 }] }, { height: 600, cols: [5000, 5000] }] },
    boxes: [
      { id: "heading-1", kind: "heading", text: "About", x: 0, y: 0, w: 2, h: 1 },
      { id: "field-1", kind: "field", field: "name", x: 0, y: 1, w: 1, h: 1 },
      { id: "field-2", kind: "field", field: "email", x: 1, y: 1, w: 1, h: 1 },
    ],
  },
});

describe("card fields", () => {
  it("reads and sets the picked fields of both displays without touching the rest", () => {
    expect(pickedFields(eventsTable)).toEqual(["title", "date"]);
    expect(pickedFields(boxesCard)).toEqual(["name", "email"]);
    // Same fields back: the very same config.
    expect(withPickedFields(eventsTable, pickedFields(eventsTable))).toEqual(eventsTable);
    expect(withPickedFields(boxesCard, pickedFields(boxesCard))).toEqual(boxesCard);
    // Columns keep their widths when reordered; a new one joins at the end.
    expect(withPickedFields(eventsTable, ["date", "title", "status"]).display).toEqual({
      type: "table",
      columns: [{ key: "date" }, { key: "title", width: 180 }, { key: "status" }],
    });
    // Unpicking a field box keeps text boxes and the other field's place.
    const fewer = withPickedFields(boxesCard, ["email"]);
    expect(fewer.display.type === "boxes" && fewer.display.boxes.map((box) => box.id)).toEqual(["heading-1", "field-2"]);
    // A newly picked field goes into the first empty cell: name's.
    const back = withPickedFields(fewer, ["email", "phone"]);
    expect(back.display.type === "boxes" && back.display.boxes.find((box) => box.field === "phone")).toMatchObject({ x: 0, y: 1, w: 1, h: 1 });
    // With no empty cell, a new one-column row at the bottom.
    const more = withPickedFields(boxesCard, ["name", "email", "phone"]);
    expect(more.display.type === "boxes" && more.display.grid?.rows).toHaveLength(3);
    expect(more.display.type === "boxes" && more.display.boxes.find((box) => box.field === "phone")).toMatchObject({ x: 0, y: 2, w: 1, h: 1 });
  });

  it("carries the picked fields across Table | Boxes", () => {
    expect(switchDisplay(eventsTable, "table")).toBe(eventsTable);
    const boxes = switchDisplay(eventsTable, "boxes");
    expect(pickedFields(boxes)).toEqual(["title", "date"]);
    expect(pickedFields(switchDisplay(boxes, "table"))).toEqual(["title", "date"]);
  });

  it("gives a reason a change isn't applied yet", () => {
    expect(cardSaveProblem(eventsTable, "events")).toBeNull();
    expect(cardSaveProblem(eventsTable, null)).toMatch(/source/);
    // A card's heading can be deleted.
    expect(cardSaveProblem({ ...eventsTable, title: "" }, "events")).toBeNull();
    expect(cardSaveProblem(withPickedFields(eventsTable, []), "events")).toMatch(/at least one field/);
    // A text box alone isn't a field.
    expect(cardSaveProblem(withPickedFields(boxesCard, []), "staff")).toMatch(/at least one field/);
  });
});

// The page keeps the applied card, as the page grid editor does.
function Applied({ initial, onChange }: { initial: CardConfig; onChange: (card: CardConfig) => void }) {
  const [card, setCard] = useState(initial);
  return (
    <CardContent
      card={card}
      recordSource={null}
      onChange={(next) => {
        setCard(next);
        onChange(next);
      }}
    />
  );
}

function mount(card: CardConfig, onChange: (card: CardConfig) => void) {
  render(
    <QueryClientProvider client={queryClient}>
      <TestAuth role="admin">
        <MemoryRouter>
          <Applied initial={card} onChange={onChange} />
        </MemoryRouter>
      </TestAuth>
    </QueryClientProvider>,
  );
}

describe("the card's Content tab", () => {
  beforeEach(() => {
    queryClient.clear();
    vi.mocked(fetch).mockImplementation(async (input) => {
      const path = String(input);
      if (path.startsWith("/api/events"))
        return Response.json([{ id: "e1", title: "Synthetic gala", date: "2026-12-01", status: "booked" }]);
      return Response.json([]);
    });
  });

  it("opens an existing card filled in and applies a change at once", async () => {
    const onChange = vi.fn();
    mount(eventsTable, onChange);
    const content = screen.getByRole("group", { name: "Card content" });
    expect(within(content).getByLabelText("Title")).toHaveProperty("value", "Upcoming events");
    // No "Display as": a Table's fields are its columns.
    expect(within(content).queryByRole("radio", { name: "Table" })).toBeNull();
    expect(within(content).queryByText("Display as")).toBeNull();
    expect(within(content).getByRole("checkbox", { name: "Show Event" })).toHaveProperty("checked", true);
    expect(within(content).getByRole("spinbutton", { name: "Row limit" })).toHaveProperty("value", "5");
    expect(within(content).getAllByRole("combobox", { name: "Filter field" })).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(within(content).getByLabelText("Title"), { target: { value: "Next events" } });
    expect(onChange).toHaveBeenLastCalledWith({ ...eventsTable, title: "Next events" });
    // The title can't be deleted; cleared, it says Save changes is refused.
    expect(within(content).queryByRole("button", { name: "Delete heading" })).toBeNull();
    fireEvent.change(within(content).getByLabelText("Title"), { target: { value: " " } });
    expect(within(content).getByRole("alert").textContent).toBe("Enter a title. Save changes is refused until this organizer has one.");
  });

  it("previews picked fields and holds a change back with a reason when none is picked", async () => {
    const onChange = vi.fn();
    mount(withPickedFields(eventsTable, ["title"]), onChange);
    const content = screen.getByRole("group", { name: "Card content" });
    const preview = within(content).getByRole("region", { name: "Preview" });
    await waitFor(() => expect(within(preview).getByText("Synthetic gala")).toBeTruthy());
    fireEvent.click(within(content).getByRole("checkbox", { name: "Show Event" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(within(content).getByText("Not applied yet: Pick at least one field to show.")).toBeTruthy();
    // A Table's Columns list is a built-in table's: checking a "Not
    // shown" entry adds it, and applies with that column.
    expect(within(content).getByRole("group", { name: "Columns" })).toBeTruthy();
    expect(within(content).queryByRole("searchbox", { name: "Search fields" })).toBeNull();
    expect(within(within(content).getByRole("list", { name: "Not shown" })).getByRole("checkbox", { name: "Show Date" })).toBeTruthy();
    fireEvent.click(within(content).getByRole("checkbox", { name: "Show Date" }));
    expect(pickedFields(onChange.mock.lastCall?.[0])).toEqual(["date"]);
  });
});
