import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { noGuestRestrictions } from "../../shared/guest-restrictions";
import { noKitchenChanges, type KitchenBeoChanges } from "../../shared/kitchen-beo-changes";
import { setLine, setTag } from "../../shared/kitchen-beo-edits";
import type { KitchenEventMenu } from "../../shared/kitchen-overview";
import { paragraphsDoc } from "../../shared/rich-text-plain";
import { queryClient } from "../../src/app/queryClient";
import { KitchenEventMenuPage, KitchenEventMenuPrint } from "../../src/features/kitchen/kitchen-event-menu";
import { dishesGone } from "../../src/features/kitchen/use-removed-dishes";
import { TestAuth } from "../auth-provider";

// Changing a Kitchen BEO by hand, on its page. Invented data only.
const uuid = (n: number) => `62400000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const eventId = uuid(1);
const savedAt = "2026-12-10T15:00:00.000Z";
const dish = (n: number, name: string, over: Partial<KitchenEventMenu["dishes"][number]> = {}): KitchenEventMenu["dishes"][number] => ({
  id: uuid(n), recipeId: uuid(100 + n), name, course: "Dinner", category: "Mains", display: "", allergens: [], dietaryTags: [], servings: 240, notes: "", beoNote: "", ...over,
});
const menu = (over: Partial<KitchenEventMenu> = {}): KitchenEventMenu => ({
  eventId, title: "Synthetic gala", date: "2026-12-11", venue: "Synthetic hall", address: "", foodReadyTime: "16:30", startTime: "18:00", endTime: null, servings: 240,
  captain: null, chef: null, salesManager: null, restrictions: { ...noGuestRestrictions, allergies: ["Milk"], updatedAt: savedAt },
  eventNotes: paragraphsDoc("Use the side door"), notesSummary: { count: 1, updatedAt: savedAt },
  dishes: [dish(11, "Synthetic short rib", { allergens: ["Milk"] }), dish(12, "Synthetic greens")], drinks: [], kitchenNotes: [],
  edits: { changes: noKitchenChanges, updatedAt: null }, ...over,
});
const changed = (changes: KitchenBeoChanges) => menu({ edits: { changes, updatedAt: savedAt } });
const typed = setLine(menu(), noKitchenChanges, uuid(11), { amount: { quantity: "260" } });

beforeEach(() => {
  queryClient.clear();
  window.localStorage.clear();
});

type Saved = { changes: KitchenBeoChanges; foodReady?: unknown; loadedAt: string | null };
function mount(data: KitchenEventMenu, { role = "admin", path = `/kitchen/events/${eventId}`, save }: { role?: Role; path?: string; save?: (body: Saved) => Response } = {}) {
  const saves: Saved[] = [];
  const served = { data };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === `/api/kitchen/events/${eventId}` && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as Saved;
      saves.push(body);
      return save?.(body) ?? Response.json({ ...served.data, edits: { changes: body.changes, updatedAt: savedAt } });
    }
    if (url === `/api/kitchen/events/${eventId}`) return Response.json(served.data);
    if (url.startsWith("/api/recipes")) return Response.json([]);
    throw new Error(`Unexpected request ${url}`);
  });
  const router = createMemoryRouter([
    { path: "/kitchen/events/:id", element: <KitchenEventMenuPage /> },
    { path: "/print/kitchen/events/:id", element: <KitchenEventMenuPrint /> },
  ], { initialEntries: [path] });
  render(<TestAuth role={role}><QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider></TestAuth>);
  return { saves, served };
}
const row = (n: number) => document.querySelector<HTMLElement>(`[data-kitchen-line="${uuid(n)}"]`)!;
const startEdit = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  return screen.findByRole("textbox", { name: "Quantity of Synthetic short rib" }) as Promise<HTMLInputElement>;
};
const type = (name: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("the Kitchen BEO's form", () => {
  it("saves a typed quantity, which the page then marks as edited, and puts the event's back with Reset", async () => {
    const { saves } = mount(menu());
    expect((await startEdit()).value).toBe("240");
    // Nothing to print or to reset while nothing is changed.
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reset All" })).toBeDisabled();
    type("Quantity of Synthetic short rib", "260");
    press("Save");
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy());
    expect(saves).toEqual([{ changes: typed, loadedAt: null }]);
    expect(row(11).textContent).toContain("260");
    expect(within(row(11)).getByText("Edited")).toBeTruthy();
    expect(within(row(12)).queryByText("Edited")).toBeNull();

    await startEdit();
    press("Reset Synthetic short rib");
    expect(screen.getByRole("textbox", { name: "Quantity of Synthetic short rib" })).toHaveValue("240");
    press("Save");
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).toEqual({ changes: noKitchenChanges, loadedAt: savedAt });
    await waitFor(() => expect(row(11).textContent).toContain("240"));
    expect(screen.queryByText("Edited")).toBeNull();
  });

  it("asks before Cancel drops a change, and not when nothing changed", async () => {
    const { saves } = mount(menu());
    await startEdit();
    press("Cancel");
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy());
    await startEdit();
    type("Name of Synthetic short rib", "Synthetic brisket");
    press("Cancel");
    fireEvent.click(await screen.findByRole("button", { name: "Keep Editing" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Keep Editing" })).toBeNull());
    expect(screen.getByRole("textbox", { name: "Name of Synthetic brisket" })).toBeTruthy();
    press("Cancel");
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy());
    expect(row(11).textContent).toContain("Synthetic short rib");
    expect(saves).toEqual([]);
  });

  it("keeps what was typed when someone else saved first, and says so", async () => {
    mount(menu(), { save: () => Response.json({ error: { code: "STALE", message: "Changed.", requestId: uuid(9) } }, { status: 409 }) });
    await startEdit();
    type("Quantity of Synthetic short rib", "260");
    press("Save");
    expect(await screen.findByText(/^Someone else saved this Kitchen BEO/)).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Quantity of Synthetic short rib" })).toHaveValue("260");
  });

  it("refuses a dish with no name before it is sent", async () => {
    const { saves } = mount(menu());
    await startEdit();
    type("Name of Synthetic short rib", " ");
    press("Save");
    expect(await screen.findByText("Enter a name for every dish.")).toBeTruthy();
    expect(saves).toEqual([]);
  });

  it("dims a hidden dish in the form only, and shows it again", async () => {
    const { saves } = mount(changed(setLine(menu(), noKitchenChanges, uuid(11), { hidden: true })));
    await screen.findByText("Synthetic greens");
    expect(row(11)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(row(11).className).toContain("--hidden"));
    expect(within(row(11)).getByText("Hidden")).toBeTruthy();
    press("Show Synthetic short rib");
    press("Save");
    await waitFor(() => expect(saves).toEqual([{ changes: noKitchenChanges, loadedAt: savedAt }]));
  });

  it("asks before an allergen of the recipe's is taken off, not before one added here", async () => {
    const { saves } = mount(changed(setTag(menu(), noKitchenChanges, uuid(11), { tone: "allergy", label: "Soy" }, true)));
    await startEdit();
    const tags = within(screen.getByRole("group", { name: "Tags of Synthetic short rib" }));
    fireEvent.click(tags.getByRole("button", { name: /Soy/ }));
    await waitFor(() => expect(tags.queryByText("Soy")).toBeNull());
    fireEvent.click(tags.getByRole("button", { name: /Milk/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove Tag" }));
    await waitFor(() => expect(tags.queryByText("Milk")).toBeNull());
    press("Save");
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].changes.lines).toEqual({ [uuid(11)]: { removedTags: [{ tone: "allergy", label: "Milk", by: "" }] } });
  });

  it("moves a dish into the next course with the arrow keys", async () => {
    const { saves } = mount(menu({ dishes: [...menu().dishes, dish(13, "Synthetic tart", { course: "Sweets" })] }));
    await startEdit();
    fireEvent.keyDown(within(row(12)).getByRole("button", { name: /^Reorder Synthetic greens/ }), { key: "ArrowDown" });
    expect(await screen.findByText("Synthetic greens is now 1 of 2 in Sweets.")).toBeTruthy();
    press("Save");
    const sweets = await screen.findByRole("region", { name: "Sweets" });
    expect([...sweets.querySelectorAll(".kitchen-line__name")].map((name) => name.textContent)).toEqual(["Synthetic greens", "Synthetic tart"].map((name) => expect.stringContaining(name)));
    expect(saves[0].changes.lines).toEqual({ [uuid(12)]: { course: { value: "Sweets", event: "Dinner" } } });
  });

  it("adds a typed dish and takes it away again", async () => {
    const { saves } = mount(menu());
    await startEdit();
    fireEvent.click(screen.getByRole("combobox", { name: "Add a Dish to Dinner" }));
    type("A Dish Not in the Recipe Book", "Synthetic tart");
    press("Add");
    expect(await screen.findByRole("textbox", { name: "Name of Synthetic tart" })).toBeTruthy();
    expect(screen.getByText("Added")).toBeTruthy();
    press("Remove Synthetic tart");
    expect(screen.queryByRole("textbox", { name: "Name of Synthetic tart" })).toBeNull();
    press("Cancel");
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy());
    expect(saves).toEqual([]);
  });

  it("puts everything back with Reset All after asking, but not the event's Food Ready By", async () => {
    const { saves } = mount(changed(typed));
    await startEdit();
    press("Reset All");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Reset All" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Quantity of Synthetic short rib" })).toHaveValue("240"));
    expect(screen.getByLabelText("Food Ready By Minute")).toHaveValue("30");
    press("Save");
    await waitFor(() => expect(saves).toEqual([{ changes: noKitchenChanges, loadedAt: savedAt }]));
  });

  it("sends a new Food Ready By with the time it was, and links the restrictions to the event", async () => {
    const { saves } = mount(menu());
    await startEdit();
    expect(screen.getByText(/^This is the event's one time for it/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Change These on the Event" })).toHaveAttribute("href", `/events/${eventId}`);
    fireEvent.change(screen.getByLabelText("Food Ready By Minute"), { target: { value: "45" } });
    press("Save");
    await waitFor(() => expect(saves).toEqual([{ changes: noKitchenChanges, foodReady: { value: "16:45", event: "16:30" }, loadedAt: null }]));
  });
});

describe("what the kitchen changed", () => {
  it("is marked for someone who can't change it, who has no Edit", async () => {
    mount(changed(typed), { role: "kitchen_staff" });
    await screen.findByText("Edited");
    expect(row(11).textContent).toContain("260");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("is on the printout with its marks and the event's new value", async () => {
    const data = changed(typed);
    mount({ ...data, dishes: data.dishes.map((each) => ({ ...each, servings: 300 })) }, { path: `/print/kitchen/events/${eventId}` });
    await waitFor(() => expect(document.querySelector(".kitchen-paper, [data-kitchen-line]")).toBeTruthy());
    await screen.findAllByText("Edited");
    expect(row(11).textContent).toContain("260");
    expect(row(11).textContent).toContain("Event: 300 servings");
    expect(row(12).textContent).toContain("300");
    expect(row(12).textContent).not.toContain("Event:");
  });
});

describe("a dish taken off the event's menu", () => {
  it("is named once on its Kitchen BEO", async () => {
    dishesGone(eventId, [...menu().dishes, { id: uuid(13), name: "Synthetic soup" }]);
    mount(menu());
    expect(await screen.findByText("Synthetic soup was taken off the event's menu, so it is no longer on this Kitchen BEO.")).toBeTruthy();
    press("Dismiss");
    expect(screen.queryByText(/^Synthetic soup was taken off/)).toBeNull();
    expect(dishesGone(eventId, menu().dishes)).toEqual([]);
  });

  it("is not named on a first visit, and each event keeps its own dishes", () => {
    expect(dishesGone(eventId, menu().dishes)).toEqual([]);
    expect(dishesGone(uuid(2), [])).toEqual([]);
    expect(dishesGone(eventId, [menu().dishes[1]])).toEqual(["Synthetic short rib"]);
  });
});
