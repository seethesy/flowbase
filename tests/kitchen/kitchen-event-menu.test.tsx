import { TestAuth } from "../auth-provider";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KitchenEventMenuPage, KitchenEventMenuPrint } from "../../src/features/kitchen/kitchen-event-menu";
import { queryClient } from "../../src/app/queryClient";
import { kitchenDrinks, type KitchenDrinkLine, type KitchenEventMenu } from "../../shared/kitchen-overview";

// The kitchen menu page of one event. Invented data only.
const eventId = "62100000-0000-4000-8000-000000000011";
const recipeId = "62100000-0000-4000-8000-000000000012";
// The event's notes block, with the allergies as a bold line and text.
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
    display: "plated", allergens: ["Milk"], dietaryTags: ["Gluten-free"], notes: "Sauce on the side", beoNote: "",
  }],
  drinks: [{ name: "Synthetic lemonade", amount: "24 each", beoNote: "" }],
  kitchenNotes: [],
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

describe("the kitchen menu page", () => {
  it("shows the tiles, the event notes read-only, the Menu with its Recipe link and the drinks", async () => {
    mount(menu(notes));
    await screen.findByRole("heading", { name: "Synthetic gala", level: 1 });
    const glance = screen.getByRole("region", { name: "At a glance" });
    expect(glance.textContent).toContain("Food ready by");
    expect(glance.textContent).toContain("4:30 PM");
    expect(glance.textContent).toContain("75");
    expect(glance.textContent).toContain("Sam Sales");
    // The event's notes block, formatted, where the allergies box was.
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
    // Print is the main action; Print preview is under More and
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

  it("an event with no notes shows a grey No notes, not the red box", async () => {
    mount(menu(null));
    const box = await screen.findByRole("region", { name: "Event notes" });
    expect(box.textContent).toContain("No notes");
    expect(box.classList.contains("kitchen-allergies--empty")).toBe(true);
  });

  it("notes keep the red box", async () => {
    mount(menu(notes));
    const box = await screen.findByRole("region", { name: "Event notes" });
    expect(box.classList.contains("kitchen-allergies--empty")).toBe(false);
  });

  it("hides columns no dish fills, on the page and in print", async () => {
    const plain = { ...menu(notes), dishes: [{ ...menu(notes).dishes[0], display: "" as const, allergens: [], dietaryTags: [], notes: "" }] };
    mount(plain);
    const table = await screen.findByRole("table", { name: "Menu" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Dish", "Recipe"]);
  });

  it("the printout leaves the empty columns out too", async () => {
    mount({ ...menu(notes), dishes: [{ ...menu(notes).dishes[0], display: "" as const, allergens: ["Milk"], dietaryTags: [], notes: "" }] },
      `/print/kitchen/events/${eventId}`);
    const printed = await screen.findByRole("table", { name: "Menu" });
    expect(within(printed).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Dish", "Allergens"]);
  });

  // The BEO's notes on the kitchen sheet, on the page and in print.
  const withNotes = (): KitchenEventMenu => {
    const base = menu(notes);
    const dish = base.dishes[0];
    return {
      ...base,
      dishes: [
        { ...dish, id: "62100000-0000-4000-8000-000000000021", name: "Synthetic crostini", category: "Starters", recipeId: "62100000-0000-4000-8000-000000000022", beoNote: "Two per guest" },
        { ...dish, beoNote: "Plate the jus last\nWarm plates" },
        { ...dish, id: "62100000-0000-4000-8000-000000000023", name: "Synthetic tart", category: "Desserts", recipeId: "62100000-0000-4000-8000-000000000024" },
      ],
      drinks: [{ name: "Synthetic lemonade", amount: "24 each", beoNote: "Mint sprig" }],
      kitchenNotes: [
        { group: "Appetizers", note: "Fire at 6", recipeIds: ["62100000-0000-4000-8000-000000000022"] },
        { group: "Late night", note: "Ask the captain", recipeIds: [] },
      ],
    };
  };
  for (const path of [`/kitchen/events/${eventId}`, `/print/kitchen/events/${eventId}`]) {
    it(`shows each dish's and drink's note in italics and each group's kitchen note under its group (${path.split("/")[1]})`, async () => {
      mount(withNotes(), path);
      const table = await screen.findByRole("table", { name: "Menu" });
      const rows = within(table).getAllByRole("row").slice(1);
      expect(rows.map((one) => one.textContent)).toEqual([
        expect.stringContaining("Synthetic crostini"),
        expect.stringContaining("Kitchen note for Appetizers: Fire at 6"),
        expect.stringContaining("Synthetic short rib"),
        expect.stringContaining("Synthetic tart"),
      ]);
      expect(rows[0].querySelector("em")?.textContent).toBe("Two per guest");
      expect(rows[2].querySelector("em")?.textContent).toBe("Plate the jus last\nWarm plates");
      expect(rows[3].querySelector("em")).toBeNull();
      // A group with no dish on the sheet keeps its note under the table.
      expect(screen.getByRole("list", { name: "Kitchen notes" }).textContent).toBe("Kitchen note for Late night: Ask the captain");
      expect(screen.getByRole("table", { name: "Drinks (non-alcoholic)" }).querySelector("em")?.textContent).toBe("Mint sprig");
    });
  }

  for (const path of [`/kitchen/events/${eventId}`, `/print/kitchen/events/${eventId}`]) {
    it(`leaves out a Menu and drinks with nothing in them, heading and all (${path.split("/")[1]})`, async () => {
      mount({ ...menu(notes), dishes: [], drinks: [] }, path);
      await screen.findByRole("region", { name: "Event notes" });
      expect(screen.queryByRole("heading", { name: "Menu" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Drinks (non-alcoholic)" })).toBeNull();
      for (const name of ["Menu", "Drinks (non-alcoholic)"]) expect(screen.queryByRole("table", { name })).toBeNull();
    });

    it(`keeps the Menu for a kitchen note with no dish (${path.split("/")[1]})`, async () => {
      mount({ ...menu(notes), dishes: [], drinks: [], kitchenNotes: [{ group: "", note: "Nut-free kitchen", recipeIds: [] }] }, path);
      expect(await screen.findByRole("heading", { name: "Menu" })).toBeTruthy();
      expect(screen.getByRole("list", { name: "Kitchen notes" }).textContent).toContain("Nut-free kitchen");
    });
  }

  it("no notes, no italics and no kitchen notes", async () => {
    mount(menu(notes));
    const table = await screen.findByRole("table", { name: "Menu" });
    expect(table.querySelector("em")).toBeNull();
    expect(screen.queryByRole("list", { name: "Kitchen notes" })).toBeNull();
  });

  it("the print preview has no links, the event notes first", async () => {
    mount(menu(notes), `/print/kitchen/events/${eventId}`);
    const document = await screen.findByText("Food ready by").then((node) => node.closest(".kitchen-event-document")!);
    expect(document.firstElementChild?.classList.contains("kitchen-allergies")).toBe(true);
    expect(document.querySelectorAll("a")).toHaveLength(0);
    expect(within(document as HTMLElement).queryByRole("columnheader", { name: "Recipe" })).toBeNull();
  });
});

describe("the kitchen's drinks", () => {
  const row = (itemName: string, quantity: number, unit = "each", shortfall = 0) => ({ itemName, quantity, unit, shortfall });
  it("keeps the non-alcoholic packages' drinks only", () => {
    expect(kitchenDrinks([
      { type: "non_alcoholic", rows: [row("Synthetic cola", 20, "each", 4), row("Synthetic tonic", 0), row("Synthetic ginger ale", 0, "each", 6)], menuItems: [{ name: "Synthetic lemonade" }], customDrinks: ["House iced tea"] },
      { type: "alcoholic", rows: [row("Synthetic vodka", 4, "each")], menuItems: [{ name: "Synthetic sangria" }], customDrinks: ["Signature cocktail"] },
    ])).toEqual([
      // Out of stock or short, the drink is still served: its whole amount shows.
      { name: "Synthetic cola", amount: "24 each", beoNote: "" },
      { name: "Synthetic ginger ale", amount: "6 each", beoNote: "" },
      { name: "Synthetic lemonade", amount: "", beoNote: "" },
      { name: "House iced tea", amount: "", beoNote: "" },
    ]);
  });
  it("gives each drink its note, a backup in use none", () => {
    const notes: Record<string, string> = { "bar:cola": "Over ice", "bar:tonic": "Backup note", "menu:lemonade": "Mint sprig", "custom:House iced tea": "Unsweetened" };
    const noteOf = (packageId: string, line: KitchenDrinkLine) =>
      packageId === "p1" ? notes[line.kind === "bar" ? `bar:${line.itemId}` : line.kind === "menu" ? `menu:${line.recipeId}` : `custom:${line.name}`] ?? "" : "";
    expect(kitchenDrinks([{
      type: "non_alcoholic", packageId: "p1",
      rows: [{ ...row("Synthetic cola", 20), itemId: "cola" }, { ...row("Synthetic tonic", 2), itemId: "tonic", backupNumber: 1 }],
      menuItems: [{ name: "Synthetic lemonade", recipeId: "lemonade" }], customDrinks: ["House iced tea"],
    }], noteOf).map((drink) => [drink.name, drink.beoNote])).toEqual([
      ["Synthetic cola", "Over ice"],
      ["Synthetic tonic", ""],
      ["Synthetic lemonade", "Mint sprig"],
      ["House iced tea", "Unsweetened"],
    ]);
  });
  it("is empty when the event has only alcoholic drinks", () => {
    expect(kitchenDrinks([{ type: "alcoholic", rows: [row("Synthetic wine", 6, "each")], menuItems: [], customDrinks: [] }])).toEqual([]);
  });
});
