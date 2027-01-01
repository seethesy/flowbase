import { TestAuth } from "../auth-provider";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KitchenEventMenuPage, KitchenEventMenuPrint } from "../../src/features/kitchen/kitchen-event-menu";
import { queryClient } from "../../src/app/queryClient";
import { noKitchenChanges } from "../../shared/kitchen-beo-changes";
import { kitchenDrinks, type KitchenDrinkLine, type KitchenEventMenu } from "../../shared/kitchen-overview";

// The Kitchen BEO of one event. Invented data only.
const eventId = "62100000-0000-4000-8000-000000000011";
const recipeId = "62100000-0000-4000-8000-000000000012";
// The event's notes block, with the allergies as a bold line and text.
const notes = {
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Guest Allergies & Dietary Restrictions", marks: [{ type: "bold" }] }] },
    { type: "paragraph", content: [{ type: "text", text: "Severe nut allergy: pack items separately" }] },
  ],
};
const menu = (eventNotes: KitchenEventMenu["eventNotes"]): KitchenEventMenu => ({
  eventId,
  title: "Synthetic gala",
  date: "2026-12-11",
  venue: "Synthetic hall",
  address: "100 Synthetic Way",
  foodReadyTime: "16:30",
  startTime: "18:00",
  endTime: "22:00",
  servings: 75,
  captain: "Casey Captain",
  chef: "Charlie Chef",
  salesManager: "Sam Sales",
  restrictions: { allergies: ["Peanuts", "Shellfish"], dietary: ["Vegan"], detail: "Fry oil shared with shellfish", noneReported: null, updatedAt: "2026-12-10T15:00:00.000Z" },
  eventNotes,
  notesSummary: { count: eventNotes ? 2 : 0, updatedAt: eventNotes ? "2026-12-14T15:00:00.000Z" : null },
  dishes: [{
    id: "62100000-0000-4000-8000-000000000013", recipeId, name: "Synthetic short rib", course: "Dinner", category: "Mains",
    display: "plated", allergens: ["Milk", "Peanuts"], dietaryTags: ["Gluten-free"], servings: 75, notes: "Sauce on the side", beoNote: "",
  }],
  drinks: [{ key: "sodas:bar:lemonade", name: "Synthetic lemonade", amount: "24 each", beoNote: "" }],
  kitchenNotes: [],
  edits: { changes: noKitchenChanges, updatedAt: null },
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

const facts = () => [...screen.getByRole("region", { name: "Event Facts" }).querySelectorAll("dl > div")]
  .map((fact) => [fact.querySelector("dt")!.textContent, fact.querySelector("dd")!.textContent]);

describe("the Kitchen BEO page", () => {
  it("shows the place, the restrictions, the facts, a card for each course, the drinks and the notes", async () => {
    mount(menu(notes));
    await screen.findByRole("heading", { name: "Synthetic gala", level: 1 });
    expect(document.querySelector(".kitchen-event-place")?.textContent).toBe("Synthetic hall · 100 Synthetic Way");
    // The guests' tags, larger than a dish's, with the kitchen's line; nothing of the notes or the dishes.
    const block = screen.getByRole("region", { name: "Guest Restrictions" });
    const column = (tone: string) => within(block.querySelector(`[data-restrictions-column="${tone}"]`) as HTMLElement);
    expect(column("allergy").getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Peanuts", "Shellfish"]);
    expect(column("dietary").getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Vegan"]);
    expect(block.querySelectorAll(".guest-tag:not(.guest-tag--large)")).toHaveLength(0);
    expect(block.textContent).toContain("Fry oil shared with shellfish");
    for (const other of ["Severe nut allergy", "Milk", "Sauce on the side"]) expect(block.textContent).not.toContain(other);
    expect(facts()).toEqual([
      ["Food Ready By", "4:30 PM"], ["Servings", "75"], ["Date", "Fri, Dec 11, 2026"], ["Event", "6:00 PM – 10:00 PM"],
      ["Captain", "Casey Captain"], ["Chef", "Charlie Chef"], ["Sales Manager", "Sam Sales"],
    ]);
    const course = screen.getByRole("region", { name: "Dinner" });
    expect(course.querySelector(".section-heading")?.textContent).toBe("DinnerPlated");
    const [line] = within(within(course).getAllByRole("list")[0]).getAllByRole("listitem");
    expect(line.querySelector(".kitchen-line__quantity")?.textContent).toBe("75servings");
    for (const text of ["Mains", "Sauce on the side"]) expect(line.textContent).toContain(text);
    // What a guest is allergic to is filled and says so in words; the others are outlined.
    expect([...line.querySelectorAll("[data-tag-tone]")].map((tag) => [tag.textContent, tag.getAttribute("data-tag-mark")]))
      .toEqual([["Peanuts", "warning"], ["Milk", "plain"], ["Gluten-free", null]]);
    expect(within(line).getByRole("img", { name: "Guest Allergy" })).toBeTruthy();
    expect(line.querySelector(".guest-tag--large")).toBeNull();
    expect(within(line).getByRole("link", { name: "Synthetic short rib" }).getAttribute("href")).toBe(`/recipes/${recipeId}`);
    expect(screen.getByRole("list", { name: "Non-Alcoholic Drinks" }).textContent).toBe("Synthetic lemonade 24 each");
    // Print is the main action; Print preview is under More and
    // opens the print page.
    expect(screen.getByRole("button", { name: "Print" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Print Preview" })).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "More" }));
    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Print Preview"]);
    fireEvent.click(options[0]);
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "More" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
  });

  it("says TBD for a food ready time nobody set and leaves out the other facts nobody gave", async () => {
    mount({ ...menu(null), address: "", foodReadyTime: null, endTime: null, servings: null, captain: null, chef: null, salesManager: null });
    await screen.findByRole("heading", { name: "Synthetic gala", level: 1 });
    expect(facts()).toEqual([["Food Ready By", "TBD"], ["Date", "Fri, Dec 11, 2026"], ["Event", "6:00 PM"]]);
    expect(document.querySelector(".kitchen-event-place")?.textContent).toBe("Synthetic hall");
  });

  it("keeps the event's notes read-only after the courses, with how many and when they changed", async () => {
    mount(menu(notes));
    const box = await screen.findByRole("region", { name: "Notes" });
    expect(box.textContent).toContain("2 notes · updated Dec 14");
    expect(box.querySelector(".rich-text strong")?.textContent).toBe("Guest Allergies & Dietary Restrictions");
    expect(within(box).queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("region", { name: "Dinner" }).compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("folds long notes to their first lines until Show All", async () => {
    const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(400);
    try {
      mount(menu(notes));
      const box = await screen.findByRole("region", { name: "Notes" });
      const text = () => box.querySelector("#kitchen-notes-text")!.className;
      expect(text()).toContain("--folded");
      fireEvent.click(within(box).getByRole("button", { name: "Show All" }));
      expect(text()).not.toContain("--folded");
      expect(within(box).getByRole("button", { name: "Show Less" })).toHaveAttribute("aria-expanded", "true");
    } finally {
      height.mockRestore();
    }
  });

  it("has neither a drinks nor a notes card for an event without them, and says when nobody reviewed the restrictions", async () => {
    mount({ ...menu(null), drinks: [], restrictions: { allergies: [], dietary: [], detail: "", noneReported: null, updatedAt: null } });
    expect(await screen.findByRole("heading", { name: "Guest restrictions not reviewed" })).toBeInTheDocument();
    for (const name of ["Notes", "Non-Alcoholic Drinks"]) expect(screen.queryByRole("heading", { name })).toBeNull();
  });

  it("puts the facts before the courses on a phone", async () => {
    const media = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query.includes("max-width"), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
    }));
    try {
      mount(menu(notes));
      await screen.findByRole("region", { name: "Dinner" });
      const order = ["Guest Restrictions", "Event Facts", "Dinner", "Non-Alcoholic Drinks", "Notes"];
      const places = order.map((name) => screen.getByText((_, element) => element?.getAttribute("aria-label") === name || element?.getAttribute("aria-labelledby") === `kitchen-${name.toLowerCase()}-title`));
      for (const [index, place] of places.slice(1).entries())
        expect(places[index].compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING, order[index + 1]).toBeTruthy();
    } finally {
      media.mockRestore();
    }
  });

  // The BEO's notes on the Kitchen BEO, on the page and in print.
  const withNotes = (): KitchenEventMenu => {
    const base = menu(notes);
    const dish = base.dishes[0];
    return {
      ...base,
      dishes: [
        { ...dish, id: "62100000-0000-4000-8000-000000000021", name: "Synthetic crostini", course: "Cocktail Hour", category: "Starters", recipeId: "62100000-0000-4000-8000-000000000022", beoNote: "Two per guest" },
        { ...dish, beoNote: "Plate the jus last\nWarm plates" },
        { ...dish, id: "62100000-0000-4000-8000-000000000023", name: "Synthetic tart", category: "Desserts", recipeId: "62100000-0000-4000-8000-000000000024" },
      ],
      drinks: [{ key: "sodas:bar:lemonade", name: "Synthetic lemonade", amount: "24 each", beoNote: "Mint sprig" }],
      kitchenNotes: [
        { group: "Appetizers", note: "Fire at 6", recipeIds: ["62100000-0000-4000-8000-000000000022"] },
        { group: "Late night", note: "Ask the captain", recipeIds: [] },
      ],
    };
  };
  for (const path of [`/kitchen/events/${eventId}`, `/print/kitchen/events/${eventId}`]) {
    const where = path.split("/")[1];
    it(`shows each dish's and drink's note in italics and each group's kitchen note under its group (${where})`, async () => {
      mount(withNotes(), path);
      const cocktail = await screen.findByRole("region", { name: "Cocktail Hour" });
      expect(cocktail.querySelector("em")?.textContent).toBe("Two per guest");
      expect(cocktail.querySelector(".kitchen-group-note")?.textContent).toBe("Kitchen note for Appetizers: Fire at 6");
      const [rib, tart] = [...screen.getByRole("region", { name: "Dinner" }).querySelectorAll("[data-kitchen-line]")];
      expect(rib.querySelector("em")?.textContent).toBe("Plate the jus last\nWarm plates");
      expect(tart.querySelector("em")).toBeNull();
      // A group with no dish here keeps its note after the courses.
      expect(screen.getByText("Ask the captain").closest(".kitchen-group-note")?.textContent).toBe("Kitchen note for Late night: Ask the captain");
      expect(document.querySelector(".kitchen-drink em")?.textContent).toBe("Mint sprig");
    });

    it(`leaves out courses and drinks with nothing in them (${where})`, async () => {
      mount({ ...menu(notes), dishes: [], drinks: [] }, path);
      await screen.findByRole("heading", { name: "Notes" });
      expect(document.querySelector("[data-kitchen-line]")).toBeNull();
      for (const name of ["Menu", "Dinner", "Non-Alcoholic Drinks"]) expect(screen.queryByRole("heading", { name })).toBeNull();
    });

    it(`keeps a kitchen note with no dish (${where})`, async () => {
      mount({ ...menu(notes), dishes: [], drinks: [], kitchenNotes: [{ group: "", note: "Nut-free kitchen", recipeIds: [] }] }, path);
      expect((await screen.findByText("Nut-free kitchen")).closest("p")?.textContent).toBe("Kitchen note: Nut-free kitchen");
    });

    it(`has no quantity column when no dish has a quantity (${where})`, async () => {
      mount({ ...menu(notes), dishes: [{ ...menu(notes).dishes[0], servings: null }] }, path);
      await screen.findByText("Synthetic short rib");
      expect(document.querySelector(".kitchen-line__quantity")?.textContent).toBe("");
      expect(screen.queryByText("TBD")).toBeNull();
    });
  }
});

describe("the kitchen's drinks", () => {
  const row = (itemName: string, quantity: number, unit = "each", shortfall = 0) => ({ itemName, quantity, unit, shortfall });
  it("keeps the non-alcoholic packages' drinks only", () => {
    expect(kitchenDrinks([
      { type: "non_alcoholic", packageId: "p1", rows: [row("Synthetic cola", 20, "each", 4), row("Synthetic tonic", 0), row("Synthetic ginger ale", 0, "each", 6)], menuItems: [{ name: "Synthetic lemonade" }], customDrinks: ["House iced tea", "House iced tea"] },
      { type: "alcoholic", rows: [row("Synthetic vodka", 4, "each")], menuItems: [{ name: "Synthetic sangria" }], customDrinks: ["Signature cocktail"] },
    ])).toEqual([
      // Out of stock or short, the drink is still served: its whole amount shows.
      { key: "p1:bar:Synthetic cola", name: "Synthetic cola", amount: "24 each", beoNote: "" },
      { key: "p1:bar:Synthetic ginger ale", name: "Synthetic ginger ale", amount: "6 each", beoNote: "" },
      { key: "p1:menu:Synthetic lemonade", name: "Synthetic lemonade", amount: "", beoNote: "" },
      { key: "p1:custom:House iced tea", name: "House iced tea", amount: "", beoNote: "" },
      // The same drink twice keeps two keys.
      { key: "p1:custom:House iced tea#2", name: "House iced tea", amount: "", beoNote: "" },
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
