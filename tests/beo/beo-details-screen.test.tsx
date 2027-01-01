import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createHashRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { baseBeoContent } from "../../shared/document-template";
import type { RenderInput } from "../../shared/proposal-model";
import type { PullLine, PullStatus } from "../../shared/pull-list";
import { CopyProvider } from "../../src/app/copy";
import { queryClient } from "../../src/app/queryClient";
import { leaveOpenCards } from "../../src/app/live-edit/carousel/open-cards";
import { BeoDetails } from "../../src/features/beo/details/beo-details";
import { callLink, directionsLink } from "../../src/features/beo/details/phone-links";
import { PhoneViewBar, usePhoneView } from "../../src/features/beo/details/phone-view";
import { useEventChecks } from "../../src/features/beo/details/pull-checks";
import { sampleBeo } from "../../src/features/documents/render/sample-beo";
import { TestAuth } from "../auth-provider";
import { pullEventId, pullLine, pullLists, uuid } from "../fixtures/pull-list-server";

// The BEO on a phone in Details. How it looks is checked in a real browser
// (tests/e2e/beo/beo-page.spec.ts).

const ID = "00000000-0000-4000-8000-0000000000be";
// A BEO whose rentals are on the event's pull list.
function input(): RenderInput {
  const beo = sampleBeo({ id: ID, templateId: ID, number: 1, content: baseBeoContent() });
  const line = (n: number, name: string) => ({ id: uuid(n), name, quantity: 40, tbd: false, unload: "Tent", pulled: false, loaded: false });
  beo.document.beo!.content!.pullTables = [
    { list: "rental", sections: [{ id: null, name: null, lines: [line(1, "Sample Chairs"), line(2, "Sample Linens")] }] },
    { list: "bar", sections: [{ id: null, name: null, lines: [line(3, "Sample Coupes")] }] },
  ];
  return beo;
}

let lines: PullLine[];
let mayCheck: boolean;
let refusal: string | null;
let saved: { line: string; status: PullStatus }[];
beforeEach(() => {
  lines = [pullLine(1, { name: "Sample Chairs" }), pullLine(2, { name: "Sample Linens", status: "loaded" }), pullLine(3, { name: "Sample Coupes", list: "bar" })];
  [mayCheck, refusal, saved] = [true, null, []];
  queryClient.clear();
  // Nobody was on the page before.
  leaveOpenCards("/before");
  window.localStorage.clear();
  Element.prototype.scrollIntoView = () => undefined;
  vi.mocked(fetch).mockImplementation(async (address, init) => {
    const url = String(address);
    const id = /\/pull-list\/lines\/([^/]+)\/status$/.exec(url)?.[1];
    if (id) {
      if (refusal) return Response.json({ error: { code: "ALREADY_EXISTS", message: refusal, requestId: uuid(999) } }, { status: 409 });
      const { status } = JSON.parse(String(init!.body)) as { status: PullStatus };
      saved.push({ line: id, status });
      lines = lines.map((line) => (line.id === id ? { ...line, status } : line));
      return Response.json(lines.find((line) => line.id === id));
    }
    if (url.endsWith("/pull-list")) {
      const lists = pullLists(lines);
      return Response.json({ ...lists, can: { ...lists.can, check: mayCheck } });
    }
    return url === "/api/copy" ? Response.json({}) : new Response(null, { status: 404 });
  });
});

const Details = ({ beo }: { beo: RenderInput }) => <BeoDetails input={beo} checks={useEventChecks(pullEventId)} />;
function Switch() {
  const [view, setView] = usePhoneView();
  return <PhoneViewBar view={view} onChange={setView} />;
}
async function open(page: React.ReactNode) {
  const router = createHashRouter([{ path: "/", element: page }]);
  const view = render(<QueryClientProvider client={queryClient}><TestAuth role="admin"><CopyProvider canEdit={false}><RouterProvider router={router} /></CopyProvider></TestAuth></QueryClientProvider>);
  await waitFor(() => expect(view.container).not.toBeEmptyDOMElement());
  return view;
}
const goTo = (name: string) => fireEvent.click(within(screen.getByRole("navigation")).getByRole("link", { name }));
const list = (name: string) => screen.getByRole("region", { name });

describe("a BEO's Details", () => {
  it("open on the Summary, with a link to each section", async () => {
    await open(<Details beo={input()} />);
    expect(within(screen.getByRole("navigation")).getAllByRole("link").map((link) => link.textContent))
      .toEqual(["Summary", "Schedule", "Food", "Drinks", "Staff", "Pull List", "Setup", "Photos", expect.any(String)]);
    expect(screen.getByRole("heading", { level: 2, name: "Event Summary" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: "Food" })).toBeNull();
    goTo("Food");
    expect(await screen.findByRole("heading", { level: 2, name: "Food" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: "Event Summary" })).toBeNull();
  });

  it("mark the link of the open card, whether a link or the next card's arrow opened it", async () => {
    await open(<Details beo={input()} />);
    const marked = () => within(screen.getByRole("navigation")).getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "location").map((link) => link.textContent);
    expect(marked()).toEqual(["Summary"]);
    goTo("Food");
    expect(marked()).toEqual(["Food"]);
    fireEvent.click(screen.getByRole("button", { name: "Next Card" }));
    expect(marked()).toEqual(["Drinks"]);
    goTo("Summary");
    expect(marked()).toEqual(["Summary"]);
  });

  it("call the client and open the way to the venue", async () => {
    await open(<Details beo={input()} />);
    expect(screen.getByRole("link", { name: "Call Olivia Sample" })).toHaveAttribute("href", "tel:2025550145");
    expect(screen.getByRole("link", { name: "Directions to The Sample Glasshouse" })).toHaveAttribute("href", expect.stringContaining("destination=100%20Example%20Way%2C%20Washington%2C%20DC"));
    // The captain has no phone on file.
    expect(within(list("Event Summary")).getByText("Jordan Sample")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Call Jordan Sample" })).toBeNull();
  });

  it("check a line off on the event's own pull list, and show how it stands there", async () => {
    await open(<Details beo={input()} />);
    goTo("Pull List");
    const chairs = await screen.findByRole("checkbox", { name: "Pulled: Sample Chairs" });
    expect(chairs).not.toBeChecked();
    // Loaded on the event since the BEO was read.
    expect(within(list("Rentals")).getByRole("checkbox", { name: "Pulled: Sample Linens" })).toBeChecked();
    expect(list("Rentals")).toHaveTextContent("1 of 2");
    expect(list("Bar")).toHaveTextContent("0 of 1");
    fireEvent.click(chairs);
    await waitFor(() => expect(saved).toEqual([{ line: uuid(1), status: "pulled" }]));
    expect(chairs).toBeChecked();
    expect(list("Rentals")).toHaveTextContent("2 of 2");
    fireEvent.click(chairs);
    await waitFor(() => expect(saved.at(-1)).toEqual({ line: uuid(1), status: "to_pull" }));
    expect(chairs).not.toBeChecked();
  });

  it("put a line back and say why when it can't be saved", async () => {
    refusal = "The event is finished.";
    await open(<Details beo={input()} />);
    goTo("Pull List");
    const chairs = await screen.findByRole("checkbox", { name: "Pulled: Sample Chairs" });
    fireEvent.click(chairs);
    expect(await screen.findByRole("alert")).toHaveTextContent("The event is finished.");
    expect(chairs).not.toBeChecked();
  });

  it("only show the pull list to someone who may not check it", async () => {
    mayCheck = false;
    await open(<Details beo={input()} />);
    goTo("Pull List");
    await act(async () => { await queryClient.refetchQueries(); });
    expect(within(list("Rentals")).getByText("Sample Chairs")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("the switch between Details and Document", () => {
  it("starts on Details and keeps the person's choice on the phone", async () => {
    const first = await open(<Switch />);
    expect(screen.getByRole("radio", { name: "Details" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Document" }));
    first.unmount();
    await open(<Switch />);
    expect(screen.getByRole("radio", { name: "Document" })).toBeChecked();
  });
});

describe("links to the phone's own apps", () => {
  it("open Maps on Apple's devices and Google Maps on the others", () => {
    expect(directionsLink("1 Sample Way", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)")).toBe("https://maps.apple.com/directions?destination=1%20Sample%20Way");
    expect(directionsLink("1 Sample Way", "Mozilla/5.0 (Linux; Android 15)")).toBe("https://www.google.com/maps/dir/?api=1&destination=1%20Sample%20Way");
  });
  it("dial a number as it is typed, with its extension", () => {
    expect(callLink("+1 (202) 555-0145,12")).toBe("tel:+12025550145,12");
  });
});
