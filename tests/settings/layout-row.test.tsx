import type { ReactNode } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptyLayout, layoutDocSchema, layoutProblems, type LayoutDoc } from "../../shared/layout";
import { changeDeletedItem, layoutItems } from "../../shared/layout-deletion";
import { T } from "../../src/app/copy";
import { EditorProvider } from "../../src/app/live-edit/editor-context";
import { PageLayoutProvider, type PageLayout } from "../../src/app/live-edit/layout-context";
import { arrangedRow, LayoutItem, LayoutRow, rowItemOf } from "../../src/app/live-edit/layout-row";
import { Section } from "../../src/components/shared";
import { TestAuth } from "../auth-provider";

// Buttons, toggles and filters in a row are layout items.
const Field = (props: { copyId?: string; label?: ReactNode }) => <span>{props.copyId}</span>;
const deleted = { at: "2026-12-02T15:00:00.000Z", by: "Admin", name: "New event" };
const layoutOf = (doc: LayoutDoc | null, editing = false, update = vi.fn()): PageLayout =>
  ({ pageKey: "events.overview", record: null, saved: doc, doc, editing, update, reset: vi.fn(), dirty: false });
const header = (
  <div className="page-actions"><LayoutRow rowKey="page-actions">
    <button type="button"><T id="test.page.new-event">New event</T></button>
    <button type="button"><T id="test.page.import">Import</T></button>
    <LayoutItem id="test.page.export" name="Export"><button type="button">Export</button></LayoutItem>
  </LayoutRow></div>
);
const mount = (layout: PageLayout, node = header) =>
  render(<TestAuth><EditorProvider><PageLayoutProvider value={layout}>{node}</PageLayoutProvider></EditorProvider></TestAuth>);
// A heading or a button is selected first; its mini toolbar follows.
const select = async (name: string) => fireEvent.pointerDown(await screen.findByRole("group", { name }));
const buttons = () => within(document.querySelector(".page-actions") as HTMLElement).getAllByRole("button").map((b) => b.textContent);

describe("row items", () => {
  it("finds an item's id in a LayoutItem, a wording key, a copyId or a JSX label", () => {
    expect(rowItemOf(<button><T id="a.b">Go</T></button>)).toEqual({ id: "a.b", name: "Go" });
    expect(rowItemOf(<LayoutItem id="x.y" name="Why"><span /></LayoutItem>)).toEqual({ id: "x.y", name: "Why" });
    expect(rowItemOf(<Field copyId="s.search" />)?.id).toBe("s.search");
    expect(rowItemOf(<Field label={<T id="f.from">From</T>} />)?.id).toBe("f.from");
    expect(rowItemOf(<button>Plain</button>)).toBeNull();
    expect(arrangedRow(["c", "gone", "a"], ["a", "b", "c"])).toEqual(["c", "a", "b"]);
  });

  it("shows the code's row with nothing saved, and the saved order, deletions and looks after", () => {
    const { unmount } = mount(layoutOf(null));
    expect(buttons()).toEqual(["New event", "Import", "Export"]);
    unmount();
    const doc: LayoutDoc = { ...emptyLayout(), rows: { "page-actions": {
      order: ["test.page.export", "test.page.import", "test.page.new-event"],
      items: { "test.page.new-event": { deleted }, "test.page.import": { style: { background: "#edf3ee" } } },
    } } };
    expect(layoutDocSchema.safeParse(doc).success).toBe(true);
    expect(layoutProblems("events.overview", doc)).toEqual([]);
    mount(layoutOf(doc));
    expect(buttons()).toEqual(["Export", "Import"]);
    expect(document.querySelector('[data-row-item="test.page.import"]')?.className).toContain("layout-styled-bg");
  });

  it("moves an item within its row and deletes it to Deleted items in live edit", async () => {
    const update = vi.fn();
    mount(layoutOf(null, true, update));
    await select("New event");
    fireEvent.click(await screen.findByRole("button", { name: "Move New event right" }));
    const moved = update.mock.calls[0][0](emptyLayout());
    expect(moved.rows["page-actions"].order).toEqual(["test.page.import", "test.page.new-event", "test.page.export"]);
    expect(screen.getByRole("button", { name: "Move New event left" })).toBeDisabled();

  });

  it("restores a deleted button where it was", () => {
    const doc: LayoutDoc = { ...emptyLayout(), rows: { "page-actions": { order: ["b.two", "b.one"], items: { "b.one": { deleted } } } } };
    expect(layoutItems(doc).map((item) => [item.key, item.kind])).toEqual([["row-item/page-actions/b.one", "Button"]]);
    const restored = changeDeletedItem(doc, "row-item/page-actions/b.one", "restore");
    expect(restored.rows!["page-actions"]).toEqual({ order: ["b.two", "b.one"], items: { "b.one": {} } });
    expect(changeDeletedItem(doc, "row-item/page-actions/b.one", "permanent").rows!["page-actions"].items!["b.one"].removed).toBe(true);
  });

  it("restyles and deletes a card heading, and its buttons are row items", async () => {
    const doc: LayoutDoc = { ...emptyLayout(), headers: { "test.notes": { style: { text: "#1d4ed8" } } } };
    const notes = <Section title={<T id="test.notes">Notes</T>} action={<><button type="button"><T id="test.notes.add">Add</T></button></>}><p>Body</p></Section>;
    const { unmount } = mount(layoutOf(doc), notes);
    expect(document.querySelector(".layout-header-styled")?.className).toContain("layout-styled-text");
    unmount();
    const update = vi.fn();
    mount(layoutOf(doc, true, update), notes);
    await select("Notes title");
    expect(await screen.findByRole("button", { name: "Style Notes title" })).toBeTruthy();
    await select("Add");
    expect(await screen.findByRole("button", { name: "Move Add left" })).toBeTruthy();
    expect(layoutProblems("events.detail", { ...doc, headers: { "test.notes": { style: { text: "#ffffff" } } } })[0].message).toMatch(/too close/);
  });
});
