import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  defaultHiddenEventCards,
  eventCardChoiceInputSchema,
  eventCardShown,
  eventCards,
  hiddenEventCards,
} from "../../shared/event-cards";
import { businessDefaultsSchema } from "../../shared/settings";
import { hideHere, newRow, viewGrid } from "../../shared/page-grid";
import type { LayoutBlock } from "../../shared/layout";
import { TestAuth } from "../auth-provider";
import { cardCounts, EventCardsMenu } from "../../src/features/events/event-cards-menu";

// FLOW-483: each event shows or hides its own cards; Settings sets defaults.
describe("which cards an event shows (FLOW-483)", () => {
  it("hides Drinks by default and shows the rest (AC4)", () => {
    expect(businessDefaultsSchema.parse({}).hiddenEventCards).toEqual(["drinks"]);
    expect(hiddenEventCards({}, defaultHiddenEventCards)).toEqual(["drinks"]);
  });

  it("lets the event's own choice win over the default", () => {
    expect(eventCardShown("drinks", { drinks: true }, defaultHiddenEventCards)).toBe(true);
    expect(eventCardShown("kitchen-menu", { "kitchen-menu": false }, defaultHiddenEventCards)).toBe(false);
    expect(eventCardShown("kitchen-menu", {}, defaultHiddenEventCards)).toBe(true);
  });

  it("always shows Event details and never lists it", () => {
    expect(eventCards.map((card) => card.id)).not.toContain("event-details");
    expect(eventCardShown("event-details", { "event-details": false }, ["event-details"])).toBe(true);
    expect(eventCardChoiceInputSchema.safeParse({ cards: { "event-details": false } }).success).toBe(false);
  });

  it("takes only the page's cards, at least one", () => {
    expect(eventCardChoiceInputSchema.safeParse({ cards: { "kitchen-menu": false, drinks: true } }).success).toBe(true);
    expect(eventCardChoiceInputSchema.safeParse({ cards: { nope: true } }).success).toBe(false);
    expect(eventCardChoiceInputSchema.safeParse({ cards: {} }).success).toBe(false);
  });
});

// AC5: a row whose cards are all hidden closes up; a row with a shown card
// keeps its neighbours in place (an empty cell).
describe("hidden cards on the page grid (FLOW-483 AC5)", () => {
  const block = (id: string, x: number, y: number): LayoutBlock => ({ kind: "builtin", id, x, y, w: 1, h: 1 }) as LayoutBlock;
  const grid = { rows: [newRow([5000, 5000]), newRow([5000, 5000]), newRow([10000])] };
  const blocks = [block("client", 0, 0), block("kitchen-menu", 1, 0), block("drinks", 0, 1), block("beo", 1, 1), block("history", 0, 2)];

  it("closes up a row whose cards are all hidden on the event", () => {
    const { shown, present } = hideHere(blocks, blocks, new Set(["drinks", "beo"]));
    const view = viewGrid(grid, shown, present);
    expect(view.grid.rows).toHaveLength(2);
    expect(view.items.map((item) => [item.id, item.y])).toEqual([["client", 0], ["kitchen-menu", 0], ["history", 1]]);
  });

  it("keeps a shown card in its place beside a hidden one", () => {
    const { shown, present } = hideHere(blocks, blocks, new Set(["kitchen-menu"]));
    const view = viewGrid(grid, shown, present);
    expect(view.grid.rows[0].cols).toHaveLength(2);
    expect(view.items.filter((item) => item.y === 0).map((item) => [item.id, item.x])).toEqual([["client", 0]]);
  });

  it("changes nothing when nothing is hidden", () => {
    expect(hideHere(blocks, blocks, new Set())).toEqual({ shown: blocks, present: blocks });
  });
});

describe("the Cards menu (FLOW-483)", () => {
  const state = { choices: {}, hidden: ["drinks"], canEdit: true };

  it("lists only the cards this viewer could see on the page and counts the shown ones (AC7)", () => {
    render(<TestAuth><EventCardsMenu eventId="e1" state={state} visibleIds={["kitchen-menu", "drinks", "client"]} onChange={vi.fn()} /></TestAuth>);
    expect(screen.getByRole("combobox", { name: "Cards" })).toHaveTextContent("Cards · 2 of 3");
  });

  it("is not shown without Events write (AC3)", () => {
    render(<TestAuth><EventCardsMenu eventId="e1" state={{ ...state, canEdit: false }} visibleIds={["kitchen-menu"]} onChange={vi.fn()} /></TestAuth>);
    expect(screen.queryByRole("combobox", { name: "Cards" })).toBeNull();
  });
});

// FLOW-848: Canva designs is in the Cards list under Marketing; on an event with
// no design tagged it is greyed with why, can't be ticked and isn't counted.
describe("Canva designs in the Cards menu (FLOW-848 AC6)", () => {
  const state = { choices: {}, hidden: ["drinks"], canEdit: true };

  it("lists Canva designs and Influencers under Marketing", () => {
    expect(eventCards.filter((card) => card.group === "Marketing").map((card) => card.name)).toEqual(["Canva designs", "Influencers"]);
  });

  it("greys Canva designs with the hint when the event has no design, and leaves it out of the count", async () => {
    const onChange = vi.fn();
    render(<TestAuth><EventCardsMenu eventId="e1" state={state} visibleIds={["kitchen-menu", "influencers"]} unavailable={["canva-designs"]} onChange={onChange} /></TestAuth>);
    const menu = screen.getByRole("combobox", { name: "Cards" });
    expect(menu).toHaveTextContent("Cards · 2 of 2");
    const user = userEvent.setup();
    await user.click(menu);
    const canva = screen.getByRole("option", { name: /Canva designs/ });
    expect(canva).toHaveAttribute("aria-disabled", "true");
    expect(canva).toHaveAttribute("aria-selected", "false");
    expect(canva).toHaveTextContent("Shows when a design is tagged with this event");
    expect(canva).toHaveAttribute("title", "Shows when a design is tagged with this event");
    await user.click(canva);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("counts Canva designs like any card once a design is tagged", () => {
    const counts = cardCounts({ ...state, hidden: ["canva-designs"] }, ["canva-designs", "influencers"]);
    expect(counts.available.map((card) => card.id)).toEqual(["canva-designs", "influencers"]);
    expect(counts.shown).toEqual(["influencers"]);
  });
});
