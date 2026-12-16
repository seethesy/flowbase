import { TestAuth } from "../auth-provider";
import { choose } from "../dropdown-helpers";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ClientForm, ClientList } from "../../src/features/sales/clients";
import { EventForm } from "../../src/features/events/event-form";
import { VenueForm } from "../../src/features/sales/venues";
import type { Client, Venue } from "../../shared/core-records";

const requestId = "81449b27-3ebd-41b3-bdad-58f725d7f319";
const now = "2026-10-22T09:00:00.000Z";
const client = (overrides: Partial<Client> = {}): Client => ({
  id: "c0000000-0000-4000-8000-000000000001",
  name: "Juniper & Co.",
  kind: "organization",
  assignedSalespersonId: null,
  notes: "",
  tags: ["corporate"],
  contacts: [
    {
      id: "c0000000-0000-4000-8000-0000000000a1",
      name: "Olivia Bennett",
      role: "primary_poc",
      email: "olivia@juniper.example",
      phone: "202-555-0101",
      notes: "",
    },
  ],
  possibleDuplicateOf: null,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});
type Handler = (
  init?: RequestInit,
  url?: URL,
) => Response | Promise<Response>;
// Routes fetch calls by "METHOD /path?query", or by "METHOD /path" for any query
// (the handler gets the URL); anything unexpected fails the test.
const mockApi = (routes: Record<string, Handler>) =>
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const method = init?.method ?? "GET";
    const url = new URL(String(input), "http://localhost");
    const handler =
      routes[`${method} ${String(input)}`] ?? routes[`${method} ${url.pathname}`];
    if (!handler) throw new Error(`Unexpected request ${method} ${String(input)}`);
    return handler(init, url);
  });
const bodyOf = (init?: RequestInit) => JSON.parse(String(init?.body));
const mount = (node: ReactNode) =>
  render(
    <TestAuth>
      <MemoryRouter>{node}</MemoryRouter>
    </TestAuth>,
  );

it("lists clients from the API and hides contact details it isn't given", async () => {
  const searches: string[] = [];
  mockApi({
    "GET /api/clients": (_init, url) => {
      // The search runs on the server; stand in for it here.
      const search = url?.searchParams.get("search") ?? "";
      searches.push(search);
      const clients = [
        client(),
        client({
          id: "c0000000-0000-4000-8000-000000000002",
          name: "The Glasshouse",
          contacts: [
            {
              id: "c0000000-0000-4000-8000-0000000000a2",
              name: "Mara",
              role: "primary_poc",
              email: null,
              phone: null,
              notes: "",
            },
          ],
        }),
      ];
      return Response.json(
        clients.filter((row) =>
          JSON.stringify(row).toLowerCase().includes(search.toLowerCase()),
        ),
      );
    },
  });
  const user = userEvent.setup();
  mount(<ClientList />);
  expect(await screen.findByText("The Glasshouse")).toBeInTheDocument();
  expect(screen.getAllByText("Hidden")).toHaveLength(2);
  await user.type(
    screen.getByRole("textbox", { name: "Search clients or contacts…" }),
    "Olivia",
  );
  await waitFor(() =>
    expect(screen.queryByText("The Glasshouse")).not.toBeInTheDocument(),
  );
  expect(screen.getByText("Juniper & Co.")).toBeInTheDocument();
  // One request for the settled search, not one per keystroke.
  expect(searches.at(-1)).toBe("Olivia");
  expect(searches.length).toBeLessThan(4);
});

it("shows the API's message and reference when the list can't load", async () => {
  mockApi({
    "GET /api/clients": () =>
      Response.json(
        {
          error: {
            code: "UNAUTHENTICATED",
            message: "Sign-in is required.",
            requestId,
          },
        },
        { status: 401 },
      ),
  });
  mount(<ClientList />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    `Sign-in is required. Reference: ${requestId}`,
  );
  expect(screen.getByRole("heading", { name: "Clients" })).toBeInTheDocument();
});

it("warns about a possible duplicate and creates the client only when confirmed", async () => {
  const posts: unknown[] = [];
  mockApi({
    // New client offers the Salespeople picker.
    "GET /api/leads/owners": () => Response.json([]),
    "POST /api/clients": (init) => {
      const body = bodyOf(init);
      posts.push(body);
      return body.allowDuplicate
        ? Response.json(client({ name: body.name }), { status: 201 })
        : Response.json(
            {
              error: {
                code: "POSSIBLE_DUPLICATE",
                message: "A client with this email or phone already exists.",
                requestId,
              },
              duplicates: [{ id: client().id, name: "Juniper & Co." }],
            },
            { status: 409 },
          );
    },
  });
  const onSaved = vi.fn();
  const user = userEvent.setup();
  mount(<ClientForm onClose={() => {}} onSaved={onSaved} />);
  const dialog = screen.getByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Create client" }));
  // The message sits under Name; only the shared banner is at the top.
  expect(within(dialog).getByLabelText("Name")).toHaveAccessibleDescription("Give the client a name.");
  expect(within(dialog).getByRole("alert")).toHaveTextContent("1 required field is empty.");
  expect(posts).toHaveLength(0);
  await user.type(within(dialog).getByLabelText("Name"), "Juniper Events");
  await user.type(
    within(dialog).getByLabelText("Contact name *"),
    "Olivia Bennett",
  );
  await user.type(
    within(dialog).getByLabelText("Email"),
    "olivia@juniper.example",
  );
  await user.click(within(dialog).getByRole("button", { name: "Create client" }));
  const warning = await within(dialog).findByRole("alert");
  expect(warning).toHaveTextContent("already exists");
  expect(
    within(warning).getByRole("link", { name: "Juniper & Co." }),
  ).toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
  await user.click(
    within(dialog).getByRole("button", { name: "Create anyway" }),
  );
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(posts).toHaveLength(2);
  expect(posts[1]).toMatchObject({
    name: "Juniper Events",
    allowDuplicate: true,
    contacts: [
      {
        name: "Olivia Bennett",
        role: "primary_poc",
        email: "olivia@juniper.example",
      },
    ],
  });
});

it("creates a client from its name alone, leaving the blank contact row out", async () => {
  const posts: Record<string, unknown>[] = [];
  mockApi({
    "GET /api/leads/owners": () => Response.json([]),
    "POST /api/clients": (init) => {
      const body = bodyOf(init);
      posts.push(body);
      return Response.json(client({ name: String(body.name), contacts: [] }), { status: 201 });
    },
  });
  const onSaved = vi.fn();
  const user = userEvent.setup();
  mount(<ClientForm onClose={() => {}} onSaved={onSaved} />);
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByLabelText("Name"), "Solo Events");
  await user.click(within(dialog).getByRole("button", { name: "Create client" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(posts).toEqual([expect.objectContaining({ name: "Solo Events", kind: "organization", contacts: [] })]);
});

it("leaves hidden contact details out of an edit so the API keeps them", async () => {
  let sent: { contacts: Record<string, unknown>[] } | undefined;
  const hiddenClient = client({
    contacts: [{ ...client().contacts[0], email: null, phone: null }],
  });
  mockApi({
    [`PUT /api/clients/${hiddenClient.id}`]: (init) => {
      sent = bodyOf(init);
      return Response.json(hiddenClient);
    },
  });
  const user = userEvent.setup();
  mount(
    <ClientForm client={hiddenClient} onClose={() => {}} onSaved={() => {}} />,
  );
  expect(
    screen.getByText("Your role can't see email and phone."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Save client" }));
  await waitFor(() => expect(sent).toBeDefined());
  expect(sent?.contacts[0]).not.toHaveProperty("email");
  expect(sent?.contacts[0]).not.toHaveProperty("phone");
});

// The New event form asks only for Title, Date and Start time; the
// rest is optional and a new event starts in Preparation.
it("creates an event in Preparation from just a title, date, time and client", async () => {
  let sent: Record<string, unknown> | undefined;
  mockApi({
    "GET /api/clients": () => Response.json([client()]),
    "GET /api/venues": () => Response.json([]),
    "POST /api/events": (init) => {
      sent = bodyOf(init);
      return new Response(null, { status: 500 });
    },
  });
  const user = userEvent.setup();
  mount(<EventForm onClose={() => {}} onSaved={() => {}} />);
  const dialog = screen.getByRole("dialog");
  // Exactly these fields, no status, point of contact or event details.
  expect(within(dialog).getByRole("textbox", { name: "Title" })).toBeInTheDocument();
  expect(within(dialog).getByLabelText("Date")).toBeInTheDocument();
  expect(within(dialog).getByRole("group", { name: "Start time" })).toBeInTheDocument();
  expect(within(dialog).getByRole("combobox", { name: "Client" })).toBeInTheDocument();
  expect(within(dialog).getByRole("group", { name: "End time" })).toBeInTheDocument();
  expect(within(dialog).getByRole("combobox", { name: "Venue" })).toBeInTheDocument();
  expect(within(dialog).getByRole("combobox", { name: "Address" })).toBeInTheDocument();
  expect(within(dialog).getByRole("combobox", { name: "Event type" })).toBeInTheDocument();
  // No Internal event switch: the Event type makes an event internal.
  expect(within(dialog).queryByRole("switch", { name: "Internal event" })).not.toBeInTheDocument();
  for (const gone of ["Status", "Point of contact", "Arrival time at venue", "Guest count", "Areas"])
    expect(within(dialog).queryByLabelText(gone)).not.toBeInTheDocument();
  // Nothing red on open; the count shows after the first Create event.
  expect(within(dialog).queryByText("Fill in 3 required fields")).not.toBeInTheDocument();

  await user.type(within(dialog).getByRole("textbox", { name: "Title" }), "Fall gala");
  await user.type(within(dialog).getByLabelText("Date"), "2026-11-14");
  await user.type(within(dialog).getByRole("combobox", { name: "Start time hour" }), "6");
  await user.type(within(dialog).getByRole("combobox", { name: "Start time minute" }), "00");
  await user.click(within(within(dialog).getByRole("group", { name: "Start time" })).getByRole("button", { name: "PM" }));
  expect(within(dialog).getByText("Required fields filled")).toBeInTheDocument();
  await choose(user, within(dialog).getByRole("combobox", { name: "Client" }), client().id);
  await user.click(within(dialog).getByRole("button", { name: "Create event" }));
  await waitFor(() => expect(sent).toBeDefined());
  expect(sent).toMatchObject({
    title: "Fall gala",
    date: "2026-11-14",
    startTime: "18:00",
    clientId: client().id,
    status: "preparation",
    guestCount: null,
  });
  expect(sent).not.toHaveProperty("areas");
});

// Choosing the Internal type makes Client read "Internal", read-only, and
// hides Create client; another type makes Client a picker again, empty.
it("creates an internal event when Internal is the event type", async () => {
  let sent: Record<string, unknown> | undefined;
  mockApi({
    "GET /api/clients": () => Response.json([client()]),
    "GET /api/venues": () => Response.json([]),
    "POST /api/events": (init) => {
      sent = bodyOf(init);
      return new Response(null, { status: 500 });
    },
  });
  const user = userEvent.setup();
  mount(<EventForm onClose={() => {}} onSaved={() => {}} />);
  const dialog = screen.getByRole("dialog");
  await choose(user, within(dialog).getByRole("combobox", { name: "Client" }), client().id);
  await choose(user, within(dialog).getByRole("combobox", { name: "Event type" }), "Internal");
  const box = within(dialog).getByRole("textbox", { name: "Client" });
  expect(box).toHaveValue("Internal");
  expect(box).toHaveAttribute("readonly");
  expect(within(dialog).getByText("Internal events have no client.")).toBeInTheDocument();
  expect(within(dialog).queryByRole("button", { name: /New client/ })).not.toBeInTheDocument();
  expect(within(dialog).getByText(/Status starts at Scheduled/)).toBeInTheDocument();

  await user.type(within(dialog).getByRole("textbox", { name: "Title" }), "Staff training");
  await user.type(within(dialog).getByLabelText("Date"), "2026-11-14");
  await user.type(within(dialog).getByRole("combobox", { name: "Start time hour" }), "9");
  await user.type(within(dialog).getByRole("combobox", { name: "Start time minute" }), "00");
  await user.click(within(within(dialog).getByRole("group", { name: "Start time" })).getByRole("button", { name: "AM" }));
  await user.click(within(dialog).getByRole("button", { name: "Create event" }));
  await waitFor(() => expect(sent).toBeDefined());
  expect(sent).toMatchObject({ eventType: "Internal", clientId: null, pocContactId: null });
  expect(sent).not.toHaveProperty("internal");

  // Another type: Client is a picker again, empty.
  await choose(user, within(dialog).getByRole("combobox", { name: "Event type" }), "Wedding");
  expect(within(dialog).getByRole("combobox", { name: "Client" })).toBeInTheDocument();
  expect(within(dialog).queryByRole("textbox", { name: "Client" })).not.toBeInTheDocument();
});

it("marks each empty required field, shows the banner, creates nothing and focuses Title", async () => {
  const create = vi.fn(() => new Response(null, { status: 500 }));
  mockApi({
    "GET /api/clients": () => Response.json([client()]),
    "GET /api/venues": () => Response.json([]),
    "GET /api/leads/owners": () => Response.json([]),
    "POST /api/events": create,
  });
  const user = userEvent.setup();
  mount(<EventForm onClose={() => {}} onSaved={() => {}} />);
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByRole("combobox", { name: "Start time hour" }), "6");
  await user.type(within(dialog).getByRole("combobox", { name: "Start time minute" }), "00");
  await user.click(within(within(dialog).getByRole("group", { name: "Start time" })).getByRole("button", { name: "PM" }));
  await user.click(within(dialog).getByRole("button", { name: "Create event" }));
  expect(within(dialog).getByText("Give the event a title.")).toBeInTheDocument();
  expect(within(dialog).getByText("Pick a date.")).toBeInTheDocument();
  expect(within(dialog).queryByText("Pick a start time.")).not.toBeInTheDocument();
  expect(within(dialog).getByRole("alert")).toHaveTextContent("2 required fields are empty. Fill in Title and Date to create the event.");
  expect(within(dialog).getByRole("textbox", { name: "Title" })).toHaveFocus();
  expect(within(dialog).getByRole("textbox", { name: "Title" })).toHaveAttribute("aria-invalid", "true");
  expect(create).not.toHaveBeenCalled();
});

// A save made from a stale copy is refused (409 STALE); the form says
// so and shows the current version, and the next save carries that version.
const later = "2026-10-22T10:30:00.000Z";
const stale = () =>
  Response.json(
    {
      error: {
        code: "STALE",
        message: "This client changed since you opened it.",
        requestId,
      },
    },
    { status: 409 },
  );

it("reports a stale client save and loads the current version", async () => {
  const current = client({
    name: "Juniper Holdings",
    updatedAt: later,
    contacts: [
      ...client().contacts,
      {
        id: "c0000000-0000-4000-8000-0000000000a3",
        name: "Maya Ortiz",
        role: "billing",
        email: "maya@juniper.example",
        phone: "",
        notes: "",
      },
    ],
  });
  const puts: Record<string, unknown>[] = [];
  const onSaved = vi.fn();
  mockApi({
    [`PUT /api/clients/${client().id}`]: (init) => {
      const body = bodyOf(init);
      puts.push(body);
      return body.updatedAt === now ? stale() : Response.json(current);
    },
    [`GET /api/clients/${client().id}`]: () => Response.json(current),
  });
  const user = userEvent.setup();
  mount(<ClientForm client={client()} onClose={() => {}} onSaved={onSaved} />);
  const dialog = screen.getByRole("dialog");
  const name = within(dialog).getByLabelText("Name");
  await user.clear(name);
  await user.type(name, "Juniper Events");
  await user.click(within(dialog).getByRole("button", { name: "Save client" }));
  // The form starts again from the current version, in a fresh drawer.
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This client changed since you opened it, so your changes weren't saved. The form now shows the current version",
  );
  const reloaded = screen.getByRole("dialog");
  expect(puts[0]).toMatchObject({ name: "Juniper Events", updatedAt: now });
  expect(onSaved).not.toHaveBeenCalled();
  // The form now holds the current version, with the contact someone else added.
  expect(within(reloaded).getByLabelText("Name")).toHaveValue("Juniper Holdings");
  expect(within(reloaded).getAllByLabelText("Contact name *")).toHaveLength(2);
  await user.click(within(reloaded).getByRole("button", { name: "Save client" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(current));
  expect(puts[1]).toMatchObject({ name: "Juniper Holdings", updatedAt: later });
  expect(puts[1].contacts).toHaveLength(2);
});

it("reports a stale venue save and loads the current version", async () => {
  const venue = (overrides: Partial<Venue> = {}): Venue => ({
    id: "d0000000-0000-4000-8000-000000000001",
    name: "The Glasshouse",
    address: "100 Garden Way",
    jurisdiction: "VA",
    loadInNotes: "",
    parkingNotes: "",
    areas: [{ id: "d0000000-0000-4000-8000-0000000000b1", name: "Inside Tent" }],
    contacts: [],
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
  const current = venue({ name: "Glasshouse Gardens", updatedAt: later });
  const sent: Record<string, unknown>[] = [];
  mockApi({
    [`PUT /api/venues/${venue().id}`]: (init) => {
      sent.push(bodyOf(init));
      return Response.json(
        { error: { code: "STALE", message: "This venue changed.", requestId } },
        { status: 409 },
      );
    },
    [`GET /api/venues/${venue().id}`]: () => Response.json(current),
  });
  const user = userEvent.setup();
  mount(<VenueForm venue={venue()} onClose={() => {}} onSaved={() => {}} />);
  const dialog = screen.getByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Save venue" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This venue changed since you opened it",
  );
  expect(sent[0]).toMatchObject({ updatedAt: now });
  expect(
    within(screen.getByRole("dialog")).getByLabelText("Name"),
  ).toHaveValue("Glasshouse Gardens");
});
