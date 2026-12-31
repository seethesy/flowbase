import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BeoView } from "../../shared/beo";
import type { FlowEvent } from "../../shared/core-records";
import type { StructuredBeo, StructuredBeoSave } from "../../shared/structured-beo";
import { queryClient } from "../../src/app/queryClient";
import { PHONE_QUERY } from "../../src/components/shared/use-phone";
import { EventBeoEditorPage } from "../../src/features/beo/event-beo";
import { TestAuth } from "../auth-provider";
import { olderBeo, timelineOf } from "../fixtures/beo/older-beo";
import { BEO_IDS, beoView, emptyBeoView } from "../fixtures/beo/beo-view";

// The editor on a BEO that was imported, or made from its event: everything the
// BEO holds is in it, and nothing is saved until something is changed.
const now = "2027-01-04T15:00:00.000Z";
const eventOf = (view: BeoView): FlowEvent => ({
  id: BEO_IDS.event, title: view.content.event.title, date: view.content.summary.date, startTime: view.content.summary.startTime, endTime: view.content.summary.endTime,
  startsAt: "2027-05-08T21:00:00.000Z", endsAt: null, client: { id: "c0000000-0000-4000-8000-000000000001", name: view.content.event.client }, pocContactId: null,
  venue: null, address: "12 Example Lane", areas: [], eventType: "Reunion", serviceType: "", foodServiceStyle: "",
  guestCount: view.content.summary.guestCount, servingsCount: null, assignedSalespersonId: null, productionLeadId: null, assistantLeadIds: [], dressCode: "",
  arrivalTime: null, eventNotes: null, status: "preparation", bookedAt: now, planningStaleAt: null, archivedAt: null, createdAt: now, updatedAt: now,
});

type Holder = { id: string; name: string };
let calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
const writes = () => calls.filter((call) => call.method !== "GET" && !call.path.endsWith("/edit-lock"));
beforeEach(() => { calls = []; queryClient.clear(); });

function mount(view: BeoView, { holder = null, structured = olderBeo(view), refuse }: { holder?: Holder | null; structured?: StructuredBeo; refuse?: string } = {}) {
  let heldBy = holder;
  let event = eventOf(view);
  const base = `/api/events/${BEO_IDS.event}`;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
    calls.push({ method, path, body });
    if (path === `${base}/beo/structured/edit-lock`) {
      if (body?.takeOver) heldBy = null;
      return Response.json(heldBy ? { mine: false, holder: heldBy, since: now } : { mine: true, holder: null, since: now });
    }
    if (path === `${base}/beo/structured/save`) {
      const { document } = body as unknown as StructuredBeoSave;
      return Response.json({ ...structured, revision: "second", context: { ...structured.context, document } });
    }
    if (path === `${base}/beo/structured`) return Response.json(structured);
    if (path === `${base}/beo`) return Response.json(view);
    if (path === `${base}/timeline`) return Response.json({ eventId: BEO_IDS.event, days: timelineOf(view), suggestions: [], areas: [], canEdit: true });
    if (path === base) {
      if (method !== "GET" && refuse) return Response.json({ error: { code: "INVALID_REQUEST", message: refuse, requestId: "a0000000-0000-4000-8000-00000000000d" } }, { status: 400 });
      if (method !== "GET") event = { ...event, guestCount: body!.guestCount as number };
      return Response.json(event);
    }
    return Response.json([]);
  });
  const router = createMemoryRouter([
    { path: "/events/:id/beo/:beoId/edit", element: <><Link to="/elsewhere">Elsewhere</Link><EventBeoEditorPage /></> },
    { path: "/elsewhere", element: <p>Another page</p> },
  ], { initialEntries: [`/events/${BEO_IDS.event}/beo/${BEO_IDS.beo}/edit`] });
  const { container } = render(<QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
  return { user: userEvent.setup(), container };
}
const section = (name: string) => screen.findByRole("region", { name });

it("shows the event's guest restrictions first, to read and not to change", async () => {
  mount(beoView({ content: { guestRestrictions: { allergies: ["Peanuts"], dietary: [], detail: "Synthetic: plate theirs first", noneReported: null, updatedAt: now } } }));
  const page = await section("BEO Document");
  const [card] = await within(page).findAllByRole("region", { name: "Guest Restrictions" });
  for (const text of ["Peanuts", "Synthetic: plate theirs first", "From the Event"]) expect(within(card).getByText(text)).toBeInTheDocument();
  expect(within(card).queryByRole("textbox")).toBeNull();
  expect(within(card).queryByText("Not Printing")).toBeNull();
});

it("holds every section, line and note of an older BEO, with no version, status or approval", async () => {
  mount(beoView());
  const page = await section("BEO Document");
  const holds = async (name: string, ...texts: string[]) => {
    const card = within(await within(page).findByRole("region", { name }));
    for (const text of texts) expect(card.getAllByText((_, node) => Boolean(node?.textContent?.includes(text))).length, `${name}: ${text}`).toBeGreaterThan(0);
    return card;
  };
  const summary = await holds("Event Summary", "Pat Example", "Vic Example", "Cam Example", "All black", "Sam Sample", "Truck 2", "Full service · Plated", "70");
  expect(await summary.findByLabelText("Set Up From Hour")).toHaveValue("3");
  expect(summary.getByLabelText("Breakdown to Hour")).toHaveValue("11");
  expect(summary.getByLabelText("Components")).toHaveValue("food, drinks");
  expect(summary.getByLabelText("Transportation Notes")).toHaveValue("Load Friday");
  await holds("Menu", "Sample chicken", "64", "Sauce on the side", "nut", "GF");
  await holds("Drinks", "Mock lemonade");
  await holds("Staff", "Robin Sample", "Alex Sample", "Serve dinner", "Server 1", "Jo Sample");
  expect((await holds("Setup & Decor", "Loading dock", "Ramp down")).getByLabelText("Setup Details")).toHaveValue("Linens on all tables");
  await holds("Cleanup Checklist", "Kitchen", "Wipe counters");
  const timeline = await holds("Timeline", "until 6:00 PM", "at Patio", "Bar");
  for (const value of ["Cocktail hour", "Ice first"]) expect(timeline.getByDisplayValue(value)).toBeInTheDocument();
  await holds("Run of Show", "Toast", "Host", "Mic ready");
  await holds("Layout", "Patio", "Tables in rows", "Back door", "Lot B");
  await holds("Inventory Pull Lists", "Warehouse", "Chafing dish", "4");
  expect((await holds("Additional Notes")).getByRole("textbox", { name: "Additional Notes" })).toHaveValue("Bring extra ice");
  expect(within(page).getByRole("region", { name: "Photos" })).toBeInTheDocument();
  expect(within(page).getByRole("region", { name: "Custom Sections" })).toBeInTheDocument();

  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: /version|approv|submit/i })).not.toBeInTheDocument();
  expect(screen.queryByText(/approv|awaiting|new version/i)).not.toBeInTheDocument();
});

it("saves nothing when it is opened and left without a change", async () => {
  const { user } = mount(beoView());
  await screen.findByRole("textbox", { name: "Additional Notes" });
  await user.click(screen.getByRole("link", { name: "Elsewhere" }));
  expect(await screen.findByText("Another page")).toBeInTheDocument();
  expect(writes()).toEqual([]);
});

it("saves the BEO's own text to the BEO, over the one that was opened", async () => {
  const { user } = mount(beoView());
  const notes = await screen.findByRole("textbox", { name: "Additional Notes" });
  await waitFor(() => expect(notes).toBeEnabled());
  await user.clear(notes);
  await user.type(notes, "Bring dry ice");
  await user.click(screen.getByRole("link", { name: "Elsewhere" }));
  const dialog = await screen.findByRole("dialog", { name: "Leave without saving?" });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  const [save] = writes();
  expect(save).toMatchObject({ method: "POST", path: `/api/events/${BEO_IDS.event}/beo/structured/save` });
  const { revision, document } = save.body as unknown as StructuredBeoSave;
  expect(revision).toBe("first");
  expect(document.beo?.content?.notes.additionalNotes).toBe("Bring dry ice");
  expect(await screen.findByText("No unsaved changes")).toBeInTheDocument();
});

it("changes the event's guest count from an older BEO", async () => {
  const { user } = mount(beoView());
  const guests = await screen.findByLabelText("# of Guests");
  await waitFor(() => expect(guests).toBeEnabled());
  await user.clear(guests);
  await user.type(guests, "80");
  await user.tab();
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0]).toMatchObject({ path: `/api/events/${BEO_IDS.event}`, body: { guestCount: 80 } });
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

it("says who is editing, and lets a second person take over", async () => {
  const { user } = mount(beoView(), { holder: { id: "c0000000-0000-4000-8000-0000000000b2", name: "Robin Sample" } });
  expect(await screen.findByText(/Robin Sample is editing this BEO/)).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Additional Notes" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Take Over" }));
  await user.click(within(await screen.findByRole("dialog", { name: "Take over editing?" })).getByRole("button", { name: "Take Over" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Additional Notes" })).toBeEnabled());
});

const everySection = [
  "Event Summary", "Menu", "Drinks", "Staff", "Setup & Decor", "Cleanup Checklist", "Timeline", "Run of Show", "Layout", "Inventory Pull Lists", "Photos", "Custom Sections", "Additional Notes",
];
it("shows every section of a BEO with almost nothing in it, each marked as not printing", async () => {
  mount(emptyBeoView());
  const page = await section("BEO Document");
  await within(page).findByRole("region", { name: "Event Summary" });
  for (const name of everySection) expect(within(within(page).getByRole("region", { name })).getByText("Not Printing"), name).toBeInTheDocument();
  expect(within(page).getByRole("textbox", { name: "Additional Notes" })).toHaveValue("");
  expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
});

it("takes the mark off a section as soon as it has something in it, and puts it back once it is empty again", async () => {
  const { user } = mount(emptyBeoView());
  const notes = await screen.findByRole("textbox", { name: "Additional Notes" });
  await waitFor(() => expect(notes).toBeEnabled());
  const card = within(await section("Additional Notes"));
  await user.type(notes, "TBD");
  expect(card.getByText("Not Printing")).toBeInTheDocument();
  await user.clear(notes);
  await user.type(notes, "Bring ice");
  expect(card.queryByText("Not Printing")).not.toBeInTheDocument();
  await user.clear(notes);
  expect(card.getByText("Not Printing")).toBeInTheDocument();
});

it("marks each custom section and locked text with nothing in it, and none that has something", async () => {
  const structured = olderBeo(beoView());
  const paragraph = (text: string) => ({ type: "doc" as const, content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }] });
  const { context } = structured;
  const locked = (id: string, text: string) => ({ id, kind: "locked" as const, name: id, repeat: false, content: paragraph(text) });
  const { container } = mount(beoView(), { structured: { ...structured, context: {
    ...context,
    template: { ...context.template, content: { ...context.template.content, blocks: [locked("Welcome", "House rules apply"), locked("Reach", "{Email}"), ...context.template.content.blocks] } },
    document: { ...context.document, customSections: [
      { id: "c1", title: "Parking", content: paragraph("Use the side gate"), lines: [] },
      { id: "c2", title: "Loading", content: paragraph(""), lines: [] },
    ] },
  } } });
  const custom = within(await section("Custom Sections"));
  expect(custom.getAllByText("Not Printing")).toHaveLength(1);
  expect(within(container.querySelector<HTMLElement>("#custom-c2")!).getByText("Not Printing")).toBeInTheDocument();
  expect(within(await section("Locked Text")).getAllByText("Not Printing")).toHaveLength(1);
  expect(within(await section("Menu")).queryByText("Not Printing")).not.toBeInTheDocument();
});

describe("on a phone", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: media === PHONE_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const fold = (name: string) => screen.findByRole("button", { name, expanded: false });
  const opened = () => screen.queryAllByRole("button", { expanded: true }).filter((button) => button.closest(".doc-card-head")).map((button) => button.textContent);
  const chip = async (name: string) => within(await screen.findByRole("navigation", { name: "Sections" })).getByRole("button", { name });

  it("folds every section but one to its name; another opens from its name, and is the open one next time", async () => {
    const { user } = mount(beoView());
    const page = within(await section("BEO Document"));
    for (const name of everySection) expect(page.getByRole("region", { name }), name).toBeVisible();
    expect(opened()).toHaveLength(1);
    expect(screen.queryByRole("textbox", { name: "Additional Notes" })).toBeNull();
    await user.click(await fold("Additional Notes"));
    expect(opened()).toEqual(["Additional Notes"]);
    const notes = screen.getByRole("textbox", { name: "Additional Notes" });
    await waitFor(() => expect(notes).toBeEnabled());
    // What is typed stays while its section is folded.
    await user.type(notes, "!");
    await user.click(await fold("Menu"));
    expect(opened()).toEqual(["Menu"]);
    await user.click(await fold("Additional Notes"));
    expect(screen.getByRole("textbox", { name: "Additional Notes" })).toHaveValue("Bring extra ice!");

    cleanup();
    mount(beoView());
    expect(await screen.findByRole("textbox", { name: "Additional Notes" })).toBeVisible();
    expect(opened()).toEqual(["Additional Notes"]);
  });

  it("folds the open section from its name", async () => {
    const { user } = mount(beoView());
    await user.click(await fold("Menu"));
    await user.click(screen.getByRole("button", { name: "Menu", expanded: true }));
    expect(opened()).toEqual([]);
  });

  it("opens a section from its button in the row on top, a custom section inside Custom Sections too", async () => {
    const structured = olderBeo(beoView());
    const parking = { id: "c1", title: "Parking", content: { type: "doc" as const, content: [{ type: "paragraph", content: [] }] }, lines: [] };
    const { user } = mount(beoView(), { structured: { ...structured, context: { ...structured.context, document: { ...structured.context.document, customSections: [parking] } } } });
    await user.click(await chip("Setup"));
    expect(opened()).toEqual(["Setup & Decor"]);
    expect(await chip("Setup")).toHaveAttribute("aria-current", "true");
    await user.click(await chip("Parking"));
    expect(opened()).toEqual(["Custom Sections"]);
    expect(screen.getByLabelText("Title of Custom Section 1")).toBeVisible();
    expect(await chip("Parking")).toHaveAttribute("aria-current", "true");
  });

  it("opens the folded section a save error comes from, beside the one that is open", async () => {
    const { user } = mount(beoView(), { refuse: "Synthetic: the guest count is too high." });
    await user.click(await chip("Summary"));
    const guests = await screen.findByLabelText("# of Guests");
    await waitFor(() => expect(guests).toBeEnabled());
    await user.clear(guests);
    await user.type(guests, "80");
    // Leaving the field for another section saves it, and folds its section.
    await user.click(await fold("Menu"));
    expect(await screen.findByText(/Synthetic: the guest count is too high/)).toBeVisible();
    await waitFor(() => expect(opened()).toEqual(["Event Summary", "Menu"]));
  });
});
