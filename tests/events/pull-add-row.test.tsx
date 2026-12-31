import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { TestAuth } from "../auth-provider";
import { PullAddRow, PullWarning } from "../../src/features/events/event-pull-list";

// The pull list's type-ahead add row and its warning icon.
// The row adds to its tab's list; there is no Category.
const inventory = [
  { id: "a0000000-0000-4000-8000-000000000001", name: "Chafing dish", kind: "rental", subtype: "equipment", totalQuantity: 12 },
  { id: "a0000000-0000-4000-8000-000000000002", name: "Gold chafer", kind: "rental", subtype: "decor", totalQuantity: 4 },
  { id: "a0000000-0000-4000-8000-000000000003", name: "Vase", kind: "rental", subtype: "decor", totalQuantity: 30 },
];

function setup(list: "rental" | "bar" | "misc" = "rental") {
  const onAdd = vi.fn(async () => true);
  render(<TestAuth><PullAddRow list={list} inventory={inventory} onAdd={onAdd} /></TestAuth>);
  return { onAdd, user: userEvent.setup() };
}

it("lists matching items with their on-hand count; Enter picks the first, Tab goes to Quantity, then Notes, and Enter adds", async () => {
  const { onAdd, user } = setup();
  await user.click(screen.getByRole("combobox", { name: "Item Name" }));
  await user.keyboard("chaf");
  const options = screen.getAllByRole("option");
  expect(options.map((o) => o.textContent)).toEqual([
    "Chafing dishEquipment · 12 on hand",
    "Gold chaferDecor · 4 on hand",
    'Add "chaf" as a line without an item',
  ]);
  expect(options[0]).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{Enter}");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(screen.getByRole("combobox", { name: "Item Name" })).toHaveValue("Chafing dish");
  await user.tab();
  expect(screen.getByLabelText("Quantity")).toHaveFocus();
  await user.keyboard("4");
  await user.tab();
  expect(screen.getByLabelText("Notes")).toHaveFocus();
  await user.keyboard("spare fuel{Enter}");
  expect(onAdd).toHaveBeenCalledWith({
    list: "rental",
    itemId: inventory[0].id,
    name: "",
    quantity: 4,
    notes: "spare fuel",
  });
  // Ready for the next line: cleared, focus back on Item Name.
  expect(screen.getByLabelText("Quantity")).toHaveValue("");
  expect(screen.getByRole("combobox", { name: "Item Name" })).toHaveFocus();
  expect(screen.getByRole("combobox", { name: "Item Name" })).toHaveValue("");
});

it("moves the highlight with the arrow keys and adds to the open tab's list", async () => {
  const { onAdd, user } = setup("misc");
  await user.click(screen.getByRole("combobox", { name: "Item Name" }));
  await user.keyboard("chaf{ArrowDown}");
  expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{ArrowUp}{ArrowUp}{Enter}{Enter}");
  expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ list: "misc", itemId: inventory[1].id, quantity: null }));
});

it("highlights the first match when the Inventory loads after the typing, so Enter picks it", async () => {
  const onAdd = vi.fn(async () => true);
  const row = (loaded: typeof inventory) => <TestAuth><PullAddRow list="rental" inventory={loaded} onAdd={onAdd} /></TestAuth>;
  const { rerender } = render(row([]));
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Item Name" }));
  await user.keyboard("chaf");
  rerender(row(inventory));
  expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
  await user.keyboard("{Enter}");
  expect(screen.getByRole("combobox", { name: "Item Name" })).toHaveValue("Chafing dish");
  expect(onAdd).not.toHaveBeenCalled();
});

it("has no Category: the line goes on the open tab's list whatever the item", async () => {
  const { onAdd, user } = setup("bar");
  expect(screen.queryByRole("combobox", { name: "Category" })).toBeNull();
  await user.click(screen.getByRole("combobox", { name: "Item Name" }));
  await user.keyboard("vase{Enter}{Enter}");
  expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ list: "bar", itemId: inventory[2].id }));
});

it("adds a typed name that matches no item as an unlinked line", async () => {
  const { onAdd, user } = setup();
  await user.click(screen.getByRole("combobox", { name: "Item Name" }));
  await user.keyboard("Balloon arch kit");
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(['Add "Balloon arch kit" as a line without an item']);
  expect(screen.getByRole("option")).toHaveAttribute("aria-selected", "false");
  await user.keyboard("{Enter}");
  expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ itemId: null, name: "Balloon arch kit" }));
});

it("closes the suggestions on Escape so Enter adds the typed name", async () => {
  const { onAdd, user } = setup();
  await user.click(screen.getByRole("combobox", { name: "Item Name" }));
  await user.keyboard("Vas{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  await user.keyboard("{Enter}");
  expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ itemId: null, name: "Vas" }));
});

it("names the warning icon with its reason", () => {
  render(<TestAuth><PullWarning>Not linked to an Inventory item.</PullWarning></TestAuth>);
  expect(screen.getByRole("img", { name: "Not linked to an Inventory item." })).toHaveAttribute("tabindex", "0");
});

it("lists every item by name as soon as the box has the focus, before anything is typed", async () => {
  const { user } = setup();
  expect(screen.queryByRole("listbox")).toBeNull();
  await user.tab();
  expect(screen.getByRole("combobox", { name: "Item Name" })).toHaveFocus();
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
    "Chafing dishEquipment · 12 on hand", "Gold chaferDecor · 4 on hand", "VaseDecor · 30 on hand",
  ]);
  expect(screen.getAllByRole("option").every((o) => o.getAttribute("aria-selected") === "false")).toBe(true);
});

it("adds what was typed from the list's last row, beside items that only partly match", async () => {
  const { onAdd, user } = setup();
  await user.click(screen.getByRole("combobox", { name: "Item Name" }));
  await user.keyboard("Vase stand");
  await user.click(screen.getByRole("option", { name: 'Add "Vase stand" as a line without an item' }));
  expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ itemId: null, name: "Vase stand" }));
});

it("offers no such row for a name that is an item's", async () => {
  const { user } = setup();
  await user.click(screen.getByRole("combobox", { name: "Item Name" }));
  await user.keyboard("vase");
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["VaseDecor · 30 on hand"]);
});

it("unlinks a picked item when its text changes, and lists everything again on a click", async () => {
  const { onAdd, user } = setup();
  const box = screen.getByRole("combobox", { name: "Item Name" });
  await user.click(box);
  await user.click(screen.getByRole("option", { name: /^Vase/ }));
  expect(box).toHaveValue("Vase");
  expect(screen.queryByRole("listbox")).toBeNull();
  await user.click(box);
  expect(screen.getAllByRole("option")).toHaveLength(3);
  await user.type(box, " (blue){Enter}");
  expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ itemId: null, name: "Vase (blue)" }));
});
