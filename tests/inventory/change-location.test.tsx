import { TestAuth } from "../auth-provider";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { InventoryItem } from "../../shared/inventory";
import type { Role } from "../../shared/access";
import { BarList, IngredientList, InventoryList } from "../../src/features/inventory/inventory-lists";
import { chairs, consumable, defaultSections } from "../e2e/fixtures";

// Change Location in the inventory tables' selection bar.

const [warehouse, garage] = defaultSections;
const place = (name: string) => defaultSections.find((section) => section.name === name)!;

type Sent = { itemIds: string[]; sectionId: string };
type Answer = { changed: string[]; skipped: { id: string; name: string; reason: string }[] };
function server(items: InventoryItem[], answer: (sent: Sent) => Answer | string = (sent) => ({ changed: sent.itemIds, skipped: [] })) {
  const state = { sent: [] as Sent[], lists: 0 };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/inventory/items/location") {
      const sent = JSON.parse(String(init?.body)) as Sent;
      state.sent.push(sent);
      const said = answer(sent);
      return typeof said === "string"
        ? Response.json({ error: { code: "SECTION_ARCHIVED", message: said, requestId: "e0000000-0000-4000-8000-000000000001" } }, { status: 409 })
        : Response.json(said);
    }
    if (url.startsWith("/api/inventory/sections")) {
      const kind = new URL(url, "http://localhost").searchParams.get("kind");
      return Response.json(defaultSections.filter((section) => !kind || section.kind === kind));
    }
    if (url.startsWith("/api/inventory/items?")) {
      state.lists += 1;
      return Response.json(items);
    }
    if (url.startsWith("/api/inventory/categories")) return Response.json({ categories: [], types: [] });
    return Response.json([]);
  });
  return state;
}

const row = (name: string) => screen.getAllByText(name)[0].closest("tr")!;
const bar = () => screen.getByRole("toolbar", { name: "Selected rows" });
async function pick(List: () => React.ReactNode, names: string[], role: Role = "admin") {
  const user = userEvent.setup();
  render(<TestAuth role={role}><MemoryRouter><List /></MemoryRouter></TestAuth>);
  await screen.findAllByText(names[0]);
  await user.keyboard("{Control>}");
  for (const name of names) await user.click(row(name).querySelectorAll("td")[5]);
  await user.keyboard("{/Control}");
  return user;
}
async function chooseLocation(user: ReturnType<typeof userEvent.setup>, name: string) {
  await waitFor(() => expect(within(bar()).getByRole("combobox", { name: "Change Location" })).toBeEnabled());
  await user.click(within(bar()).getByRole("combobox", { name: "Change Location" }));
  await user.click(await screen.findByRole("option", { name }));
  return screen.findByRole("alertdialog");
}

it("asks with the number of items, the location and how many are in more than one place, then moves them", async () => {
  // The chairs are in the Warehouse and at the Cozy Cafe.
  const napkins = consumable("Test napkins", { subtype: "supply", onHand: 2 });
  const items = [chairs(), napkins, consumable("Test foil", { subtype: "supply" })];
  const state = server(items);
  const user = await pick(InventoryList, [items[0].name, "Test napkins", "Test foil"]);
  // One action for the job, and only the places this list's items are kept in.
  expect(within(bar()).queryByText(/Move to Storage/i)).not.toBeInTheDocument();
  await waitFor(() => expect(within(bar()).getByRole("combobox", { name: "Change Location" })).toBeEnabled());
  await user.click(within(bar()).getByRole("combobox", { name: "Change Location" }));
  expect((await screen.findAllByRole("option")).map((option) => option.textContent))
    .toEqual(defaultSections.filter((section) => section.kind === "location").map((section) => section.name));
  await user.keyboard("{Escape}");

  const question = await chooseLocation(user, garage.name);
  expect(question).toHaveTextContent(`Move 3 items to ${garage.name}?`);
  expect(question).toHaveTextContent("1 of these items has stock in more than one place. All of it will move.");
  expect(state.sent).toEqual([]);
  const before = state.lists;
  await user.click(within(question).getByRole("button", { name: "Move" }));
  await waitFor(() => expect(state.sent).toHaveLength(1));
  expect(state.sent[0].sectionId).toBe(garage.id);
  expect([...state.sent[0].itemIds].sort()).toEqual(items.map((item) => item.id).sort());
  await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Selected rows" })).not.toBeInTheDocument());
  await waitFor(() => expect(state.lists).toBeGreaterThan(before));
});

it("changes nothing when the question is cancelled, and keeps the rows selected", async () => {
  const state = server([consumable("Test napkins", { subtype: "supply", onHand: 2 })]);
  const user = await pick(InventoryList, ["Test napkins"]);
  const question = await chooseLocation(user, garage.name);
  expect(question).toHaveTextContent(`Move 1 item to ${garage.name}?`);
  expect(question).not.toHaveTextContent("more than one place");
  await user.click(within(question).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  expect(state.sent).toEqual([]);
  expect(bar()).toHaveTextContent("1 Selected");
});

it("names the items it couldn't move, and says why the server refused with the rows still selected", async () => {
  const gin = consumable("Test gin", { subtype: "bar", category: "Liquor" });
  let refuse = true;
  const state = server([gin], () => refuse ? `${garage.name} is archived.`
    : { changed: [], skipped: [{ id: gin.id, name: gin.name, reason: "is archived" }] });
  const user = await pick(BarList, ["Test gin"]);
  expect(within(bar()).getByRole("combobox", { name: "Set Tier" })).toBeInTheDocument();
  await user.click(within(await chooseLocation(user, garage.name)).getByRole("button", { name: "Move" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(`${garage.name} is archived.`);
  expect(bar()).toHaveTextContent("1 Selected");
  refuse = false;
  await user.click(within(await chooseLocation(user, garage.name)).getByRole("button", { name: "Move" }));
  expect(await screen.findByText("Not changed: Test gin (is archived)")).toBeInTheDocument();
  expect(state.sent).toHaveLength(2);
});

it("offers kitchen storage for ingredients", async () => {
  const state = server([consumable("Test basil")]);
  const user = await pick(IngredientList, ["Test basil"], "kitchen_staff");
  await user.click(within(await chooseLocation(user, "Freezer")).getByRole("button", { name: "Move" }));
  await waitFor(() => expect(state.sent.map((sent) => sent.sectionId)).toEqual([place("Freezer").id]));
  expect(screen.queryByRole("option", { name: warehouse.name })).not.toBeInTheDocument();
});

it("isn't there for someone who can't edit inventory items", async () => {
  server([consumable("Test napkins", { subtype: "supply" })]);
  await pick(InventoryList, ["Test napkins"], "salesperson");
  expect(bar()).toHaveTextContent("1 Selected");
  expect(within(bar()).queryByRole("combobox", { name: "Change Location" })).not.toBeInTheDocument();
});
