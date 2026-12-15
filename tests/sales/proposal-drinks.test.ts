import { describe, expect, it } from "vitest";
import { drinkPackageLines, pricingTotals, syncDrinkLines, type PricedLine } from "../../shared/proposal-pricing";

// The Active proposal's Drinks lines: one per package, by name only,
// quantity = guest count, the package's price per guest; a price on a line is kept.
const pack = (id: string, name: string, pricePerGuestCents: number | null, clientDescription = "") => ({
  packageId: `d0000000-0000-4000-8000-00000000049${id}`, name, clientDescription,
  pricing: { mode: "per_guest", priceCents: pricePerGuestCents }, priceCents: null,
});
const premium = pack("1", "Premium Open Bar", 4500, "Beer, wine and cocktails");
const soft = pack("2", "Soft Drinks", null);
const menuLine: PricedLine = { id: "a", kind: "menu", section: "Mains", name: "Short rib", notes: "", quantity: 120, unitPriceCents: 3000 };

describe("proposal Drinks lines", () => {
  it("makes one Drinks line per package with its description, the guest count and its price", () => {
    const [line] = drinkPackageLines([premium], 120);
    expect(line).toEqual({ id: `drink:${premium.packageId}`, kind: "drink", section: "Drinks", name: "Premium Open Bar",
      notes: "Beer, wine and cocktails", quantity: 120, unitPriceCents: 4500 });
    expect(pricingTotals([line]).subtotalCents).toBe(540000);
    expect(drinkPackageLines([soft], 120)[0].unitPriceCents).toBeNull();
  });

  it("updates the quantity, removes a removed package's line and adds a new one at the end", () => {
    const first = syncDrinkLines([menuLine], drinkPackageLines([premium], 120));
    expect(first.map((line) => line.id)).toEqual(["a", `drink:${premium.packageId}`]);
    const more = syncDrinkLines(first, drinkPackageLines([premium, soft], 150));
    expect(more.map((line) => [line.name, line.quantity])).toEqual([["Short rib", 120], ["Premium Open Bar", 150], ["Soft Drinks", 150]]);
    expect(syncDrinkLines(more, drinkPackageLines([soft], 150)).map((line) => line.name)).toEqual(["Short rib", "Soft Drinks"]);
    expect(syncDrinkLines(more, [])).toEqual([{ ...menuLine }]);
  });

  it("keeps a price typed on a Drinks line through a later guest-count sync", () => {
    const typed = syncDrinkLines([menuLine], drinkPackageLines([soft], 120)).map((line) => line.id.startsWith("drink:") ? { ...line, unitPriceCents: 800 } : line);
    const synced = syncDrinkLines(typed, drinkPackageLines([soft], 140));
    expect(synced[1]).toMatchObject({ quantity: 140, unitPriceCents: 800 });
  });
});

// A package priced any other way is one line at its price on the event.
describe("Drinks line prices", () => {
  it("prints hourly and single-cost packages as one line at the event price", () => {
    const [line] = drinkPackageLines([{ packageId: "d0000000-0000-4000-8000-000000000514", name: "Signature Bar", clientDescription: "",
      pricing: { mode: "per_serving_hourly", priceCents: 800 }, priceCents: 216000 }], 45);
    expect(line).toMatchObject({ quantity: 1, unitPriceCents: 216000 });
  });
});
