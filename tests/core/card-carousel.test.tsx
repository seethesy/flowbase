import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { createHashRouter, Link, Outlet, RouterProvider, useSearchParams } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { codeColumnsGrid, newRow } from "../../shared/page-grid";
import { keyHistoryEntry, useBackScroll } from "../../src/app/back-state";
import { CopyProvider } from "../../src/app/copy";
import { leaveOpenCards } from "../../src/app/live-edit/carousel/open-cards";
import { Block, PageGrid } from "../../src/app/live-edit/page-grid";
import { RecordPageLayout } from "../../src/app/live-edit/record-page";
import { NavigationTrail, TrailBackLink } from "../../src/app/navigation-trail";
import { openCardOf, useLanding } from "../../src/app/open-card";
import { queryClient } from "../../src/app/queryClient";
import { PHONE_QUERY } from "../../src/components/shared/use-phone";
import { Section } from "../../src/components/shared";
import { focusField } from "../../src/components/shared/page-edit";
import { JumpLinks, JumpTarget } from "../../src/components/shared/jump-links";
import { TestAuth } from "../auth-provider";

// A phone's card carousels in a page. How they look and move is checked in a
// real browser (tests/e2e/core/card-carousel.spec.ts).

// The screen, which a test can turn.
let phone = true;
const turned = new Set<() => void>();
function turn(to: boolean) {
  act(() => { phone = to; for (const tell of turned) tell(); });
}
let layouts: Record<string, unknown> = {};

beforeEach(() => {
  phone = true;
  layouts = {};
  // Nobody was on the page before.
  leaveOpenCards("/");
  sessionStorage.clear();
  window.history.replaceState(null, "", "#/");
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    get matches() { return media === PHONE_QUERY && phone; },
    addEventListener: (_: string, tell: () => void) => turned.add(tell),
    removeEventListener: (_: string, tell: () => void) => turned.delete(tell),
  }));
  vi.mocked(fetch).mockImplementation(async (input) => {
    const page = /^\/api\/layout\/(.+)$/.exec(String(input))?.[1];
    return page ? Response.json(layouts[page] ?? null) : String(input) === "/api/copy" ? Response.json({}) : new Response(null, { status: 404 });
  });
});

const columns = { above: ["at-a-glance"], columns: [["notes", "emails", "details"], ["proposal"]], below: ["history", "payload"], weights: [2, 1] };
// A page knows its blocks by the element, so this is no component.
const card = ([id, title]: [string, string]) => (
  <Block key={id} id={id} name={title}><Section title={title}><input aria-label={`${title} field`} data-edit-field={id} /></Section></Block>
);
const cards: [string, string][] = [["at-a-glance", "At a Glance"], ["notes", "Notes"], ["emails", "Emails"], ["details", "Details"], ["proposal", "Proposal"], ["history", "History"], ["payload", "Payload"]];
// A lead's page with these of its cards.
const Lead = ({ drawn = cards.map(([id]) => id) }: { drawn?: string[] }) => (
  <RecordPageLayout pageKey="leads.detail">
    <PageGrid pageKey="leads.detail" columns={columns}>{cards.filter(([id]) => drawn.includes(id)).map(card)}</PageGrid>
  </RecordPageLayout>
);

let router: ReturnType<typeof createHashRouter>;
async function open(page: ReactNode, address = "/lead", more: { path: string; element: ReactNode }[] = []) {
  window.history.replaceState(null, "", `#${address}`);
  keyHistoryEntry();
  router = createHashRouter([{ element: <NavigationTrail><main id="main-content"><Outlet /></main></NavigationTrail>, children: [{ path: "/lead", element: page }, ...more] }]);
  const view = render(<QueryClientProvider client={queryClient}><TestAuth role="admin"><CopyProvider canEdit={false}><RouterProvider router={router} /></CopyProvider></TestAuth></QueryClientProvider>);
  await waitFor(() => expect(document.querySelector("main")).not.toBeEmptyDOMElement());
  return view;
}
const carousels = () => screen.queryAllByRole("group", { name: /^Cards/ }).filter((each) => each.getAttribute("aria-roledescription") === "carousel");
const slides = (carousel: Element) => [...carousel.querySelectorAll<HTMLElement>("[data-carousel-card]")];
// The cards of a carousel in order, the open one in brackets.
const drawn = (carousel: Element) => slides(carousel).map((slide) => (slide.hasAttribute("data-open") ? `[${slide.dataset.carouselCard}]` : slide.dataset.carouselCard)).join(" ");
const press = (carousel: HTMLElement, name: string | RegExp) => fireEvent.click(within(carousel).getByRole("button", { name }));

describe("a record page's cards on a phone", () => {
  it("are one carousel for each column and one for the full-width cards, with At a glance and a card alone in its column plainly on the page", async () => {
    await open(<Lead />);
    expect(carousels().map(drawn)).toEqual(["[notes] emails details", "[history] payload"]);
    expect(carousels().map((each) => each.getAttribute("aria-label"))).toEqual(["Cards, Group 1 of 2", "Cards, Group 2 of 2"]);
    for (const id of ["at-a-glance", "proposal"]) expect(document.querySelector(`[data-block-id="${id}"]`)!.closest("[role='group']"), id).toBeNull();
    // In the page's reading order, each card once.
    expect([...document.querySelectorAll<HTMLElement>("[data-block-id]")].map((block) => block.dataset.blockId)).toEqual(cards.map(([id]) => id));
  });

  it("change with the buttons, going round at both ends, and one carousel leaves the others alone", async () => {
    await open(<Lead />);
    const [first, second] = carousels();
    press(first, "Previous Card");
    expect(drawn(first)).toBe("notes emails [details]");
    press(first, "Next Card");
    press(first, "Next Card");
    expect(drawn(first)).toBe("notes [emails] details");
    expect(drawn(second)).toBe("[history] payload");
    press(second, "Next Card");
    press(second, "Next Card");
    expect(drawn(second)).toBe("[history] payload");
    expect(drawn(first)).toBe("notes [emails] details");
  });

  it("change with the dots and with the arrow keys while the carousel has the focus, not while a field does", async () => {
    await open(<Lead />);
    const [first] = carousels();
    expect(within(first).getAllByRole("button", { name: /^Open Card/ }).map((dot) => [dot.getAttribute("aria-label"), dot.getAttribute("aria-current")]))
      .toEqual([["Open Card 1 of 3: Notes", "true"], ["Open Card 2 of 3: Emails", null], ["Open Card 3 of 3: Details", null]]);
    press(first, "Open Card 3 of 3: Details");
    expect(within(first).getByRole("button", { name: "Open Card 3 of 3: Details" })).toHaveAttribute("aria-current", "true");
    const strip = within(first).getByRole("group", { name: "Change Cards With the Arrow Keys" });
    fireEvent.keyDown(strip, { key: "ArrowRight" });
    expect(drawn(first)).toBe("[notes] emails details");
    fireEvent.keyDown(within(first).getByRole("button", { name: "Next Card" }), { key: "ArrowLeft" });
    expect(drawn(first)).toBe("notes emails [details]");
    fireEvent.keyDown(within(first).getByLabelText("Details field"), { key: "ArrowRight" });
    expect(drawn(first)).toBe("notes emails [details]");
  });

  it("are announced with their place and title, and the ones out of view are out of the reading and Tab order", async () => {
    await open(<Lead />);
    const [first] = carousels();
    expect(slides(first).map((slide) => [slide.getAttribute("aria-label"), slide.getAttribute("aria-hidden"), slide.hasAttribute("inert")]))
      .toEqual([["Card 1 of 3: Notes", null, false], ["Card 2 of 3: Emails", "true", true], ["Card 3 of 3: Details", "true", true]]);
    expect(within(first).getAllByRole("textbox").map((field) => field.getAttribute("aria-label"))).toEqual(["Notes field"]);
    press(first, "Next Card");
    expect(within(first).getAllByRole("textbox").map((field) => field.getAttribute("aria-label"))).toEqual(["Emails field"]);
    // Said once the card has come to rest.
    await waitFor(() => expect(within(first).getByRole("status")).toHaveTextContent("Card 2 of 3: Emails"));
  });

  it("keep what is typed in them while others are open", async () => {
    await open(<Lead />);
    const [first] = carousels();
    const field = within(first).getByLabelText("Notes field");
    fireEvent.input(field, { target: { value: "Call the venue" } });
    for (let turns = 0; turns < 3; turns++) press(first, "Next Card");
    expect(drawn(first)).toBe("[notes] emails details");
    expect(within(first).getByLabelText("Notes field")).toBe(field);
    expect(field).toHaveValue("Call the venue");
  });

  it("let go of the focus once they are out of view, so the keyboard closes; what was typed stays", async () => {
    await open(<Lead />);
    const field = screen.getByLabelText("Notes field");
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Bring ice" } });
    press(carousels()[1], "Next Card");
    expect(field, "another carousel's card changing leaves it").toHaveFocus();
    press(carousels()[0], "Next Card");
    expect(field).not.toHaveFocus();
    expect(field).toHaveValue("Bring ice");
  });

  it("stay on the open card when another one arrives, and open the next one when it goes", async () => {
    let show: (drawn: string[]) => void = () => {};
    const Live = () => {
      const [ids, setIds] = useState(["at-a-glance", "emails", "details", "proposal"]);
      show = setIds;
      return <Lead drawn={ids} />;
    };
    await open(<Live />);
    press(carousels()[0], "Next Card");
    expect(carousels().map(drawn)).toEqual(["emails [details]"]);
    act(() => show(["at-a-glance", "notes", "emails", "details", "proposal"]));
    expect(carousels().map(drawn)).toEqual(["notes emails [details]"]);
    act(() => show(["at-a-glance", "notes", "emails", "proposal"]));
    expect(carousels().map(drawn)).toEqual(["[notes] emails"]);
    // A column left with one card shows it plainly.
    act(() => show(["at-a-glance", "emails", "proposal"]));
    expect(carousels()).toEqual([]);
    expect(screen.getByLabelText("Emails field")).toBeVisible();
  });

  it("open at the first card while the page fills in, until someone touches it", async () => {
    let show: (drawn: string[]) => void = () => {};
    const Live = () => {
      const [ids, setIds] = useState(["details", "proposal"]);
      show = setIds;
      return <Lead drawn={ids} />;
    };
    await open(<Live />);
    act(() => show(["emails", "details", "proposal"]));
    expect(carousels().map(drawn)).toEqual(["[emails] details"]);
    fireEvent.pointerDown(document.body);
    act(() => show(["notes", "emails", "details", "proposal"]));
    expect(carousels().map(drawn)).toEqual(["notes [emails] details"]);
  });

  it("stay on the card a link opened, also when it was the only one yet", async () => {
    let show: (drawn: string[]) => void = () => {};
    const Live = () => {
      const [ids, setIds] = useState(["details", "proposal"]);
      show = setIds;
      return <Lead drawn={ids} />;
    };
    await open(<Live />);
    act(() => openCardOf(screen.getByLabelText("Details field")));
    act(() => show(["emails", "details", "proposal"]));
    expect(carousels().map(drawn)).toEqual(["emails [details]"]);
  });

  it("leave out what is hidden on a phone, and follow a saved arrangement's columns", async () => {
    const { grid, blocks } = codeColumnsGrid(cards.map(([id]) => ({ id, h: 5 })), { above: ["at-a-glance"], columns: [["emails", "notes"], ["proposal", "details"], ["history", "payload"]] });
    layouts["leads.detail"] = { pageKey: "leads.detail", updatedAt: "2026-11-01T12:00:00Z", updatedBy: null, layout: { version: 7, grid, blocks: blocks.map((block) => ({ ...block, ...(block.id === "payload" && { hidePhone: true }) })), tables: {}, fieldBoxes: {} } };
    await open(<Lead />);
    await waitFor(() => expect(carousels().map(drawn)).toEqual(["[emails] notes", "[proposal] details"]));
    expect(screen.getByLabelText("History field")).toBeVisible();
    expect(screen.queryByLabelText("Payload field")).toBeNull();
  });
});

describe("other pages on a phone", () => {
  const Two = ({ pageKey }: { pageKey: string }) => (
    <PageGrid pageKey={pageKey}>{cards.slice(1, 3).map(card)}</PageGrid>
  );
  it("have one carousel for all their cards, saved or not; a page of lists or fields has none", async () => {
    await open(<><Two pageKey="help.page" /><Two pageKey="clients.list" /><Two pageKey="settings.company" /></>);
    expect(carousels().map(drawn)).toEqual(["[notes] emails"]);
    expect(carousels()[0].closest("[data-page-layout]")).toHaveAttribute("data-page-layout", "help.page");
  });
  it("read a saved arrangement row by row, with a heading in its place between two carousels", async () => {
    const at = (id: string, y: number, x = 0) => ({ kind: "builtin", id, x, y, w: 1, h: 1 });
    const grid = { rows: [newRow([5000, 5000]), newRow(), newRow([5000, 5000])] };
    layouts["help.page"] = { pageKey: "help.page", updatedAt: "2026-11-01T12:00:00Z", updatedBy: null, layout: {
      version: 7, grid, tables: {}, fieldBoxes: {},
      blocks: [at("emails", 0), at("notes", 0, 1), { kind: "text", id: "heading-1", variant: "heading", text: "More", x: 0, y: 1, w: 1, h: 1 }, at("details", 2), at("history", 2, 1)],
    } };
    await open(<PageGrid pageKey="help.page">{cards.slice(1, 6).filter(([id]) => id !== "proposal").map(card)}</PageGrid>);
    const heading = await screen.findByRole("heading", { name: "More" });
    expect(carousels().map(drawn)).toEqual(["[emails] notes", "[details] history"]);
    expect(carousels()[0].compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(carousels()[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("on a wider screen there is no carousel; turning the phone waits for what is being typed", async () => {
    phone = false;
    await open(<Lead />);
    expect(carousels()).toEqual([]);
    expect(document.querySelectorAll("[data-block-id]")).toHaveLength(cards.length);
    turn(true);
    expect(carousels()).toHaveLength(2);
    const field = within(carousels()[0]).getByLabelText("Notes field");
    fireEvent.input(field, { target: { value: "Half a sent" } });
    turn(false);
    expect(field).toBeInTheDocument();
    expect(carousels()).toHaveLength(2);
    fireEvent.input(field, { target: { value: "" } });
    await waitFor(() => expect(carousels()).toEqual([]), { timeout: 3000 });
  });
});

describe("the open card", () => {
  const elsewhere = [{ path: "/other", element: <p>Elsewhere</p> }];
  it("comes back with Back and after a reload; a new visit starts at the first card", async () => {
    const view = await open(<Lead />, "/lead", elsewhere);
    press(carousels()[0], "Open Card 3 of 3: Details");
    press(carousels()[1], "Next Card");
    await act(() => router.navigate("/other"));
    expect(carousels()).toEqual([]);
    await act(() => router.navigate(-1));
    await waitFor(() => expect(carousels().map(drawn)).toEqual(["notes emails [details]", "history [payload]"]));
    view.unmount();
    router.dispose();
    const { hash } = window.location;
    const { state } = window.history;
    const again = await open(<Lead />, "/other", elsewhere);
    expect(carousels()).toEqual([]);
    again.unmount();
    router.dispose();
    // The browser gives a reloaded page its entry's state back.
    window.history.replaceState(state, "", hash);
    router = createHashRouter([{ path: "/lead", element: <Lead /> }]);
    render(<QueryClientProvider client={queryClient}><TestAuth role="admin"><CopyProvider canEdit={false}><RouterProvider router={router} /></CopyProvider></TestAuth></QueryClientProvider>);
    await waitFor(() => expect(carousels().map(drawn)).toEqual(["notes emails [details]", "history [payload]"]));
  });

  // There by a link on the page, and back by the other page's own back link.
  const Away = () => <TrailBackLink to="/other">All</TrailBackLink>;
  const thereAndBack = async () => {
    fireEvent.click(screen.getByRole("link", { name: "Elsewhere" }));
    await waitFor(() => expect(carousels()).toEqual([]));
    fireEvent.click(document.querySelector(".back-link")!);
    await waitFor(() => expect(carousels()).not.toEqual([]));
  };

  it("comes back with the page's own back link, however often, also on a page a link had opened at another card", async () => {
    const Page = () => {
      const tab = useSearchParams()[0].get("tab");
      useLanding(tab, true, () => document.querySelector(`[data-block-id="${tab}"]`));
      return <><Link to="/other">Elsewhere</Link><Lead /></>;
    };
    await open(<Page />, "/lead?tab=emails", [{ path: "/other", element: <Away /> }]);
    await waitFor(() => expect(drawn(carousels()[0])).toBe("notes [emails] details"));
    press(carousels()[0], "Next Card");
    press(carousels()[1], "Next Card");
    for (let trip = 1; trip <= 3; trip += 1) {
      await thereAndBack();
      expect(carousels().map(drawn), `trip ${trip}`).toEqual(["notes emails [details]", "history [payload]"]);
    }
  });

  it("comes back at the same place on the page, the top too", async () => {
    let at = 0;
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => at);
    vi.stubGlobal("scrollTo", (_: number, top: number) => { at = top; });
    const Page = () => { useBackScroll(); return <><Link to="/other">Elsewhere</Link><Lead /></>; };
    const Other = () => { useBackScroll(); return <Away />; };
    await open(<Page />, "/lead", [{ path: "/other", element: <Other /> }]);
    for (const place of [0, 300, 0]) {
      // The person moves the page.
      fireEvent.wheel(window);
      at = place;
      window.dispatchEvent(new Event("scroll"));
      await new Promise((done) => requestAnimationFrame(done));
      fireEvent.click(screen.getByRole("link", { name: "Elsewhere" }));
      await waitFor(() => expect(carousels()).toEqual([]));
      at = 500;
      fireEvent.click(document.querySelector(".back-link")!);
      await waitFor(() => expect(carousels()).not.toEqual([]));
      expect(at).toBe(place);
    }
  });

  it("is the one a link names, by a part's id, by the card's own or by ?tab=", async () => {
    const Page = () => {
      const tab = useSearchParams()[0].get("tab");
      useLanding(tab, true, () => document.querySelector(`[data-block-id="${tab}"]`));
      return <Lead />;
    };
    await open(<Page />, "/lead", elsewhere);
    expect(drawn(carousels()[0])).toBe("[notes] emails details");
    await act(() => router.navigate("/lead#details"));
    await waitFor(() => expect(drawn(carousels()[0])).toBe("notes emails [details]"));
    await act(() => router.navigate("/lead?tab=emails"));
    await waitFor(() => expect(drawn(carousels()[0])).toBe("notes [emails] details"));
    // Once there, a card the person opens stays open.
    press(carousels()[0], "Next Card");
    await act(() => router.navigate("/other"));
    await act(() => router.navigate(-1));
    await waitFor(() => expect(drawn(carousels()[0])).toBe("notes emails [details]"));
  });

  it("is the one a link names also when it loads after the page, before the cards around it", async () => {
    let show: (drawn: string[]) => void = () => {};
    const Page = () => {
      const [ids, setIds] = useState(["notes", "proposal"]);
      show = setIds;
      const tab = useSearchParams()[0].get("tab");
      useLanding(tab, true, () => document.querySelector(`[data-block-id="${tab}"]`));
      return <Lead drawn={ids} />;
    };
    await open(<Page />, "/lead?tab=details");
    act(() => show(["notes", "details", "proposal"]));
    await waitFor(() => expect(carousels().map(drawn)).toEqual(["notes [details]"]));
    act(() => show(["notes", "emails", "details", "proposal"]));
    expect(carousels().map(drawn)).toEqual(["notes emails [details]"]);
  });

  it("is the one with the field that takes the focus, already before it does", async () => {
    await open(<Lead />);
    const field = screen.getByLabelText("Details field");
    act(() => openCardOf(field));
    expect(field.closest("[inert]")).toBeNull();
    expect(drawn(carousels()[0])).toBe("notes emails [details]");
    act(() => screen.getByLabelText("Emails field").focus());
    expect(drawn(carousels()[0])).toBe("notes [emails] details");
  });

  it("is unfolded and opened for a field a save was refused for", async () => {
    await open(<Lead />);
    const [carousel] = carousels();
    press(carousel, "Fold Notes");
    press(carousel, "Next Card");
    const field = screen.getByLabelText("Notes field");
    expect(field).not.toBeVisible();
    act(() => focusField("notes"));
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toBeVisible();
    expect(drawn(carousel)).toBe("[notes] emails details");
  });

  it("marks its section link, and a section link opens it", async () => {
    const Sections = () => (
      <RecordPageLayout pageKey="leads.detail">
        <JumpLinks copyId="test.sections" links={[{ id: "sec-notes", label: "To Notes" }, { id: "sec-emails", label: "To Emails" }]} />
        <PageGrid pageKey="leads.detail" columns={columns}>
          <Block id="notes" name="Notes"><JumpTarget id="sec-notes"><Section title="Notes">Text</Section></JumpTarget></Block>
          <Block id="emails" name="Emails"><JumpTarget id="sec-emails"><Section title="Emails">Text</Section></JumpTarget></Block>
        </PageGrid>
      </RecordPageLayout>
    );
    Element.prototype.scrollIntoView = vi.fn();
    await open(<Sections />);
    const marked = () => screen.getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "location").map((link) => link.textContent);
    expect(marked()).toEqual(["To Notes"]);
    press(carousels()[0], "Next Card");
    expect(marked()).toEqual(["To Emails"]);
    fireEvent.click(screen.getByRole("link", { name: "To Notes" }));
    expect(drawn(carousels()[0])).toBe("[notes] emails");
    expect(document.getElementById("sec-notes")).toHaveFocus();
    expect(marked()).toEqual(["To Notes"]);
  });
});
