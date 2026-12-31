import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { InventoryItem } from "../../shared/inventory";
import type { Recipe } from "../../shared/recipes";
import type { StaffMember } from "../../shared/staff";
import { BarList, IngredientList, InventoryList } from "../../src/features/inventory/inventory-lists";
import { RecipeList } from "../../src/features/kitchen/recipe-list";
import { StaffDirectory } from "../../src/features/staff/staff";
import { TestAuth } from "../auth-provider";
import { consumable, defaultSections } from "../e2e/fixtures";
import { onAPhone } from "../phone";

// What the five lists show of a row on a phone.
const at = "2026-10-22T09:00:00.000Z";
const category = { id: "c1000000-0000-4000-8000-000000000001", kind: "bar", name: "Spirits", sortOrder: 0, archivedAt: null };
const photo = "https://files.example.com/gin.jpg";
const asked: string[] = [];

function serve(answers: Record<string, unknown>) {
  asked.length = 0;
  vi.mocked(fetch).mockImplementation(async (input) => {
    const url = String(input);
    asked.push(url);
    const path = Object.keys(answers).find((start) => url.startsWith(start));
    if (path) return Response.json(answers[path]);
    if (url.startsWith("/api/inventory/sections")) return Response.json(defaultSections);
    if (url.startsWith("/api/inventory/categories")) return Response.json({ categories: [category], types: [] });
    return Response.json([]);
  });
}
const show = async (list: ReactNode, name: string, role: Role = "admin") => {
  render(<TestAuth role={role}><MemoryRouter>{list}</MemoryRouter></TestAuth>);
  return (await screen.findByRole("link", { name })).closest("li")!;
};
const facts = (card: HTMLElement) => [...card.querySelectorAll(".phone-card-meta .facts-text")].map((fact) => fact.textContent);

beforeEach(() => {
  localStorage.clear();
  onAPhone();
});

it("shows a bar item's photo, category, stock, par and location, and that it is below par", async () => {
  const gin = consumable("Test Gin", { subtype: "bar", categoryId: category.id, unit: "each", onHand: 3, details: { parLevel: 6 } });
  const tonic = consumable("Test Tonic", { subtype: "bar", category: "Mixers", unit: "each", onHand: 40, details: { parLevel: 24 } });
  serve({
    "/api/inventory/items?": [gin, tonic],
    "/api/attachments/covers": { urls: { [gin.id]: photo }, urlsExpireAt: null },
  });
  const card = await show(<BarList />, "Test Gin");
  await waitFor(() => expect(facts(card)).toEqual(["Spirits", "On Hand: 3 each", "Par: 6", gin.stock[0].sectionName]));
  expect(within(card).getByText("Low")).toBeVisible();
  await waitFor(() => expect(card.querySelector("img")).toHaveAttribute("src", photo));
  const other = screen.getByRole("link", { name: "Test Tonic" }).closest("li")!;
  // Without an inventory category it goes by its bar category; at par nothing is marked, and it has no photo.
  expect(facts(other)[0]).toBe("Mixers");
  expect(within(other).queryByText("In Stock")).toBeNull();
  expect(other.querySelector("img")).toBeNull();
  // One request brings every card's photo.
  expect(asked.filter((url) => url.startsWith("/api/attachments/covers"))).toEqual([
    `/api/attachments/covers?recordType=inventory_item&ids=${encodeURIComponent(`${gin.id},${tonic.id}`)}`,
  ]);
});

it("shows the same of an inventory item, and says when it is out", async () => {
  const candles = consumable("Test Candles", { subtype: "supply", category: "Decor", unit: "each", onHand: 0, details: { parLevel: 10 } });
  serve({ "/api/inventory/items?": [candles] });
  const card = await show(<InventoryList />, "Test Candles");
  expect(facts(card).slice(0, 3)).toEqual(["Decor", "On Hand: 0 each", "Par: 10"]);
  expect(within(card).getByText("Out")).toBeVisible();
});

const basil = (details: Partial<NonNullable<InventoryItem["consumable"]>>) =>
  consumable("Test Basil", { category: "Produce", details: { recipeUnit: "oz", ...details } });
it("shows an ingredient's category, unit and cost", async () => {
  serve({ "/api/inventory/items?": [basil({ unitCostCents: 125 })] });
  expect(facts(await show(<IngredientList />, "Test Basil"))).toEqual(["Produce", "Unit: oz", "Cost: $1.25"]);
});
it("shows no cost to someone who can't see costs, nor offers to sort by it", async () => {
  serve({ "/api/inventory/items?": [basil({ unitCostCents: null, costHidden: true }), consumable("Test Chives")] });
  const card = await show(<IngredientList />, "Test Basil", "part_time_staff");
  expect(facts(card)).toEqual(["Produce", "Unit: oz"]);
  expect(card.textContent).not.toMatch(/cost|hidden/i);
  await userEvent.click(screen.getByRole("combobox", { name: "Sort By" }));
  expect(screen.getByRole("option", { name: "On Hand" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Unit Cost" })).toBeNull();
});

it("shows a person's positions, status, phone and email", async () => {
  const member: StaffMember = {
    id: "a2000000-0000-4000-8000-000000000001", name: "Dana Example", email: "dana@example.com", secondaryEmail: null, mobile: "202-555-0141",
    role: "staff", hasAccount: true, status: "active", active: true, positions: ["Bartender", "Server"], notes: null,
    address: null, employeeId: null, drives: null, hasCar: null, smsConsent: false, smsConsentAt: null,
    proposalTitle: "", proposalBio: "", proposalRequest: null, skills: [],
  };
  serve({ "/api/staff": [member] });
  const card = await show(<StaffDirectory />, "Dana Example");
  expect(facts(card)).toEqual(["Bartender, Server"]);
  expect(within(card).getByText("Active")).toBeVisible();
  expect(within(card).getByRole("link", { name: /555.*0141/ })).toHaveAttribute("href", "tel:2025550141");
  expect(within(card).getByRole("link", { name: "dana@example.com" })).toHaveAttribute("href", "mailto:dana@example.com");
});

it("shows a dish's type, course and dietary tags", async () => {
  const dish: Recipe = {
    id: "b2000000-0000-4000-8000-000000000001", kind: "menu_item", name: "Test Tart", category: "Dessert", subcategory: "", otherCategories: [], description: "",
    lines: [], steps: [], finishingNote: "", beoNote: "", yield: null, piecesPerGuest: null, allergens: ["Dairy"], allergenNote: "", dietaryTags: ["Vegetarian", "Nut Free"],
    stock: null, costEachCents: null, cost: null, costHidden: true, duplicates: [], active: true, archivedAt: null, createdAt: at, updatedAt: at,
  };
  serve({ "/api/recipes": [dish] });
  const card = await show(<RecipeList />, "Test Tart");
  expect(within(card).getByText("Menu Item")).toBeVisible();
  expect(facts(card)).toEqual(["Dessert", "Vegetarian, Nut Free"]);
});
