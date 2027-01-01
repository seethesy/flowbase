import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { cardCanFold, emptyLayout, isSingleRowPage, layoutDocSchema, pageFoldAllShown, singleRowPages, type LayoutDoc } from "../../shared/layout";
import { T } from "../../src/app/copy";
import { EditorProvider, useEditor } from "../../src/app/live-edit/editor-context";
import { PageLayoutProvider, type PageLayout } from "../../src/app/live-edit/layout-context";
import { PageHeader } from "../../src/app/live-edit/page-header";
import HeaderInspector from "../../src/app/live-edit/page-header-inspector";
import { describeElement } from "../../src/app/live-edit/element-kinds";
import { Section } from "../../src/components/shared";
import { FoldAllProvider } from "../../src/components/shared/card-fold";
import { TestAuth } from "../auth-provider";

function mount(doc: LayoutDoc = emptyLayout(), editing = false) {
  const layout: PageLayout = { pageKey: "test.page", doc, saved: doc, record: null, editing, update: vi.fn(), reset: vi.fn(), dirty: false };
  return render(<PageLayoutProvider value={layout}><PageHeader title={<T id="test.header.title">Example</T>} subtitle={<T id="test.header.subtitle">Helpful detail</T>}>
    <button><T id="test.header.first">First</T></button><button><T id="test.header.second">Second</T></button>
  </PageHeader></PageLayoutProvider>);
}
it("shows a protected header with subheading off, ignoring legacy heading deletion", () => {
  mount({ ...emptyLayout(), headers: { "page-title": { removed: true } } });
  expect(screen.getByRole("heading", { name: "Example", level: 1 })).toBeVisible();
  expect(screen.queryByText("Helpful detail")).toBeNull();
  expect(describeElement("header").actions).toEqual(["edit", "hide"]);
  expect(describeElement("header").tabs).not.toContain("style");
});
it("hides the complete header in view mode and reports its buttons in edit mode", () => {
  const doc = { ...emptyLayout(), pageHeader: { hidden: true } };
  const view = mount(doc);
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  view.unmount();
  mount(doc, true);
  expect(screen.getByText("Header hidden · 2 buttons hidden with it")).toBeVisible();
});
it("round-trips header choices, orders buttons on each side and enables the retained subheading", () => {
  const doc = layoutDocSchema.parse({ ...emptyLayout(), pageHeader: { subheadingShown: true, order: ["test.header.second", "test.header.first"], buttons: { "test.header.second": { side: "left", variant: "outline" } } } });
  mount(doc);
  expect(screen.getByText("Helpful detail")).toBeVisible();
  expect(document.querySelector(".page-header-left")?.textContent).toBe("Second");
  expect(document.querySelector(".page-header-right")?.textContent).toBe("First");
  expect(document.querySelector('[data-header-action="test.header.second"]')).toHaveAttribute("data-variant", "outline");
});
it("refuses deletion, position and free styles in saved header settings", () => {
  for (const pageHeader of [{ deleted: true }, { x: 1 }, { style: { fontSize: 40 } }]) {
    expect(layoutDocSchema.safeParse({ ...emptyLayout(), pageHeader }).success).toBe(false);
  }
});
it("hides the page name when it repeats the title, and the Admin can show it", () => {
  const view = mount();
  expect(screen.getByRole("heading", { name: "Example", level: 1 })).toBeVisible();
  expect(document.querySelector(".page-header-title .eyebrow")).toBeNull();
  view.unmount();
  mount(layoutDocSchema.parse({ ...emptyLayout(), pageHeader: { pageNameShown: true } }));
  expect(document.querySelector(".page-header-title .eyebrow")?.textContent).toBe("Example");
});
it("the Content tab's Show page name box saves pageNameShown", () => {
  expect(layoutDocSchema.parse({ ...emptyLayout(), pageHeader: { pageNameShown: false } }).pageHeader?.pageNameShown).toBe(false);
  expect(layoutDocSchema.safeParse({ ...emptyLayout(), pageHeader: { pageNameShown: "yes" } }).success).toBe(false);
});

// The page's Collapse / Expand: the "Show collapse all" switch saved with the
// header, the page's default, and a page where no card can collapse.
const layoutOf = (pageKey: string, doc: LayoutDoc, update = vi.fn()): PageLayout => ({ pageKey, doc, saved: doc, record: null, editing: false, update, reset: vi.fn(), dirty: false });
const withHeader = (pageHeader: NonNullable<LayoutDoc["pageHeader"]>) => layoutDocSchema.parse({ ...emptyLayout(), pageHeader });
const card = <Section title="Notes" collapsible><p>Bring ice</p></Section>;
function mountPage(pageKey: string, doc: LayoutDoc, { code, cards = card }: { code?: boolean; cards?: ReactNode } = {}) {
  return render(<TestAuth><FoldAllProvider><PageLayoutProvider value={layoutOf(pageKey, doc)}>
    <PageHeader title={<T id="test.header.title">Example</T>} foldAll={code} />{cards}
  </PageLayoutProvider></FoldAllProvider></TestAuth>);
}
const foldAll = () => screen.queryByRole("button", { name: /^(Collapse|Expand)$/ });
// A card someone folded is remembered on the device.
beforeEach(() => window.localStorage.clear());

it("keeps the Show collapse all switch in the saved header and refuses anything but on or off", () => {
  expect(withHeader({ foldAll: false }).pageHeader?.foldAll).toBe(false);
  expect(withHeader({ foldAll: true }).pageHeader?.foldAll).toBe(true);
  expect(layoutDocSchema.parse(emptyLayout()).pageHeader?.foldAll).toBeUndefined();
  expect(layoutDocSchema.safeParse({ ...emptyLayout(), pageHeader: { foldAll: "off" } }).success).toBe(false);
});
it("shows Collapse by default, hides it with the switch off and brings it back with the switch on", async () => {
  const view = mountPage("test.page", emptyLayout());
  expect(await screen.findByRole("button", { name: "Collapse" })).toBeVisible();
  view.unmount();
  const off = mountPage("test.page", withHeader({ foldAll: false }));
  expect(await screen.findByRole("button", { name: "Fold Notes" })).toBeVisible();
  expect(foldAll()).toBeNull();
  off.unmount();
  mountPage("test.page", withHeader({ foldAll: true }));
  expect(await screen.findByRole("button", { name: "Collapse" })).toBeVisible();
});
it("with the switch off a card still collapses from its own header", async () => {
  const user = userEvent.setup();
  mountPage("test.page", withHeader({ foldAll: false }));
  await user.click(await screen.findByRole("button", { name: "Fold Notes" }));
  expect(screen.getByText("Bring ice")).not.toBeVisible();
  expect(foldAll()).toBeNull();
});
it("hides Collapse while no card on the page can collapse, even with the switch on", async () => {
  mountPage("test.page", withHeader({ foldAll: true }), { cards: <Section title="Notes"><p>Bring ice</p></Section> });
  expect(await screen.findByText("Bring ice")).toBeVisible();
  expect(foldAll()).toBeNull();
});
it("a page whose code turns Collapse off, and a single-row page, show it once the switch is on", async () => {
  const code = mountPage("test.page", emptyLayout(), { code: false });
  expect(await screen.findByRole("button", { name: "Fold Notes" })).toBeVisible();
  expect(foldAll()).toBeNull();
  code.unmount();
  const codeOn = mountPage("test.page", withHeader({ foldAll: true }), { code: false });
  expect(await screen.findByRole("button", { name: "Collapse" })).toBeVisible();
  codeOn.unmount();
  const single = mountPage("staff.list", emptyLayout());
  expect(await screen.findByRole("button", { name: "Fold Notes" })).toBeVisible();
  expect(foldAll()).toBeNull();
  single.unmount();
  mountPage("staff.list", withHeader({ foldAll: true }));
  expect(await screen.findByRole("button", { name: "Collapse" })).toBeVisible();
});
it("single-row pages default to no Collapse and cards that don't collapse; a saved choice wins", () => {
  expect([...singleRowPages].sort()).toEqual(["beos.library", "leads.inbox", "proposals.library", "proposals.options", "sales.time-tracking", "staff.list", "staffing.my-schedule", "staffing.schedule"]);
  for (const pageKey of singleRowPages) {
    expect(pageFoldAllShown(pageKey, undefined), pageKey).toBe(false);
    expect(pageFoldAllShown(pageKey, true), pageKey).toBe(true);
    expect(cardCanFold(pageKey, undefined), pageKey).toBe(false);
    expect(cardCanFold(pageKey, { allowed: true, start: "open", stamp: "s1" }), pageKey).toBe(true);
    expect(cardCanFold(pageKey, { allowed: false, start: "open", stamp: "s1" }), pageKey).toBe(false);
  }
  // The report grids inside Sales › Time Tracking follow their page.
  for (const pageKey of ["reports.time", "reports.operations"]) expect(cardCanFold(pageKey, null), pageKey).toBe(false);
  // Every other page keeps both, unless someone turns one off.
  for (const pageKey of ["events.detail", "sales.pipeline", "beos.list", "tasks.dashboard", undefined]) {
    expect(isSingleRowPage(pageKey)).toBe(false);
    expect(pageFoldAllShown(pageKey, undefined)).toBe(true);
    expect(pageFoldAllShown(pageKey, false)).toBe(false);
    expect(pageFoldAllShown(pageKey, undefined, false)).toBe(false);
    expect(pageFoldAllShown(pageKey, true, false)).toBe(true);
    expect(cardCanFold(pageKey, undefined)).toBe(true);
    expect(cardCanFold(pageKey, { allowed: false, start: "open" })).toBe(false);
  }
});

const InspectorHost = () => <div data-testid="inspector" ref={useEditor()?.setInspectorHost} />;
function mountInspector(pageKey: string, doc: LayoutDoc, cards: ReactNode, update = vi.fn()) {
  const layout = { ...layoutOf(pageKey, doc, update), editing: true };
  render(<TestAuth><EditorProvider><InspectorHost /><FoldAllProvider><PageLayoutProvider value={layout}>
    <HeaderInspector layout={layout} title="Example" pageName="Example" nameShown={false} foldAllShown={pageFoldAllShown(pageKey, doc.pageHeader?.foldAll)} entries={[]} />{cards}
  </PageLayoutProvider></FoldAllProvider></EditorProvider></TestAuth>);
  return { update, inspector: within(screen.getByTestId("inspector")) };
}
it("the header's Show collapse all box follows the page's default and saves the switch with the layout", async () => {
  const user = userEvent.setup();
  const { update, inspector } = mountInspector("test.page", emptyLayout(), card);
  const box = await inspector.findByRole("checkbox", { name: "Show Collapse All" });
  expect(box).toBeChecked();
  expect(inspector.queryByText(/No card on this page can collapse/)).toBeNull();
  await user.click(box);
  const change = update.mock.calls[0][0] as (doc: LayoutDoc) => LayoutDoc;
  expect(change(emptyLayout()).pageHeader).toEqual({ foldAll: false });
});
it("the box stays, with a note, while no card on the page can collapse", async () => {
  const { inspector } = mountInspector("test.page", withHeader({ foldAll: true }), <Section title="Notes"><p>Bring ice</p></Section>);
  expect(await inspector.findByRole("checkbox", { name: "Show Collapse All" })).toBeChecked();
  expect(inspector.getByText("No card on this page can collapse, so the button is hidden.")).toBeVisible();
});
it("on a single-row page the box starts off", async () => {
  const { inspector } = mountInspector("staff.list", emptyLayout(), null);
  expect(await inspector.findByRole("checkbox", { name: "Show Collapse All" })).not.toBeChecked();
});
