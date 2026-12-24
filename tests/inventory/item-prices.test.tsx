import { TestAuth } from "../auth-provider";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { CostChange, InventoryItem } from "../../shared/inventory";
import { CostHistory } from "../../src/features/inventory/inventory-histories";
import { itemDraftOf, ItemPurchasingEdit, useItemSave } from "../../src/features/inventory/inventory-item-edit";
import { ItemForm } from "../../src/features/inventory/inventory-item-form";
import { consumable, defaultSections } from "../e2e/fixtures";

// An item's prices: the vendor chosen for a new cost in the item forms, and the
// item page's Cost history.
const harborId = "a1150000-0000-4000-8000-000000000001";
const closedId = "a1150000-0000-4000-8000-000000000002";
const at = "2026-10-22T09:00:00.000Z";
const vendor = (id: string, name: string, archivedAt: string | null = null) => ({
  id, name, type: "beverage_distributor", portalUrl: "", accountNumber: null, contacts: [], contactsHidden: false,
  orderCutoff: "", deliveryDays: [], minimumOrderCents: null, leadTimeDays: null, orderingInstructions: "", notes: "",
  handles: [], marketingStatus: "potential", archivedAt, createdAt: at, updatedAt: at,
});
const prosecco = consumable("Synthetic prosecco", { subtype: "ingredient", details: {
  purchaseUnit: "case", packCount: 12, unitCostCents: 2400, preferredVendorId: closedId, preferredVendor: "Synthetic Closed Cellar" } });

function server(history: CostChange[] = []) {
  const sent: { method: string; consumable: Record<string, unknown> }[] = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    if (init?.method === "POST" || init?.method === "PUT") {
      sent.push({ method: init.method, consumable: (JSON.parse(String(init.body)) as { consumable: Record<string, unknown> }).consumable });
      return Response.json(prosecco);
    }
    if (url.pathname.endsWith("/cost-history")) return Response.json(history);
    if (url.pathname === "/api/vendors") return Response.json([vendor(harborId, "Synthetic Harbor Wine"), vendor(closedId, "Synthetic Closed Cellar", at)]);
    if (url.pathname === "/api/inventory/sections") return Response.json(defaultSections);
    if (url.pathname === "/api/inventory/categories") return Response.json({ categories: [], types: [] });
    return Response.json([]);
  });
  return sent;
}
const mount = (node: React.ReactNode) => render(<TestAuth><MemoryRouter>{node}</MemoryRouter></TestAuth>);
const cost = () => screen.getByLabelText(/^Unit cost/);
const picker = () => screen.queryByRole("combobox", { name: /^Vendor for this price/ });

// The item page's Purchasing card in Edit, with the page's save.
function PurchasingEdit({ item }: { item: InventoryItem }) {
  const [draft, setDraft] = useState(() => itemDraftOf(item));
  const save = useItemSave(() => {});
  return <>
    <ItemPurchasingEdit item={item} draft={draft} setDraft={setDraft} />
    <button onClick={() => void save(item, draft)}>Save</button>
  </>;
}

it("asks who a price is from only once the cost differs from the saved one, and sends it with that cost", async () => {
  const sent = server();
  const user = userEvent.setup();
  mount(<PurchasingEdit item={prosecco} />);
  expect(cost()).toHaveValue(24);
  expect(picker()).not.toBeInTheDocument();
  await user.clear(cost());
  // No cost is no price.
  expect(picker()).not.toBeInTheDocument();
  await user.type(cost(), "30");
  expect(picker()).toHaveTextContent("Not recorded");
  expect(screen.getByText("Kept in the cost history with this price. Left blank, no vendor is recorded.")).toBeInTheDocument();

  // Left blank, the item's own vendor isn't sent for the price.
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0].consumable).toMatchObject({ unitCostCents: 3000, preferredVendorId: closedId });
  expect(sent[0].consumable).not.toHaveProperty("costVendorId");

  // The directory's live vendors, though the item's own is archived.
  await user.click(picker()!);
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Not recorded", "Synthetic Harbor Wine"]);
  await user.click(screen.getByRole("option", { name: "Synthetic Harbor Wine" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1].consumable).toMatchObject({ unitCostCents: 3000, costVendorId: harborId, preferredVendorId: closedId });

  // Back at the saved cost there is no new price to name a vendor for.
  await user.clear(cost());
  await user.type(cost(), "24");
  expect(picker()).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(sent).toHaveLength(3));
  expect(sent[2].consumable).toMatchObject({ unitCostCents: 2400 });
  expect(sent[2].consumable).not.toHaveProperty("costVendorId");
});

it("asks a new item's vendor for its first price once it has a cost", async () => {
  const sent = server();
  const user = userEvent.setup();
  mount(<ItemForm preset={{ kind: "consumable", subtype: "ingredient" }} onClose={() => {}} onSaved={() => {}} />);
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Synthetic basil");
  expect(picker()).not.toBeInTheDocument();
  await user.type(cost(), "4.50");
  await user.click(picker()!);
  await user.click(await screen.findByRole("option", { name: "Synthetic Harbor Wine" }));
  await user.click(screen.getByRole("button", { name: "Create ingredient" }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({ method: "POST", consumable: { unitCostCents: 450, costVendorId: harborId, preferredVendorId: null } });
});

it("shows neither the cost nor its vendor to someone who can't see costs", () => {
  server();
  mount(<PurchasingEdit item={{ ...prosecco, consumable: { ...prosecco.consumable!, unitCostCents: null, costHidden: true } }} />);
  expect(screen.queryByLabelText(/^Unit cost/)).not.toBeInTheDocument();
  expect(picker()).not.toBeInTheDocument();
});

it("lists each price with its own vendor and pack, and an older one under Unknown vendor", async () => {
  const change = (id: number, over: Partial<CostChange>): CostChange => ({
    id: `a1150000-0000-4000-8000-0000000000b${id}`, previousCents: null, unitCostCents: 2400, source: "manual", changedBy: null, changedAt: at,
    vendorId: null, vendorName: null, purchaseUnit: null, packCount: null, eachSize: null, ...over,
  });
  server([
    change(1, { unitCostCents: 3000, previousCents: 2500, source: "receiving", vendorId: harborId, vendorName: "Synthetic Harbor Wine",
      purchaseUnit: "case", packCount: 15, eachSize: { quantity: 750, unit: "ml" } }),
    change(2, { unitCostCents: 2500, previousCents: 2400, vendorName: "Corner shop", purchaseUnit: "lb" }),
    change(3, { unitCostCents: 2400 }),
  ]);
  mount(<CostHistory item={prosecco} version={0} />);
  const table = await screen.findByRole("table");
  expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["When", "Unit cost", "Was", "Vendor", "Pack", "Source"]);
  // Each cell also holds its column's name, which only a narrow card shows.
  const rows = within(table).getAllByRole("row").slice(1).map((row) =>
    within(row).getAllByRole("cell").slice(1).map((cell) => cell.lastChild?.textContent));
  expect(rows).toEqual([
    ["$30.00", "$25.00", "Synthetic Harbor Wine", "case of 15 × 750 ml", "Receiving"],
    ["$25.00", "$24.00", "Corner shop", "lb", "Edited by hand"],
    ["$24.00", "—", "Unknown vendor", "—", "Edited by hand"],
  ]);
  // A vendor of the directory opens its page; a name alone has none.
  expect(within(table).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([`/vendors/${harborId}`]);
});
