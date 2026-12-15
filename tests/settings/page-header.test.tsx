import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { emptyLayout, layoutDocSchema, type LayoutDoc } from "../../shared/layout";
import { T } from "../../src/app/copy";
import { PageLayoutProvider, type PageLayout } from "../../src/app/live-edit/layout-context";
import { PageHeader } from "../../src/app/live-edit/page-header";
import { describeElement } from "../../src/app/live-edit/element-kinds";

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
