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
  restrictions: { allergies: ["Peanuts", "Shellfish"], dietary: ["Vegan"], detail: "Fry oil shared with shellfish", noneReported: null, updatedAt: "2026-12-10T15:00:00.000Z" },
  eventNotes,
  notesSummary: { count: eventNotes ? 2 : 0, updatedAt: eventNotes ? "2026-12-14T15:00:00.000Z" : null },
  dishes: [{
    id: "62100000-0000-4000-8000-000000000013", recipeId, name: "Synthetic short rib", category: "Mains",
    display: "plated", allergens: ["Milk"], dietaryTags: ["Gluten-free"], servings: 75, notes: "Sauce on the side", beoNote: "",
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
  it("shows the event's line, the guest restrictions apart from the dishes, the Menu and the drinks", async () => {
    mount(menu(notes));
    await screen.findByRole("heading", { name: "Synthetic gala", level: 1 });
    expect(document.querySelector(".kitchen-event-line")?.textContent)
      .toBe("Fri, Dec 11, 2026 · Synthetic hall · Food ready by 4:30 PM · 75 servings · Sales manager Sam Sales");
    // The guests' tags, larger than a dish's, with the kitchen's line; nothing of the notes or the dishes.
    const block = screen.getByRole("region", { name: "Guest restrictions" });
    const column = (tone: string) => within(block.querySelector(`[data-restrictions-column="${tone}"]`) as HTMLElement);
    expect(column("allergy").getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Peanuts", "Shellfish"]);
    expect(column("dietary").getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Vegan"]);
    expect(block.querySelectorAll(".guest-tag:not(.guest-tag--large)")).toHaveLength(0);
    expect(block.textContent).toContain("Fry oil shared with shellfish");
    for (const other of ["Severe nut allergy", "Milk", "Sauce on the side"]) expect(block.textContent).not.toContain(other);
    const table = screen.getByRole("table", { name: "Menu" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Dish", "Display", "Contains / suits", "Servings"]);
    const row = within(table).getByRole("row", { name: /Synthetic short rib/ });
    for (const text of ["Mains", "Plated", "Sauce on the side", "75"]) expect(row.textContent).toContain(text);
    // The dish's own tags: what it contains, then whom it suits.
    expect([...row.querySelectorAll("[data-tag-tone]")].map((tag) => [tag.getAttribute("data-tag-tone"), tag.textContent]))
      .toEqual([["allergy", "Milk"], ["dietary", "Gluten-free"]]);
    expect(row.querySelector(".guest-tag--large")).toBeNull();
    expect(within(row).getByRole("link", { name: "Synthetic short rib" }).getAttribute("href")).toBe(`/recipes/${recipeId}`);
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

  it("keeps the event's notes read-only under the dishes, with how many and when they changed", async () => {
    mount(menu(notes));
    const box = await screen.findByRole("region", { name: "Event notes" });
    expect(box.textContent).toContain("2 notes · updated Dec 14");
    expect(box.querySelector(".rich-text strong")?.textContent).toBe("Guest allergies & dietary restrictions");
    expect(within(box).queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("table", { name: "Menu" }).compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("folds long notes to their first lines until Show all", async () => {
    const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(400);
    try {
      mount(menu(notes));
      const box = await screen.findByRole("region", { name: "Event notes" });
      const text = () => box.querySelector("#kitchen-notes-text")!.className;
      expect(text()).toContain("--folded");
      fireEvent.click(within(box).getByRole("button", { name: "Show all" }));
      expect(text()).not.toContain("--folded");
      expect(within(box).getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");
    } finally {
      height.mockRestore();
    }
  });

  it("leaves the Event notes out when none are written, and says when nobody reviewed the restrictions", async () => {
    mount({ ...menu(null), restrictions: { allergies: [], dietary: [], detail: "", noneReported: null, updatedAt: null } });
    expect(await screen.findByRole("heading", { name: "Guest restrictions not reviewed" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Event notes" })).toBeNull();
  });

  it("hides columns no dish fills, on the page and in print", async () => {
    const plain = { ...menu(notes), dishes: [{ ...menu(notes).dishes[0], display: "" as const, allergens: [], dietaryTags: [], servings: null, notes: "" }] };
    mount(plain);
    const table = await screen.findByRole("table", { name: "Menu" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Dish"]);
  });

  it("the printout leaves the empty columns out too", async () => {
    mount({ ...menu(notes), dishes: [{ ...menu(notes).dishes[0], display: "" as const, allergens: ["Milk"], dietaryTags: [], servings: null, notes: "" }] },
      `/print/kitchen/events/${eventId}`);
    const printed = await screen.findByRole("table", { name: "Menu" });
    expect(within(printed).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Dish", "Contains / suits"]);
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

  it("the printout opens with the restrictions, repeats them on one line and ends with the whole notes, with no links", async () => {
    mount(menu(notes), `/print/kitchen/events/${eventId}`);
    const block = await screen.findByRole("region", { name: "Guest restrictions" });
    const printed = block.closest(".kitchen-event-document") as HTMLElement;
    expect(printed.firstElementChild).toBe(block);
    expect(printed.querySelectorAll("a, button")).toHaveLength(0);
    // Every tag, the guests' and the dishes', has its picture and its word.
    for (const tag of printed.querySelectorAll(".guest-tag")) expect([tag.querySelector("svg") !== null, Boolean(tag.textContent)]).toEqual([true, true]);
    // The line sits in the header group, which repeats on each page.
    expect(document.querySelector("thead [data-running-line]")?.textContent).toBe("Allergies: Peanuts, Shellfish · Dietary: Vegan");
    expect(printed.lastElementChild).toBe(screen.getByRole("region", { name: "Event notes" }));
    expect(printed.querySelector(".kitchen-event-notes__text--folded")).toBeNull();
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
