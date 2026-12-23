import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptyLayout, layoutDocSchema, type LayoutDoc } from "../../shared/layout";
import { changeDeletedItem, layoutItems } from "../../shared/layout-deletion";
import { T } from "../../src/app/copy";
import { EditorProvider } from "../../src/app/live-edit/editor-context";
import { PageLayoutProvider, type PageLayout } from "../../src/app/live-edit/layout-context";
import { LayoutBlockContext } from "../../src/app/live-edit/layout-deletion";
import { actsOnPress, CardParts, LayoutItem, splitHeadingActions } from "../../src/app/live-edit/layout-row";
import { Section } from "../../src/components/shared";
import { TestAuth } from "../auth-provider";

// Every part of a built-in card is a layout item. Company settings ›
// Records' Event cards (a parts block) and the dashboard's My Leads (a card
// builder card, not one of parts) stand in for the real pages.
const deleted = { at: "2026-12-04T09:00:00.000Z", by: "Admin", name: "Save event cards" };
const layoutOf = (doc: LayoutDoc | null, editing = false, update = vi.fn(), pageKey = "settings.events"): PageLayout =>
  ({ pageKey, record: null, saved: doc, doc, editing, update, reset: vi.fn(), dirty: false });

// A card whose body is one <form>, like the Event cards card.
const card = (
  <Section title={<T id="test.event-cards.title">Event cards</T>} action={<LayoutItem id="test.event-cards.help" name="Help"><button type="button">Help</button></LayoutItem>}>
    <form>
      <p className="settings-hint"><T id="test.event-cards.hint">Which cards an event page shows until someone changes it on that event.</T></p>
      <fieldset><legend>Planning</legend></fieldset>
      <div className="form-actions"><button type="submit"><T id="test.event-cards.save">Save event cards</T></button></div>
    </form>
  </Section>
);
const mount = (layout: PageLayout, blockId = "event-cards", node = card) =>
  render(
    <TestAuth><EditorProvider><PageLayoutProvider value={layout}>
      <LayoutBlockContext.Provider value={blockId}>{node}</LayoutBlockContext.Provider>
    </PageLayoutProvider></EditorProvider></TestAuth>,
  );
const parts = () => [...document.querySelectorAll("form > *")].map((element) => element.getAttribute("data-row-item") ?? element.tagName.toLowerCase());
const PARTS = "test.event-cards.title.parts";

describe("a built-in card's parts", () => {
  it("makes each part of a card of parts an item, looking through the card's form", () => {
    mount(layoutOf(null, true));
    expect(parts()).toEqual(["test.event-cards.hint", "fieldset", "test.event-cards.save"]);
    // Long words make a short name.
    expect(screen.getByRole("group", { name: "Which cards an event page shows until…" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Save event cards" })).toBeTruthy();
  });

  it("leaves a card that is not one of parts as the code draws it", () => {
    mount(layoutOf(null, true, vi.fn(), "dashboard.home"), "my-leads");
    expect(document.querySelector(".layout-part")).toBeNull();
  });

  it("saves the order, a hidden hint and a restyled button, and shows them in view mode", () => {
    const doc: LayoutDoc = { ...emptyLayout(), rows: { [PARTS]: {
      order: ["test.event-cards.save", "test.event-cards.hint"],
      items: { "test.event-cards.hint": { hidden: true }, "test.event-cards.save": { style: { background: "#edf3ee" } } },
    } } };
    expect(layoutDocSchema.safeParse(doc).success).toBe(true);
    mount(layoutOf(doc));
    // The hint is hidden; the button kept its place in the form, so Save still submits it.
    expect(parts()).toEqual(["test.event-cards.save", "fieldset"]);
    const save = document.querySelector('[data-row-item="test.event-cards.save"]')!;
    expect(save.className).toContain("layout-part");
    expect(save.className).toContain("layout-styled-bg");
    expect(save.querySelector("button")?.closest("form")).toBeTruthy();
  });

  it("moves a part up or down within its card", async () => {
    const update = vi.fn();
    mount(layoutOf(null, true, update));
    fireEvent.pointerDown(screen.getByRole("group", { name: "Save event cards" }));
    fireEvent.click(await screen.findByRole("button", { name: "Move Save event cards up" }));
    expect(update.mock.calls[0][0](emptyLayout()).rows[PARTS].order).toEqual(["test.event-cards.save", "test.event-cards.hint"]);
    expect(screen.getByRole("button", { name: "Move Save event cards down" })).toBeDisabled();
  });

  it("warns that deleting a part that acts stops what it does", async () => {
    mount(layoutOf(null, true));
    fireEvent.pointerDown(screen.getByRole("group", { name: "Save event cards" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete Save event cards" }));
    expect(await screen.findByText(/This removes Save event cards from this card: what it does stops working here until you restore it\./)).toBeTruthy();
    expect(actsOnPress(<p><T id="a.b">Hint</T></p>)).toBe(false);
    expect(actsOnPress(<div><button type="submit">Go</button></div>)).toBe(true);
  });

  it("lists a deleted part in the Deleted panel and restores it", () => {
    const doc: LayoutDoc = { ...emptyLayout(), rows: { "lists.archived-row": { items: { "settings.list-settings.restore": { deleted } } } } };
    expect(layoutItems(doc).map((item) => [item.key, item.kind])).toEqual([["row-item/lists.archived-row/settings.list-settings.restore", "Button"]]);
    const parted: LayoutDoc = { ...emptyLayout(), rows: { [PARTS]: { items: { "test.event-cards.save": { deleted } } } } };
    expect(layoutItems(parted)[0].kind).toBe("Part");
    expect(changeDeletedItem(parted, `row-item/${PARTS}/test.event-cards.save`, "restore").rows![PARTS].items!["test.event-cards.save"]).toEqual({});
  });

  it("moves a heading's button into the card and back", async () => {
    const doc: LayoutDoc = { ...emptyLayout(), rows: { "test.event-cards.title.actions": { items: { "test.event-cards.help": { inCard: true } } } } };
    expect(layoutDocSchema.safeParse(doc).success).toBe(true);
    const update = vi.fn();
    mount(layoutOf(doc, true, update));
    // In the card's body now, its first part; no longer in the heading.
    expect(document.querySelector(".section-heading [data-row-item]")).toBeNull();
    expect(document.querySelector('.layout-part[data-row-item="test.event-cards.help"]')).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole("group", { name: "Help" }));
    fireEvent.click(await screen.findByRole("button", { name: "Move Help to the card's heading" }));
    const back = update.mock.calls[0][0](doc);
    expect(back.rows["test.event-cards.title.actions"].items["test.event-cards.help"]).toEqual({});
    // Outside a card of parts every button stays in the heading.
    expect(splitHeadingActions(<button type="button"><T id="x.y">Go</T></button>, { "x.y": { inCard: true } }, false)[1]).toBeNull();
  });

  it("offers Move into card on a heading's button in a card of parts", async () => {
    const update = vi.fn();
    mount(layoutOf(null, true, update));
    fireEvent.pointerDown(screen.getByRole("group", { name: "Help" }));
    fireEvent.click(await screen.findByRole("button", { name: "Move Help into the card" }));
    const moved = update.mock.calls[0][0](emptyLayout());
    expect(moved.rows["test.event-cards.title.actions"].items["test.event-cards.help"]).toEqual({ inCard: true });
    expect(moved.rows[PARTS].order).toEqual(["test.event-cards.help"]);
  });

  it("parts a block's own content, leaving a Section inside it whole", () => {
    mount(layoutOf(null, true, vi.fn(), "events.closeout"), "finish", (
      <CardParts rowKey="finish.parts">
        <p><T id="test.closeout.final-notes">Final notes</T></p>
        <button type="button"><T id="test.closeout.close-out">Close out event</T></button>
        <Section title={<T id="test.closeout.inner">Inner</T>}><p>Body</p></Section>
      </CardParts>
    ));
    const items = [...document.querySelectorAll("[data-row-item]")].map((element) => element.getAttribute("data-row-item"));
    expect(items).toEqual(["test.closeout.final-notes", "test.closeout.close-out"]);
  });

  it("never makes a wrapper around a Section a part, so the block still drags by its frame (Event page's hub sections)", () => {
    mount(layoutOf(null, true, vi.fn(), "events.detail"), "event-notes", (
      <CardParts rowKey="event-notes.parts">
        <div className="event-hub-section">
          <Section title={<T id="test.notes">Notes</T>}>
            <LayoutItem id="test.notes-body" name="Notes body"><p>Body</p></LayoutItem>
          </Section>
        </div>
      </CardParts>
    ));
    // Only the Section's own part; nothing wraps the whole card.
    const items = [...document.querySelectorAll("[data-row-item]")];
    expect(items.map((element) => element.getAttribute("data-row-item"))).toEqual(["test.notes-body"]);
    expect(items[0].closest("section")).toBeTruthy();
  });
});
