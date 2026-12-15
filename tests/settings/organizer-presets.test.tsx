import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { cardPresetOptions, type LayoutBlock } from "../../shared/layout";
import { presetLook, presetOf } from "../../shared/card-presets";
import { organizerKinds, type OrganizerKind } from "../../shared/organizers";
import { blockOrganizerKind } from "../../src/app/live-edit/element-kinds";
import { StylePanel } from "../../src/app/live-edit/layout-style";
import { blockClass } from "../../src/app/live-edit/page-grid";
import { styleClass } from "../../src/app/live-edit/layout-style-view";

// Soft, Outline, Stripe and Oreo drawn for each organizer kind, and
// the Style tab showing only the selected kind's four previews.

const at = { x: 0, y: 0, w: 4, h: 4 };
const builtin = (id: string, extra: Partial<LayoutBlock> = {}) => ({ kind: "builtin", id, ...at, ...extra }) as LayoutBlock;
const card = (display: "table" | "boxes") =>
  ({
    kind: "card",
    id: `card-${display}`,
    ...at,
    card: {
      title: "Picks",
      source: { type: "list", list: "events" },
      filters: [],
      limit: 10,
      display: display === "table" ? { type: "table", columns: [{ key: "title" }] } : { type: "boxes", boxes: [] },
    },
  }) as unknown as LayoutBlock;
const text = (variant: "divider" | "heading") => ({ kind: "text", id: variant, ...at, variant, text: "Kitchen notes" }) as LayoutBlock;
// A Card or Note organizer: content, no rows.
const content = (organizer: "card" | "note") =>
  ({
    kind: "card",
    id: `${organizer}-1`,
    ...at,
    card: { title: "Kitchen notes", organizer, source: { type: "list", list: "events" }, filters: [], limit: 1, display: { type: "boxes", boxes: [] } },
  }) as unknown as LayoutBlock;

describe("preset to look, per organizer kind", () => {
  it("draws the frame the same way on every kind", () => {
    for (const kind of organizerKinds) {
      expect(presetLook(kind, "soft")).toMatchObject({ frame: "hairline", shadow: true, edge: false, band: false });
      expect(presetLook(kind, "outline")).toMatchObject({ frame: "accent", shadow: false, edge: false, band: false });
      expect(presetLook(kind, "stripe")).toMatchObject({ frame: "hairline", edge: true, band: false });
      expect(presetLook(kind, "oreo")).toMatchObject({ frame: "hairline", edge: false, band: true });
    }
  });

  it("draws each kind's own parts", () => {
    const parts = (kind: OrganizerKind) => cardPresetOptions.map((preset) => presetLook(kind, preset).parts);
    expect(parts("card")).toEqual(["content", "content", "content", "content"]);
    expect(parts("fields")).toEqual(["boxes", "boxes-outlined", "boxes-edged", "boxes-lines"]);
    // Oreo turns a table's header row into the accent band.
    expect(parts("table")).toEqual(["table", "table-framed", "table-zebra", "table-band-header"]);
    expect(parts("note")).toEqual(["note", "note", "note-edged", "note-open"]);
  });

  it("gives every preset a different look on every kind", () => {
    for (const kind of organizerKinds) {
      const looks = cardPresetOptions.map((preset) => JSON.stringify(presetLook(kind, preset)));
      expect(new Set(looks).size).toBe(4);
    }
  });
});

describe("which organizer a block is", () => {
  it("reads Table and Fields from a custom card's display, Card and Note from its organizer kind", () => {
    expect(blockOrganizerKind("dashboard.home", card("table"))).toBe("table");
    expect(blockOrganizerKind("dashboard.home", card("boxes"))).toBe("fields");
    expect(blockOrganizerKind("dashboard.home", content("note"))).toBe("note");
    expect(blockOrganizerKind("dashboard.home", content("card"))).toBe("card");
    // A Divider (the only loose content) is not an organizer.
    expect(blockOrganizerKind("dashboard.home", text("divider"))).toBeNull();
  });

  it("takes a built-in's kind from its card config or from the tables and field cards it holds", () => {
    expect(blockOrganizerKind("clients.list", builtin("list"))).toBe("table");
    expect(blockOrganizerKind("dashboard.home", builtin("working-staff"))).toBe("table");
    expect(blockOrganizerKind("events.detail", builtin("event-details"))).toBe("fields");
    expect(blockOrganizerKind("vendors.detail", builtin("vendor-facts"))).toBe("fields");
    expect(blockOrganizerKind("events.detail", builtin("event-notes"))).toBe("card");
  });

  it("puts the kind on the block's wrapper beside its preset (a saved Stripe card stays Stripe)", () => {
    const stripe = builtin("summary", { style: { preset: "stripe", accent: "#a91e34" } });
    expect(presetOf(stripe.style)).toBe("stripe");
    expect(blockClass(stripe, "card").split(" ")).toEqual(expect.arrayContaining(["layout-preset-stripe", "layout-organizer-card"]));
    // The preset's own class stays the same.
    expect(styleClass(stripe.style)).toContain("layout-preset-stripe");
    expect(blockClass(text("heading"), null)).not.toContain("layout-organizer");
  });
});

describe("the Style tab's previews", () => {
  afterEach(cleanup);
  const previews = () =>
    within(screen.getByRole("group", { name: "Presets" }))
      .getAllByRole("button")
      .map((button) => button.querySelector(".layout-preset-preview"));

  it("shows a Table's four previews drawn as tables", () => {
    render(<StylePanel kind="card" organizerKind="table" table style={{ preset: "oreo" }} onChange={() => {}} />);
    const shown = previews();
    expect(within(screen.getByRole("group", { name: "Presets" })).getAllByRole("button").map((button) => button.textContent)).toEqual(["Soft", "Outline", "Stripe", "Oreo"]);
    expect(shown.map((preview) => preview?.getAttribute("data-preview-kind"))).toEqual(["table", "table", "table", "table"]);
    expect(shown[3]).toHaveClass("parts-table-band-header");
    expect(shown[3]).toHaveClass("has-band");
    expect(shown[2]).toHaveClass("parts-table-zebra");
  });

  it("offers a Note its own previews, without the Buttons part", () => {
    render(<StylePanel kind="card" organizer={false} organizerKind="note" style={undefined} onChange={() => {}} />);
    expect(previews().map((preview) => preview?.getAttribute("data-preview-kind"))).toEqual(["note", "note", "note", "note"]);
    expect(screen.queryByRole("button", { name: /^Buttons/ })).toBeNull();
  });

  it("draws Card previews on a card with no kind given", () => {
    render(<StylePanel kind="card" style={undefined} onChange={() => {}} />);
    expect(previews().map((preview) => preview?.getAttribute("data-preview-kind"))).toEqual(["card", "card", "card", "card"]);
  });
});
