import { TestAuth } from "../auth-provider";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { InventoryItem } from "../../shared/inventory";
import { BarList, IngredientList, InventoryList } from "../../src/features/inventory/inventory-lists";
import { chairs, consumable, defaultSections } from "../e2e/fixtures";

// Fields of the item tables saved in place, one after another on the same item.

type Sent = { field: string; value: string; updatedAt: string };

// An API that refuses a save made from an older version of the item, and whose
// list, once loaded, answers again only when `release` is called.
function server(first: InventoryItem) {
  let item = first;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const state = { sent: [] as Sent[], refused: 0, lists: 0, release };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === `/api/inventory/items/${item.id}/inline`) {
      const sent = JSON.parse(String(init?.body)) as Sent;
      state.sent.push(sent);
      if (sent.updatedAt !== item.updatedAt) {
        state.refused += 1;
        return Response.json({ error: { code: "STALE_VERSION", message: "Someone else changed this item.", requestId: "e0000000-0000-4000-8000-000000000001" } }, { status: 409 });
      }
      item = { ...item, [sent.field]: sent.value, updatedAt: new Date(Date.parse(item.updatedAt) + 1000).toISOString() };
      return Response.json(item);
    }
    if (url.startsWith("/api/inventory/items?")) {
      state.lists += 1;
      if (state.lists > 1) await held;
      return Response.json([item]);
    }
    if (url.startsWith("/api/inventory/sections")) return Response.json(defaultSections);
    if (url.startsWith("/api/inventory/categories")) return Response.json({ categories: [], types: [] });
    return Response.json([]);
  });
  return state;
}

it.each([
  ["Inventory", InventoryList, () => ({ ...chairs(), name: "Test chair", item: "Test chair" })],
  ["Ingredients", IngredientList, () => consumable("Test basil")],
  ["Bar", BarList, () => consumable("Test gin", { subtype: "bar", category: "Liquor" })],
])("%s saves a second change to an item before the list has loaded again", async (_, List, make) => {
  const item = make();
  const state = server(item);
  const user = userEvent.setup();
  render(<TestAuth role="admin"><MemoryRouter><List /></MemoryRouter></TestAuth>);
  const rename = async (from: string, to: string) => {
    await user.click((await screen.findAllByText(from, { selector: "button" }))[0]);
    const box = await waitFor(() => {
      const input = document.querySelector<HTMLInputElement>("input.table-edit-input");
      expect(input).not.toBeNull();
      return input!;
    });
    await user.clear(box);
    await user.type(box, `${to}{Enter}`);
  };
  await rename(item.name, "First change");
  await waitFor(() => expect(state.lists).toBe(2));
  await rename("First change", "Second change");
  await waitFor(() => expect(state.sent).toHaveLength(2));
  expect(state.sent.map((sent) => sent.value)).toEqual(["First change", "Second change"]);
  expect(state.sent[1].updatedAt).not.toBe(state.sent[0].updatedAt);
  expect(state.refused).toBe(0);
  state.release();
  expect((await screen.findAllByText("Second change", { selector: "button" })).length).toBeGreaterThan(0);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
