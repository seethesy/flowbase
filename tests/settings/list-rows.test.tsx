import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fallbackSettings, type ListValue } from "../../shared/settings";
import { ListValues } from "../../src/features/settings/lists/list-values";

// A list's rows on Company settings › Setup › Lists. Invented names only.
const api = vi.hoisted(() => ({
  order: vi.fn(), renameValue: vi.fn(), setArchived: vi.fn(), addValue: vi.fn(), deleteValue: vi.fn(), deleteArchived: vi.fn(),
}));
const value = (id: string, label: string, rest: Partial<ListValue> = {}): ListValue =>
  ({ ...fallbackSettings.lists.event_type[0], id, label, archived: false, builtIn: false, ...rest });
const lists = {
  ...fallbackSettings.lists,
  event_type: [
    value("1", "Wedding"), value("2", "Corporate"), value("3", "Internal", { builtIn: true }),
    value("4", "Brunch", { archived: true }), value("5", "Gala", { archived: true }),
  ],
};
vi.mock("../../src/services/settings", () => ({ settingsApi: api, useBusinessSettings: () => ({ ...fallbackSettings, lists }) }));

const button = (name: string) => screen.getByRole("button", { name });
const openArchived = () => fireEvent.click(screen.getByRole("button", { name: /^Archived/ }));
const dialog = () => screen.findByRole("alertdialog");

describe("a list's rows", () => {
  beforeEach(() => {
    for (const call of Object.values(api)) call.mockReset().mockResolvedValue(null);
    render(<ListValues listKey="event_type" />);
  });

  it("have a handle, Rename and Archive, and no Delete; a built-in value has none of them", () => {
    const [first, , builtIn] = within(screen.getByRole("list", { name: "Event Types" })).getAllByRole("listitem");
    expect(within(first).getAllByRole("button").map((each) => each.getAttribute("aria-label")))
      .toEqual(["Reorder Wedding. Drag, or press the arrow keys.", "Rename Wedding", "Archive Wedding"]);
    expect(within(first).getAllByRole("button").map((each) => each.getAttribute("title")))
      .toEqual(["Reorder Wedding. Drag, or press the arrow keys.", "Rename Wedding", "Archive Wedding"]);
    expect(builtIn).toHaveTextContent("Internal");
    expect(within(builtIn).queryByRole("button", { name: /^(Reorder|Rename|Archive|Delete) / })).toBeNull();
  });

  it("save the whole list's order, with the built-in and archived values after the moved ones", async () => {
    await act(async () => { fireEvent.keyDown(button("Reorder Wedding. Drag, or press the arrow keys."), { key: "ArrowDown" }); });
    expect(api.order).toHaveBeenCalledWith("event_type", ["2", "1", "3", "4", "5"]);
    expect(screen.getByText("Order saved.")).toBeInTheDocument();
  });

  it("rename in place", async () => {
    fireEvent.click(button("Rename Corporate"));
    fireEvent.change(screen.getByRole("textbox", { name: "New Name for Corporate" }), { target: { value: "Company" } });
    await act(async () => { fireEvent.click(button("Save")); });
    expect(api.renameValue).toHaveBeenCalledWith("2", "Company");
  });

  it("keep archived values folded away, each with Restore and Delete", async () => {
    expect(screen.queryByText("Brunch")).toBeNull();
    expect(button("Archived 2 hidden from new records")).toHaveAttribute("aria-expanded", "false");
    openArchived();
    await act(async () => { fireEvent.click(button("Restore Brunch")); });
    expect(api.setArchived).toHaveBeenCalledWith("4", false);
    expect(button("Delete Gala")).toBeInTheDocument();
  });

  it("delete an archived value only once confirmed", async () => {
    openArchived();
    fireEvent.click(button("Delete Brunch"));
    const asked = await dialog();
    expect(asked).toHaveTextContent("Delete Brunch for good?");
    expect(asked).toHaveTextContent("Records that already use it keep the text. This cannot be undone.");
    await act(async () => { fireEvent.click(within(asked).getByRole("button", { name: "Cancel" })); });
    expect(api.deleteValue).not.toHaveBeenCalled();
    fireEvent.click(button("Delete Brunch"));
    const again = await dialog();
    await act(async () => { fireEvent.click(within(again).getByRole("button", { name: "Delete" })); });
    expect(api.deleteValue).toHaveBeenCalledWith("4");
    expect(await screen.findByText("Brunch deleted.")).toBeInTheDocument();
  });

  it("delete every archived value after one confirmation", async () => {
    fireEvent.click(button("Delete All"));
    const asked = await dialog();
    expect(asked).toHaveTextContent("Delete all 2 archived values for good?");
    expect(asked).toHaveTextContent("Records that already use them keep the text. This cannot be undone.");
    await act(async () => { fireEvent.click(within(asked).getByRole("button", { name: "Delete All" })); });
    expect(api.deleteArchived).toHaveBeenCalledWith("event_type");
  });
});
