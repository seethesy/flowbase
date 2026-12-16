import { TestAuth } from "../auth-provider";
import { choose } from "../dropdown-helpers";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { LeadInbox } from "../../src/features/leads/leads";
import { CommunicationLog } from "../../src/features/common/communications";
import { NewLeadForm } from "../../src/features/leads/lead-entry";
import type { Lead } from "../../shared/leads";

const now = "2026-10-22T09:00:00.000Z";
const lead = (overrides: Partial<Lead> = {}): Lead => ({
  id: "d0000000-0000-4000-8000-000000000001",
  receivedAt: now,
  channel: "webhook",
  source: "Bark",
  sourceLeadId: "bark-1",
  sourceLeadUrl: "",
  purchased: false,
  name: "Maya Ortiz",
  email: "maya@example.com",
  phone: "202-555-0142",
  eventDate: "2026-12-05",
  guestCount: 60,
  location: "Brooklyn, NY",
  eventType: "Wedding",
  budget: "",
  message: "",
  socialHandle: "",
  status: "p_creation",
  lostReason: "",
  firstRespondedAt: null,
  firstResponseSeconds: null,
  assignedSalespersonId: null,
  convertedClientId: null,
  convertedEventId: null,
  mergedIntoLeadId: null,
  needsReview: false,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
  ...overrides,
});
type Handler = (
  init?: RequestInit,
  url?: URL,
) => Response | Promise<Response>;
// Routes by "METHOD /path?query", or by "METHOD /path" for any query (the
// handler gets the URL).
const mockApi = (routes: Record<string, Handler>) =>
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const method = init?.method ?? "GET";
    const url = new URL(String(input), "http://localhost");
    const key = `${method} ${String(input)}`;
    const handler = routes[key] ?? routes[`${method} ${url.pathname}`];
    if (!handler) throw new Error(`Unexpected request ${key}`);
    return handler(init, url);
  });
const mount = (node: ReactNode) =>
  render(
    <TestAuth>
      <MemoryRouter>{node}</MemoryRouter>
    </TestAuth>,
  );

it("lists leads, flags the ones that need review and filters by search", async () => {
  mockApi({
    "GET /api/leads/owners": () => Response.json([]),
    "GET /api/leads": (_init, url) => {
      // The search runs on the server; stand in for it here.
      const search = (url?.searchParams.get("search") ?? "").toLowerCase();
      return Response.json(
        [
          lead({ status: "inquiry" }),
          lead({
            id: "d0000000-0000-4000-8000-000000000002",
            name: "Noah Kim",
            eventDate: null,
            needsReview: true,
            warnings: [{ kind: "needs_review", causes: ["no_date"] }],
            status: "inquiry",
          }),
          // A lead with neither a client nor a name has an empty
          // Client cell, and is flagged only for a warning it has.
          lead({
            id: "d0000000-0000-4000-8000-000000000003",
            name: "",
            needsReview: true,
            warnings: [{ kind: "needs_review", causes: ["no_contact"] }],
            status: "inquiry",
          }),
        ].filter((row) => !search || row.name.toLowerCase().includes(search)),
      );
    },
  });
  const user = userEvent.setup();
  mount(<LeadInbox />);
  expect(await screen.findByText("Noah Kim")).toBeInTheDocument();
  expect(screen.getByText("Maya Ortiz")).toBeInTheDocument();
  // A triangle and a yellow row, no badge words or "Unnamed lead".
  expect(screen.getAllByRole("img", { name: "Needs review" })).toHaveLength(2);
  expect(screen.queryByText("Needs review")).not.toBeInTheDocument();
  expect(screen.queryByText("Unnamed lead")).not.toBeInTheDocument();
  expect(screen.getByText("Noah Kim").closest("tr")).toHaveClass("lead-needs-review");
  expect(screen.getByText("Maya Ortiz").closest("tr")).not.toHaveClass("lead-needs-review");
  await user.type(
    screen.getByRole("textbox", { name: "Search leads" }),
    "noah",
  );
  await waitFor(() =>
    expect(screen.queryByText("Maya Ortiz")).not.toBeInTheDocument(),
  );
  // The filtered list reloads behind a skeleton, so wait for it.
  expect(await screen.findByText("Noah Kim")).toBeInTheDocument();
  expect(screen.queryByText("Maya Ortiz")).not.toBeInTheDocument();
});

it("asks for owner and status filters from the API", async () => {
  const requested: string[] = [];
  vi.mocked(fetch).mockImplementation(async (input) => {
    requested.push(String(input));
    return Response.json([]);
  });
  const user = userEvent.setup();
  mount(<LeadInbox />);
  await screen.findByText("0 leads");
  await choose(user, screen.getByLabelText("Owners"), "unassigned");
  await choose(user, screen.getByLabelText("Statuses"), "Pitching");
  // The inbox also loads business settings (lead sources). With no
  // status picked, Leads › Overview asks for Inquiry and Pitching, the Leads
  // heading's statuses, which the API also keeps to.
  expect(requested.filter((path) => path.startsWith("/api/leads"))).toEqual([
    "/api/leads/owners",
    "/api/leads?status=inquiry%2Cpitching&heading=leads",
    "/api/leads?status=inquiry%2Cpitching&heading=leads&assigned=unassigned",
    "/api/leads?status=pitching&heading=leads&assigned=unassigned",
  ]);
});

it("logs a conversation with a follow-up date on a lead", async () => {
  const posts: unknown[] = [];
  const entry = {
    id: "e0000000-0000-4000-8000-000000000001",
    leadId: "d0000000-0000-4000-8000-000000000001",
    clientId: null,
    eventId: null,
    kind: "call",
    occurredAt: now,
    summary: "Wants a tasting.",
    loggedById: null,
    loggedByName: "Admin",
    followUpDate: "2030-06-14",
    followUpTaskId: "e0000000-0000-4000-8000-000000000002",
    followUpOpen: true,
    createdAt: now,
  };
  let logged = false;
  mockApi({
    "GET /api/communications": () => Response.json(logged ? [entry] : []),
    "POST /api/communications": (init) => {
      posts.push(JSON.parse(String(init?.body)));
      logged = true;
      return Response.json(entry, { status: 201 });
    },
  });
  const user = userEvent.setup();
  mount(<CommunicationLog target={{ leadId: entry.leadId }} />);
  expect(await screen.findByText("Nothing logged yet.")).toBeInTheDocument();
  // The form stays folded until "Log a conversation" opens it.
  expect(screen.queryByLabelText("Summary *")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Log a conversation" }));
  await user.click(screen.getByRole("button", { name: "Log conversation" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Enter a summary.");
  await user.type(screen.getByLabelText("Summary *"), "Wants a tasting.");
  fireEvent.change(screen.getByLabelText("Next follow-up"), {
    target: { value: "2030-06-14" },
  });
  await user.click(screen.getByRole("button", { name: "Log conversation" }));
  expect(await screen.findByText("Wants a tasting.")).toBeInTheDocument();
  expect(screen.getByText(/Follow-up Jun 14, 2030/)).toBeInTheDocument();
  expect(screen.getByText(/Admin/)).toBeInTheDocument();
  // Saved, the form folds away again.
  expect(screen.queryByLabelText("Summary *")).not.toBeInTheDocument();
  expect(posts).toEqual([
    {
      leadId: entry.leadId,
      kind: "call",
      summary: "Wants a tasting.",
      followUpDate: "2030-06-14",
    },
  ]);
});

it("saves a manual lead from the quick-entry form", async () => {
  const posts: unknown[] = [];
  const created = lead({ name: "Priya Shah", source: "Phone", channel: "manual" });
  mockApi({
    "GET /api/settings": () => Response.json({}),
    "GET /api/leads/owners": () => Response.json([]),
    "POST /api/leads": (init) => {
      posts.push(JSON.parse(String(init?.body)));
      return Response.json(created, { status: 201 });
    },
  });
  const onCreated = vi.fn();
  const onClose = vi.fn();
  const user = userEvent.setup();
  mount(<NewLeadForm onClose={onClose} onCreated={onCreated} />);
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Create lead" }));
  // The message sits under Name, with the shared banner at the top.
  expect(within(dialog).getByLabelText("Name")).toHaveAccessibleDescription("Enter the lead's name.");
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("1 required field is empty.");
  expect(posts).toHaveLength(0);
  await user.type(within(dialog).getByLabelText("Name"), "Priya Shah");
  await user.type(within(dialog).getByLabelText("Phone"), "202-555-0177");
  await user.type(within(dialog).getByLabelText("Guests"), "40");
  await user.type(within(dialog).getByLabelText("Budget"), "$1,500–2k");
  await user.click(within(dialog).getByRole("button", { name: "Create lead" }));
  await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
  expect(onClose).toHaveBeenCalled();
  expect(posts).toEqual([
    expect.objectContaining({
      source: "Phone",
      name: "Priya Shah",
      phone: "202-555-0177",
      guestCount: 40,
      // The budget as typed.
      budget: "$1,500–2k",
      eventDate: null,
    }),
  ]);
});
