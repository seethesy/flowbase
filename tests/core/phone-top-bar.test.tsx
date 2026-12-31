import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyLayout, layoutDocSchema, type LayoutDoc } from "../../shared/layout";
import { CopyProvider, T } from "../../src/app/copy";
import { PageHeader } from "../../src/app/live-edit/page-header";
import { PageLayoutProvider } from "../../src/app/live-edit/layout-context";
import { Breadcrumbs } from "../../src/components/layout/AppShell";
import { Tabs } from "../../src/components/shared";
import { moreTabs, scrollToTab } from "../../src/components/shared/tab-strip";
import { queryClient } from "../../src/app/queryClient";
import { PHONE_QUERY } from "../../src/components/shared/use-phone";
import { PhoneHeader } from "../../src/features/sales/structured-editor/editor-chrome";
import { TestAuth } from "../auth-provider";

// On a phone the top bar names the page with its header's title, the header
// doesn't draw the same words again, and a row of tabs shows the open one.

const width = (phone: boolean) => vi.stubGlobal("matchMedia", (media: string) => ({
  media, matches: phone && media === PHONE_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined,
}));
let wording: Record<string, string> = {};
beforeEach(() => {
  width(true);
  wording = {};
  queryClient.clear();
  vi.mocked(fetch).mockImplementation(async (input) => Response.json(String(input) === "/api/copy" ? wording : null));
});
afterEach(() => vi.restoreAllMocks());

const mount = (page: ReactNode, path = "/leads", doc: LayoutDoc = emptyLayout()) => render(
  <QueryClientProvider client={queryClient}><TestAuth><CopyProvider canEdit={false} canEditLayout={false}><MemoryRouter initialEntries={[path]}>
    <Breadcrumbs />
    <PageLayoutProvider value={{ pageKey: "test.page", doc, saved: doc, record: null, editing: false, update: vi.fn(), reset: vi.fn(), dirty: false }}>{page}</PageLayoutProvider>
  </MemoryRouter></CopyProvider></TestAuth></QueryClientProvider>,
);
const leads = <PageHeader title={<T id="test.top-bar.title">Leads</T>}><button type="button">New Lead</button></PageHeader>;
const barName = () => within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByText((_, element) => element?.getAttribute("aria-current") === "page");
const repeated = () => !document.querySelector(".fixed-page-header")!.classList.contains("is-in-top-bar");

describe("the page's name", () => {
  it("is in the top bar once, and still the page's one main heading", () => {
    mount(leads);
    expect(barName()).toHaveTextContent(/^Leads$/);
    expect(repeated()).toBe(false);
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Leads"]);
    expect(screen.getByRole("button", { name: "New Lead" })).toBeVisible();
  });

  it("is the title an Admin changed", async () => {
    wording = { "test.top-bar.title": "Incoming Leads" };
    mount(leads);
    expect(await screen.findByRole("heading", { level: 1, name: "Incoming Leads" })).toBeInTheDocument();
    expect(barName()).toHaveTextContent(/^Incoming Leads$/);
    expect(repeated()).toBe(false);
  });

  it("is the page's place in the navigation until its header is up", () => {
    const { rerender } = render(<TestAuth><MemoryRouter initialEntries={["/events/overview"]}><Breadcrumbs /></MemoryRouter></TestAuth>);
    expect(barName()).toHaveTextContent(/^Events$/);
    rerender(<TestAuth><MemoryRouter initialEntries={["/events/overview"]}><Breadcrumbs /><PageHeader title="Events Calendar" /></MemoryRouter></TestAuth>);
    expect(barName()).toHaveTextContent(/^Events Calendar$/);
  });

  it("stays in the page beside a picture, and with the page name an Admin turned on", () => {
    const { unmount } = mount(<PageHeader title="Test User" lead={<img alt="" />} />);
    expect(barName()).toHaveTextContent(/^Test User$/);
    expect(repeated()).toBe(true);
    unmount();
    mount(leads, "/leads", layoutDocSchema.parse({ ...emptyLayout(), pageHeader: { pageNameShown: true } }));
    expect(repeated()).toBe(true);
  });

  it("stays in the page while the top bar has no room for all of it", () => {
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(57);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(38);
    mount(<PageHeader title="A synthetic name that takes three lines" />);
    expect(repeated()).toBe(true);
  });

  it("is the record's in the phone's document editors, over their label", () => {
    mount(<PhoneHeader label="Proposal · Editing" title="Gala proposal" />, "/proposals/f0000000-0000-4000-8000-000000000001/edit");
    expect(barName()).toHaveTextContent(/^Gala proposal$/);
    expect(screen.getByRole("heading", { level: 1, name: "Gala proposal" })).toHaveClass("sr-only");
    expect(screen.getByText("Proposal · Editing")).toBeVisible();
  });

  it("is drawn by the page on a wider screen, under the breadcrumb", () => {
    width(false);
    mount(leads);
    expect(repeated()).toBe(true);
    expect(within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", { name: "Workspace" })).toBeInTheDocument();
  });
});

describe("a row of tabs that is wider than the phone", () => {
  // Five tabs of 100px in 300px.
  const row = (scrollLeft: number) => ({ scrollLeft, clientWidth: 300, scrollWidth: 500 });

  it.each([[0, "end"], [1, "end"], [100, "both"], [199, "start"], [200, "start"]] as const)("scrolled by %ipx fades at: %s", (left, side) => {
    expect(moreTabs(row(left))).toBe(side);
  });

  it("has no fade when every tab fits", () => {
    expect(moreTabs({ scrollLeft: 0, clientWidth: 300, scrollWidth: 300 })).toBeUndefined();
  });

  it.each([
    ["the last tab", 0, 4, 200], ["a tab cut at the right", 0, 2, 40], ["a tab cut at the left", 150, 1, 60],
    ["the first tab", 200, 0, 0], ["a tab in view", 80, 2, 80],
  ])("scrolls as little as it takes to show %s clear of the fades", (_, from, index, to) => {
    expect(scrollToTab(row(from), { left: index * 100, right: (index + 1) * 100 })).toBe(to);
  });

  const Row = () => {
    const [open, setOpen] = useState("Four");
    return <Tabs tabs={["One", "Two", "Three", "Four", "Five"]} value={open} onChange={setOpen} copyKey="test.tab-strip" />;
  };
  // jsdom lays nothing out: each tab is 100px wide, the row 300px.
  const layOut = () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(500);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const strip = this.closest("[role='tablist']");
      const index = strip && this !== strip ? [...strip.children].indexOf(this) : -1;
      return index < 0 ? new DOMRect(0, 0, 300, 40) : new DOMRect(index * 100 - strip!.scrollLeft, 0, 100, 40);
    });
  };

  it("opens on the open tab, follows another one, and leaves the row where a person scrolled it", async () => {
    layOut();
    render(<TestAuth><Row /></TestAuth>);
    const strip = screen.getByRole("tablist");
    expect(strip.scrollLeft).toBe(140);
    expect(strip.dataset.moreTabs).toBe("both");
    await userEvent.click(screen.getByRole("tab", { name: "Five" }));
    expect(strip.scrollLeft).toBe(200);
    expect(strip.dataset.moreTabs).toBe("start");
    strip.scrollLeft = 0;
    strip.dispatchEvent(new Event("scroll"));
    expect(strip.dataset.moreTabs).toBe("end");
  });

  it("is left alone on a wider screen", () => {
    width(false);
    layOut();
    render(<TestAuth><Row /></TestAuth>);
    const strip = screen.getByRole("tablist");
    expect(strip.scrollLeft).toBe(0);
    expect(strip.dataset.moreTabs).toBeUndefined();
  });
});
