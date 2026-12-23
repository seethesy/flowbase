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
import { eventPage } from "../../shared/page-layout-defaults";
import { businessDefaultsSchema } from "../../shared/settings";
import { hideHere, newRow, viewGrid } from "../../shared/page-grid";
import type { LayoutBlock } from "../../shared/layout";
import { TestAuth } from "../auth-provider";
import { cardCounts, EventCardsMenu } from "../../src/features/events/event-cards-menu";

// Each event shows or hides its own cards; Settings sets defaults.
describe("which cards an event shows", () => {
  it("shows every card by default, and hides the ones Settings names", () => {
    expect(businessDefaultsSchema.parse({}).hiddenEventCards).toEqual([]);
    expect(hiddenEventCards({}, defaultHiddenEventCards)).toEqual([]);
    expect(hiddenEventCards({}, ["staff"])).toEqual(["staff"]);
  });

  it("lets the event's own choice win over the default", () => {
    expect(eventCardShown("staff", { staff: true }, ["staff"])).toBe(true);
    expect(eventCardShown("kitchen-menu", { "kitchen-menu": false }, defaultHiddenEventCards)).toBe(false);
    expect(eventCardShown("kitchen-menu", {}, defaultHiddenEventCards)).toBe(true);
  });

  it("lists only cards the page has, At a glance not among them", () => {
    const { heights } = eventPage;
    expect(Object.keys(heights).filter((id) => !eventCards.some((card) => card.id === id))).toEqual(["at-a-glance"]);
    for (const { id } of eventCards) expect(heights).toHaveProperty(id);
    expect(eventCardChoiceInputSchema.safeParse({ cards: { client: false } }).success).toBe(false);
  });

  it("takes only the page's cards, at least one", () => {
    expect(eventCardChoiceInputSchema.safeParse({ cards: { "kitchen-menu": false, staff: true } }).success).toBe(true);
    expect(eventCardChoiceInputSchema.safeParse({ cards: { nope: true } }).success).toBe(false);
    expect(eventCardChoiceInputSchema.safeParse({ cards: {} }).success).toBe(false);
  });
});

// A row whose cards are all hidden closes up; a row with a shown card
// keeps its neighbours in place (an empty cell).
describe("hidden cards on the page grid", () => {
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

describe("the Cards menu", () => {
  const state = { choices: {}, hidden: ["poster"], tabs: [], canEdit: true };

  it("lists only the cards this viewer could see on the page, the shown ones ticked", async () => {
    render(<TestAuth><EventCardsMenu eventId="e1" state={state} visibleIds={["kitchen-menu", "poster", "staff"]} onChange={vi.fn()} /></TestAuth>);
    const menu = screen.getByRole("combobox", { name: "Cards" });
    expect(menu).toHaveTextContent(/^Cards$/);
    await userEvent.setup().click(menu);
    expect(screen.getAllByRole("option").map((option) => [option.textContent, option.getAttribute("aria-selected")]))
      .toEqual([["Select all", "false"], ["Menu", "true"], ["Staffing", "true"], ["Poster", "false"]]);
  });

  it("is not shown without Events write", () => {
    render(<TestAuth><EventCardsMenu eventId="e1" state={{ ...state, canEdit: false }} visibleIds={["kitchen-menu"]} onChange={vi.fn()} /></TestAuth>);
    expect(screen.queryByRole("combobox", { name: "Cards" })).toBeNull();
  });
});

// Canva designs is in the Cards list under Marketing; on an event with
// no design tagged it is greyed with why, can't be ticked and isn't counted.
describe("Canva designs in the Cards menu", () => {
  const state = { choices: {}, hidden: ["poster"], tabs: [], canEdit: true };

  it("lists Poster, Canva designs and Influencers under Marketing", () => {
    expect(eventCards.filter((card) => card.group === "Marketing").map((card) => card.name)).toEqual(["Poster", "Canva designs", "Influencers"]);
  });

  it("greys Canva designs with the hint when the event has no design", async () => {
    const onChange = vi.fn();
    render(<TestAuth><EventCardsMenu eventId="e1" state={state} visibleIds={["kitchen-menu", "influencers"]} unavailable={["canva-designs"]} onChange={onChange} /></TestAuth>);
    const menu = screen.getByRole("combobox", { name: "Cards" });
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
