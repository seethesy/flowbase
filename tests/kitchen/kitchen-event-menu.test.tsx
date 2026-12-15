import { TestAuth } from "../auth-provider";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KitchenEventMenuPage, KitchenEventMenuPrint } from "../../src/features/kitchen/kitchen-event-menu";
import { queryClient } from "../../src/app/queryClient";
import { kitchenDrinks, type KitchenEventMenu } from "../../shared/kitchen-overview";

// The kitchen menu page of one event (FLOW-621). Invented data only.
const eventId = "62100000-0000-4000-8000-000000000011";
const recipeId = "62100000-0000-4000-8000-000000000012";
// FLOW-678: the event's notes block, with the allergies as a bold line and text.
const notes = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Guest allergies & dietary restrictions", marks: [{ type: "bold" }] }] },
    { type: "paragraph", content: [{ type: "text", text: "Severe nut allergy: pack items separately" }] },
  ],
};
const menu = (eventNotes: KitchenEventMenu["eventNotes"]): KitchenEventMenu => ({
  eventId,
  title: "Synthetic gala",
  date: "2026-12-11",
  venue: "Synthetic hall",
  foodReadyTime: "16:30",
  servings: 75,
  salesManager: "Sam Sales",
  eventNotes,
  dishes: [{
    id: "62100000-0000-4000-8000-000000000013", recipeId, name: "Synthetic short rib", category: "Mains",
    display: "plated", allergens: ["Milk"], dietaryTags: ["Gluten-free"], notes: "Sauce on the side",
  }],
  drinks: [{ name: "Synthetic lemonade", amount: "24 each" }],
});

beforeEach(() => queryClient.clear());

function mount(data: KitchenEventMenu, path = `/kitchen/events/${eventId}`) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    if (String(input) === `/api/kitchen/events/${eventId}`) return Response.json(data);
    throw new Error(`Unexpected request ${String(input)}`);
  });
  render(
    <TestAuth>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/kitchen/events/:id" element={<KitchenEventMenuPage />} />
            <Route path="/print/kitchen/events/:id" element={<KitchenEventMenuPrint />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </TestAuth>,
  );
}

describe("FLOW-621: the kitchen menu page", () => {
  it("AC2, AC6: shows the tiles, the event notes read-only, the Menu with its Recipe link and the drinks", async () => {
    mount(menu(notes));
    await screen.findByRole("heading", { name: "Synthetic gala", level: 1 });
    const glance = screen.getByRole("region", { name: "At a glance" });
    expect(glance.textContent).toContain("Food ready by");
    expect(glance.textContent).toContain("4:30 PM");
    expect(glance.textContent).toContain("75");
    expect(glance.textContent).toContain("Sam Sales");
    // FLOW-678 AC4: the event's notes block, formatted, where the allergies box was.
    const box = screen.getByRole("region", { name: "Event notes" });
    expect(box.querySelector("strong")?.textContent).toBe("Guest allergies & dietary restrictions");
    expect(box.textContent).toContain("Severe nut allergy: pack items separately");
    expect(within(box).queryByRole("textbox")).toBeNull();
    const table = screen.getByRole("table", { name: "Menu" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Dish", "Display", "Allergens", "Dietary", "Notes", "Recipe",
    ]);
    const row = within(table).getByRole("row", { name: /Synthetic short rib/ });
    for (const text of ["Mains", "Plated", "Milk", "Gluten-free", "Sauce on the side"]) expect(row.textContent).toContain(text);
    expect(within(row).getByRole("link", { name: "Recipe for Synthetic short rib" }).getAttribute("href")).toBe(`/recipes/${recipeId}`);
    expect(screen.getByRole("table", { name: "Drinks (non-alcoholic)" }).textContent).toContain("24 each");
    // FLOW-827: Print is the main action; Print preview is under More and
    // opens the print page.
    expect(screen.getByRole("button", { name: "Print" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Print preview" })).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "More" }));
    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Print preview"]);
    fireEvent.click(options[0]);
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "More" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
  });

  it("AC3: an event with no notes shows a grey No notes, not the red box (FLOW-723 AC1)", async () => {
    mount(menu(null));
    const box = await screen.findByRole("region", { name: "Event notes" });
    expect(box.textContent).toContain("No notes");
    expect(box.classList.contains("kitchen-allergies--empty")).toBe(true);
  });

  it("FLOW-723 AC1: notes keep the red box", async () => {
    mount(menu(notes));
    const box = await screen.findByRole("region", { name: "Event notes" });
    expect(box.classList.contains("kitchen-allergies--empty")).toBe(false);
  });

  it("FLOW-723 AC2: hides columns no dish fills, on the page and in print", async () => {
    const plain = { ...menu(notes), dishes: [{ ...menu(notes).dishes[0], display: "" as const, allergens: [], dietaryTags: [], notes: "" }] };
    mount(plain);
    const table = await screen.findByRole("table", { name: "Menu" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Dish", "Recipe"]);
  });

  it("FLOW-723 AC2: the printout leaves the empty columns out too", async () => {
    mount({ ...menu(notes), dishes: [{ ...menu(notes).dishes[0], display: "" as const, allergens: ["Milk"], dietaryTags: [], notes: "" }] },
      `/print/kitchen/events/${eventId}`);
    const printed = await screen.findByRole("table", { name: "Menu" });
    expect(within(printed).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Dish", "Allergens"]);
  });

  it("AC5: the print preview has no links, the event notes first", async () => {
    mount(menu(notes), `/print/kitchen/events/${eventId}`);
    const document = await screen.findByText("Food ready by").then((node) => node.closest(".kitchen-event-document")!);
    expect(document.firstElementChild?.classList.contains("kitchen-allergies")).toBe(true);
    expect(document.querySelectorAll("a")).toHaveLength(0);
    expect(within(document as HTMLElement).queryByRole("columnheader", { name: "Recipe" })).toBeNull();
  });
});

describe("FLOW-621: the kitchen's drinks", () => {
  const row = (itemName: string, quantity: number, unit = "each", shortfall = 0) => ({ itemName, quantity, unit, shortfall });
  it("keeps the non-alcoholic packages' drinks only", () => {
    expect(kitchenDrinks([
      { type: "non_alcoholic", rows: [row("Synthetic cola", 20, "each", 4), row("Synthetic tonic", 0), row("Synthetic ginger ale", 0, "each", 6)], menuItems: [{ name: "Synthetic lemonade" }], customDrinks: ["House iced tea"] },
      { type: "alcoholic", rows: [row("Synthetic vodka", 4, "each")], menuItems: [{ name: "Synthetic sangria" }], customDrinks: ["Signature cocktail"] },
    ])).toEqual([
      // Out of stock or short, the drink is still served: its whole amount shows.
      { name: "Synthetic cola", amount: "24 each" },
      { name: "Synthetic ginger ale", amount: "6 each" },
      { name: "Synthetic lemonade", amount: "" },
      { name: "House iced tea", amount: "" },
    ]);
  });
  it("is empty when the event has only alcoholic drinks", () => {
    expect(kitchenDrinks([{ type: "alcoholic", rows: [row("Synthetic wine", 6, "each")], menuItems: [], customDrinks: [] }])).toEqual([]);
  });
});
