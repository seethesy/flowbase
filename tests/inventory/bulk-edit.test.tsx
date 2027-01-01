import { TestAuth } from "../auth-provider";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { InventoryItem } from "../../shared/inventory";
import type { BulkEdit, BulkEditResult, BulkUndo } from "../../shared/inventory-bulk";
import type { Role } from "../../shared/access";
import { dismissToast, ToastHost } from "../../src/components/shared/toast";
import { BarList, InventoryList } from "../../src/features/inventory/inventory-lists";
import { chairs, consumable } from "../e2e/fixtures";

// Edit in the inventory tables' selection bar.

const id = (n: number) => `0d000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const supplies = { id: id(1), kind: "supply", name: "Test Supplies", sortOrder: 0, archivedAt: null };
const paper = { id: id(2), kind: "supply", name: "Test Paper", sortOrder: 1, archivedAt: null };
const seating = { id: id(3), kind: "rental", name: "Test Seating", sortOrder: 0, archivedAt: null };
const cups = { id: id(4), categoryId: paper.id, name: "Test Cups", sortOrder: 0, archivedAt: null };
const stools = { id: id(5), categoryId: seating.id, name: "Test Stools", sortOrder: 0, archivedAt: null };
const request = id(9);
const later = "2026-03-01T12:00:00.000Z";

const supply = (name: string, more: Partial<InventoryItem> = {}): InventoryItem =>
  ({ ...consumable(name, { subtype: "supply", onHand: 2 }), categoryId: supplies.id, typeId: null, ...more });
const rental = (n: number): InventoryItem => ({ ...chairs(), id: id(100 + n), code: `T-${n}`, name: `Test chair ${n}`, item: `Test chair ${n}`, categoryId: seating.id, typeId: null });

const refusal = (message: string, status = 409, code = "STALE") =>
  Response.json({ error: { code, message, requestId: id(99) } }, { status });
function server(items: InventoryItem[], answer?: (sent: BulkEdit) => BulkEditResult | Response, undo: () => Response = () => Response.json({ restored: 1 })) {
  const state = { sent: [] as BulkEdit[], undone: [] as BulkUndo[], lists: 0 };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/inventory/items/bulk") {
      const sent = JSON.parse(String(init?.body)) as BulkEdit;
      state.sent.push(sent);
      const said = answer?.(sent) ?? { changed: sent.items.map((item) => ({ id: item.id, updatedAt: later, was: valuesOf(items.find((row) => row.id === item.id)!) })), approvalId: null, requested: 0 };
      return said instanceof Response ? said : Response.json(said);
    }
    if (url === "/api/inventory/items/bulk/undo") {
      state.undone.push(JSON.parse(String(init?.body)) as BulkUndo);
      return undo();
    }
    if (url.startsWith("/api/inventory/items?")) {
      state.lists += 1;
      return Response.json(items);
    }
    if (url.startsWith("/api/inventory/categories")) return Response.json({ categories: [supplies, paper, seating], types: [cups, stools] });
    return Response.json([]);
  });
  return state;
}
const valuesOf = (item: InventoryItem) => ({
  category: item.category, categoryId: item.categoryId, typeId: item.typeId,
  consumable: item.consumable && { preferredVendor: item.consumable.preferredVendor, preferredVendorId: item.consumable.preferredVendorId, parLevel: item.consumable.parLevel },
});

const bar = () => screen.getByRole("toolbar", { name: "Selected Rows" });
async function pick(List: () => React.ReactNode, names: string[], role: Role = "admin") {
  const user = userEvent.setup();
  render(<TestAuth role={role}><MemoryRouter><List /><ToastHost /></MemoryRouter></TestAuth>);
  await screen.findAllByText(names[0]);
  await user.keyboard("{Control>}");
  for (const name of names) await user.click(screen.getAllByText(name)[0].closest("tr")!.querySelectorAll("td")[5]);
  await user.keyboard("{/Control}");
  return user;
}
type User = ReturnType<typeof userEvent.setup>;
async function edit(user: User) {
  await user.click(within(bar()).getByRole("button", { name: "Edit" }));
  return screen.findByRole("dialog", { name: /^Edit \d+ Items?$/ });
}
async function choose(user: User, form: HTMLElement, field: string, option: string) {
  await waitFor(() => expect(within(form).getByRole("combobox", { name: field })).toBeEnabled());
  await user.click(within(form).getByRole("combobox", { name: field }));
  await user.click(await screen.findByRole("option", { name: option }));
}
const outcome = (form: HTMLElement) => within(within(form).getByRole("list", { name: "What Will Change" })).getAllByRole("listitem").map((line) => line.textContent);

beforeEach(() => dismissToast());

it("starts at No Change, says what it will do, and sends only the field that was set", async () => {
  const items = [supply("Test napkins"), supply("Test foil")];
  const state = server(items);
  const user = await pick(InventoryList, ["Test napkins", "Test foil"]);
  const form = await edit(user);
  for (const field of ["Category", "Type", "Vendor", "Par"]) expect(within(form).getByRole("combobox", { name: field })).toHaveTextContent("No Change");
  expect(within(form).getByRole("button", { name: "Save Changes" })).toBeDisabled();
  await choose(user, form, "Category", "Test Paper");
  expect(outcome(form)).toEqual(["Change Category on 2 items to Test Paper."]);
  expect(state.sent).toEqual([]);
  await user.click(within(form).getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(state.sent).toEqual([{ items: items.map(({ id, updatedAt }) => ({ id, updatedAt })), set: { categoryId: paper.id } }]));
  await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Selected Rows" })).not.toBeInTheDocument());
  expect(await screen.findByText("2 items changed")).toBeInTheDocument();
});

it("says how many items a field applies to, and changes the par of those alone", async () => {
  const state = server([supply("Test napkins"), supply("Test foil"), rental(1)]);
  const user = await pick(InventoryList, ["Test napkins", "Test foil", "Test chair 1"]);
  const form = await edit(user);
  await choose(user, form, "Par", "Set Par");
  await user.type(within(form).getByRole("spinbutton", { name: "New Par" }), "6");
  expect(within(form).getByText("Par applies to 2 of 3")).toBeInTheDocument();
  expect(outcome(form)).toEqual(["Change Par on 2 items to 6."]);
  await user.click(within(form).getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(state.sent[0]?.set).toEqual({ parLevel: 6 }));
});

it("asks for the par before it saves, and clears one with None", async () => {
  const state = server([supply("Test napkins")]);
  const user = await pick(InventoryList, ["Test napkins"]);
  const form = await edit(user);
  await choose(user, form, "Par", "Set Par");
  await user.click(within(form).getByRole("button", { name: "Save Changes" }));
  expect(within(form).getByText("Enter a par of 0 or more.")).toBeInTheDocument();
  expect(state.sent).toEqual([]);
  await choose(user, form, "Par", "None");
  expect(outcome(form)).toEqual(["Clear Par on 1 item."]);
  await user.click(within(form).getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(state.sent[0]?.set).toEqual({ parLevel: null }));
});

it("offers only the chosen type's category, and asks for it when an item is in another one", async () => {
  const state = server([supply("Test napkins"), supply("Test cups", { categoryId: paper.id })]);
  const user = await pick(InventoryList, ["Test napkins", "Test cups"]);
  const form = await edit(user);
  await choose(user, form, "Type", "Test Cups");
  expect(within(form).getByText("1 item is in another category. Pick Test Paper too.")).toBeInTheDocument();
  await user.click(within(form).getByRole("button", { name: "Save Changes" }));
  expect(state.sent).toEqual([]);
  await user.click(within(form).getByRole("combobox", { name: "Category" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["No Change", "Test Paper"]);
  await user.click(screen.getByRole("option", { name: "Test Paper" }));
  expect(within(form).queryByText(/Pick Test Paper too/)).not.toBeInTheDocument();
  await user.click(within(form).getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(state.sent[0]?.set).toEqual({ categoryId: paper.id, typeId: cups.id }));
});

it("says which types a new category clears", async () => {
  server([supply("Test cups", { categoryId: paper.id, typeId: cups.id }), supply("Test napkins")]);
  const user = await pick(InventoryList, ["Test cups", "Test napkins"]);
  const form = await edit(user);
  await choose(user, form, "Category", "Test Supplies");
  expect(outcome(form)).toEqual(["Change Category on 2 items to Test Supplies.", "Clear Type on 1 item, because a type goes with its category."]);
});

it("undoes with each item's own values, and says why when it can't", async () => {
  const items = [supply("Test napkins"), supply("Test foil", { categoryId: null })];
  let refused = true;
  const state = server(items, undefined, () => refused ? refusal("Test foil changed since, so nothing was undone.") : Response.json({ restored: 2 }));
  const user = await pick(InventoryList, ["Test napkins", "Test foil"]);
  const save = async () => {
    const form = await edit(user);
    await choose(user, form, "Category", "Test Paper");
    await user.click(within(form).getByRole("button", { name: "Save Changes" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
  };
  await save();
  expect(await screen.findByText(/^Test foil changed since, so nothing was undone\./)).toBeInTheDocument();
  expect(state.undone).toEqual([{ items: items.map((item) => ({ id: item.id, updatedAt: later, was: valuesOf(item) })), approvalId: null }]);
  refused = false;
  await user.keyboard("{Control>}");
  for (const name of ["Test napkins", "Test foil"]) await user.click(screen.getAllByText(name)[0].closest("tr")!.querySelectorAll("td")[5]);
  await user.keyboard("{/Control}");
  await save();
  expect(await screen.findByText("Change undone")).toBeInTheDocument();
});

it("keeps the form and the rows when the server refuses, with its message", async () => {
  const state = server([supply("Test napkins"), supply("Test foil")], () => refusal("Test foil is archived.", 409, "ARCHIVED"));
  const user = await pick(InventoryList, ["Test napkins", "Test foil"]);
  const form = await edit(user);
  await choose(user, form, "Category", "None");
  await user.click(within(form).getByRole("button", { name: "Save Changes" }));
  expect(await within(form).findByText(/^Test foil is archived\./)).toBeInTheDocument();
  expect(state.sent).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
});

it("asks for approval once for the rentals of someone who can't change them at once", async () => {
  const state = server([rental(1), rental(2), supply("Test napkins")], () => ({ changed: [], approvalId: request, requested: 2 }));
  const user = await pick(InventoryList, ["Test chair 1", "Test chair 2"], "salesperson");
  expect(within(bar()).queryByRole("combobox", { name: "Change Location" })).not.toBeInTheDocument();
  const form = await edit(user);
  await choose(user, form, "Type", "Test Stools");
  expect(outcome(form)).toEqual(["Change Type on 2 items to Test Stools.", "2 items need approval, as one request, and change once an Admin approves it."]);
  await user.click(within(form).getByRole("button", { name: "Submit for Approval" }));
  await user.click(await screen.findByRole("button", { name: "Undo" }));
  expect(state.sent).toHaveLength(1);
  await waitFor(() => expect(state.undone).toEqual([{ items: [], approvalId: request }]));
});

it("lets no one change items they can't edit", async () => {
  server([rental(1), supply("Test napkins")]);
  const user = await pick(InventoryList, ["Test napkins"], "salesperson");
  expect(within(bar()).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  await user.keyboard("{Control>}");
  await user.click(screen.getAllByText("Test chair 1")[0].closest("tr")!.querySelectorAll("td")[5]);
  await user.keyboard("{/Control}");
  const form = await edit(user);
  expect(within(form).getByRole("alert")).toHaveTextContent("You can't edit Test napkins. Take them out of the selection first.");
  await choose(user, form, "Category", "None");
  expect(within(form).getByRole("button", { name: /Save Changes|Submit for Approval/ })).toBeDisabled();
});

it("sets a typed vendor on the selected consumables in one save, and names the items without one", async () => {
  const items = [supply("Test napkins"), rental(1)];
  const state = server(items);
  const user = await pick(InventoryList, ["Test napkins", "Test chair 1"]);
  await user.click(within(bar()).getByRole("button", { name: "Set Vendor" }));
  await user.type(await screen.findByRole("textbox", { name: "Vendor for Selected Items" }), "Test Grocer{Enter}");
  await waitFor(() => expect(state.sent).toEqual([{ items: [{ id: items[0].id, updatedAt: items[0].updatedAt }], set: { vendor: { name: "Test Grocer" } } }]));
  expect(await screen.findByText("Skipped: Test chair 1")).toBeInTheDocument();
});

it("calls a bar item's vendor its distributor, and takes one that isn't in the directory", async () => {
  const state = server([consumable("Test gin", { subtype: "bar", category: "Liquor" })]);
  const user = await pick(BarList, ["Test gin"]);
  const form = await edit(user);
  await user.click(within(form).getByRole("combobox", { name: "Distributor" }));
  await user.type(await screen.findByRole("textbox", { name: "Not in the Directory" }), "Test Spirits{Enter}");
  expect(outcome(form)).toEqual(["Change Distributor on 1 item to Test Spirits."]);
  await user.click(within(form).getByRole("button", { name: "Save Changes" }));
  await waitFor(() => expect(state.sent[0]?.set).toEqual({ vendor: { name: "Test Spirits" } }));
});
