import { TestAuth } from "../auth-provider";
import { choose } from "../dropdown-helpers";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadInbox } from "../../src/features/leads/leads";
import { SalesPipeline } from "../../src/features/sales/sales-pipeline";
import { CommunicationLog } from "../../src/features/common/communications";
import { NewLeadForm } from "../../src/features/leads/lead-entry";
import type { Communication } from "../../shared/communications";
import type { Lead } from "../../shared/leads";
import { currentToast, dismissToast, ToastHost } from "../../src/components/shared/toast";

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
  expect(screen.getAllByRole("img", { name: "Needs Review" })).toHaveLength(2);
  expect(screen.queryByText("Needs Review")).not.toBeInTheDocument();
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

// Sales › Pipeline lists leads; each shows its event in the Event column.
const eventOf = (id: string, name: string, status: "pending" | "preparation" | "canceled") =>
  ({ id, name, status, canceled: status === "canceled", opens: true, startsAt: "2026-12-05T17:00:00.000Z" });
const closedLead = lead({ id: "d0000000-0000-4000-8000-000000000011", name: "Ana Delgado", eventName: "Delgado 40th", status: "closed",
  event: eventOf("e0000000-0000-4000-8000-000000000011", "Delgado 40th birthday", "preparation"), proposalTotalCents: 482_500 });
const negotiating = lead({ id: "d0000000-0000-4000-8000-000000000012", name: "Park Ave Society", eventName: "Park Ave gala", status: "negotiation", event: null, proposalTotalCents: null });
const lostLead = lead({ id: "d0000000-0000-4000-8000-000000000013", name: "Harbor Lane Inn", eventName: "Harbor rehearsal", status: "lost",
  event: eventOf("e0000000-0000-4000-8000-000000000013", "Harbor Lane rehearsal dinner", "canceled") });

it("shows each lead's event with its status pill, and nothing before the lead has one", async () => {
  mockApi({
    "GET /api/leads/owners": () => Response.json([]),
    "GET /api/leads": () => Response.json([closedLead, negotiating]),
  });
  mount(<SalesPipeline />);
  const closedRow = (await screen.findByText("Delgado 40th")).closest("tr")!;
  // The event's bubble opens the event, and so does the lead's own bubble.
  expect(within(closedRow).getByRole("link", { name: "Delgado 40th birthday" })).toHaveAttribute("href", "/events/e0000000-0000-4000-8000-000000000011");
  expect(within(closedRow).getByRole("link", { name: "Ana Delgado" })).toHaveAttribute("href", "/events/e0000000-0000-4000-8000-000000000011");
  const pill = within(closedRow).getByText("Confirmed");
  expect(pill.closest(".status-pill")).toHaveClass("status-pill--preparation");
  expect(within(closedRow).getByText("$4,825.00")).toBeInTheDocument();
  const openRow = screen.getByText("Park Ave gala").closest("tr")!;
  expect(within(openRow).queryByRole("link", { name: /gala/ })).not.toBeInTheDocument();
  // A lead with no event opens its own page.
  expect(within(openRow).getByRole("link", { name: "Park Ave Society" })).toHaveAttribute("href", `/leads/${negotiating.id}`);
  expect(openRow.querySelector(".lead-event")).toBeNull();
  // The table names its columns Lead and Event.
  expect(screen.getByRole("button", { name: "Lead" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Event" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Proposal Total" })).toBeInTheDocument();
  // The pipeline opens with these columns, in this order, after the warnings one.
  expect(screen.getAllByRole("columnheader").slice(1, 9).map((header) => header.textContent?.replace(/ [↑↓]$/, "")))
    .toEqual(["Lead", "Client", "Time & Date", "Source", "Salespeople", "Proposal Total", "Status", "Event"]);
});

it.each([
  ["no leads", [], "0 leads", "0–0 of 0 items"],
  ["one lead", [negotiating], "1 lead", "1–1 of 1 item"],
  ["two leads", [closedLead, negotiating], "2 leads", "1–2 of 2 items"],
])("counts %s in words that fit the number", async (_name, leads, count, rows) => {
  mockApi({ "GET /api/leads/owners": () => Response.json([]), "GET /api/leads": () => Response.json(leads) });
  const { container } = mount(<SalesPipeline />);
  await waitFor(() => expect(container.querySelector(".result-count")).toHaveTextContent(new RegExp(`^${count}$`)));
  expect(await screen.findByText(rows)).toBeInTheDocument();
});

it("lists Lost leads only when the filter asks, with Canceled for the event they had", async () => {
  const requested: string[] = [];
  mockApi({
    "GET /api/leads/owners": () => Response.json([]),
    "GET /api/leads": (_init, url) => {
      requested.push(url?.searchParams.get("status") ?? "");
      return Response.json(url?.searchParams.get("status") === "lost" ? [lostLead] : [closedLead]);
    },
  });
  const user = userEvent.setup();
  mount(<SalesPipeline />);
  await screen.findByText("Delgado 40th");
  // Without a pick the pipeline asks for P Creation to Closed, never Lost.
  expect(requested).toEqual(["p_creation,p_sent,negotiation,closing,closed"]);
  await choose(user, screen.getByLabelText("Statuses"), "Lost");
  const lostRow = (await screen.findByText("Harbor rehearsal")).closest("tr")!;
  expect(within(lostRow).getByRole("link", { name: "Harbor Lane rehearsal dinner" })).toBeInTheDocument();
  // A Canceled event is opened by its lead too.
  expect(within(lostRow).getByRole("link", { name: "Harbor Lane Inn" })).toHaveAttribute("href", "/events/e0000000-0000-4000-8000-000000000013");
  expect(within(lostRow).getByText("Canceled").closest(".status-pill")).toHaveClass("status-pill--canceled");
});

it("picking Closing in a row makes the move, says Event created, and the row then shows the event it made", async () => {
  let moved = false;
  const pending = { ...negotiating, status: "closing" as const,
    event: eventOf("e0000000-0000-4000-8000-000000000012", "Park Ave gala", "pending") };
  const sent: unknown[] = [];
  mockApi({
    "GET /api/leads/owners": () => Response.json([]),
    "GET /api/leads": () => Response.json([moved ? pending : negotiating]),
    "GET /api/proposals": () => Response.json([]),
    "GET /api/payments": () => Response.json([]),
    [`POST /api/leads/${negotiating.id}/status`]: (init) => {
      sent.push(JSON.parse(String(init?.body)));
      moved = true;
      return Response.json({ ...pending, eventCreated: { id: pending.event.id, name: pending.event.name } });
    },
  });
  const user = userEvent.setup();
  mount(<SalesPipeline />);
  await screen.findByText("Park Ave gala");
  await choose(user, screen.getByLabelText("Status for Park Ave Society"), "Closing");
  // Closing asks for an optional payment method first.
  await user.click(await screen.findByRole("button", { name: "Confirm" }));
  const link = await screen.findByRole("link", { name: "Park Ave gala" });
  expect(link).toHaveAttribute("href", "/events/e0000000-0000-4000-8000-000000000012");
  expect(within(link.closest("tr")!).getByText("Pending").closest(".status-pill")).toHaveClass("status-pill--pending");
  // An Admin may set any status from any status, as on the lead's page.
  expect(sent).toEqual([{ status: "closing", paymentMethod: null, override: true }]);
  // The same toast as the lead page's, with Open going to the event.
  expect(currentToast()).toMatchObject({ text: "Park Ave gala", href: "/events/e0000000-0000-4000-8000-000000000012", check: true });
  dismissToast();
});

it("a salesperson overrides only on their own leads", async () => {
  const mine = lead({ id: "d0000000-0000-4000-8000-000000000021", name: "Mine Example", status: "inquiry", assignedSalespersonId: "38000000-0000-4000-8000-000000000001" });
  const theirs = lead({ id: "d0000000-0000-4000-8000-000000000022", name: "Theirs Example", status: "inquiry", assignedSalespersonId: "38000000-0000-4000-8000-000000000099" });
  const sent: Record<string, unknown> = {};
  mockApi({
    "GET /api/leads/owners": () => Response.json([]),
    "GET /api/leads": () => Response.json([mine, theirs]),
    [`POST /api/leads/${mine.id}/status`]: (init) => { sent.mine = JSON.parse(String(init?.body)); return Response.json({ ...mine, status: "pitching" }); },
    [`POST /api/leads/${theirs.id}/status`]: (init) => { sent.theirs = JSON.parse(String(init?.body)); return Response.json({ ...theirs, status: "pitching" }); },
  });
  const user = userEvent.setup();
  render(<TestAuth role="salesperson"><MemoryRouter><LeadInbox /></MemoryRouter></TestAuth>);
  await screen.findByText("Mine Example");
  await choose(user, screen.getByLabelText("Status for Mine Example"), "Pitching");
  await waitFor(() => expect(sent.mine).toEqual({ status: "pitching", override: true }));
  await choose(user, screen.getByLabelText("Status for Theirs Example"), "Pitching");
  await waitFor(() => expect(sent.theirs).toEqual({ status: "pitching" }));
});

it("moving several selected leads to Closing says how many events were made, and one alone names its event", async () => {
  const second = lead({ id: "d0000000-0000-4000-8000-000000000014", name: "Quay Street Club", eventName: "Quay supper", status: "negotiation", event: null });
  const made = (from: Lead, eventId: string) => ({ ...from, status: "closing" as const, event: eventOf(eventId, from.eventName!, "pending"),
    eventCreated: { id: eventId, name: from.eventName! } });
  const sent: unknown[] = [];
  mockApi({
    "GET /api/leads/owners": () => Response.json([]),
    "GET /api/leads": () => Response.json([negotiating, second]),
    [`POST /api/leads/${negotiating.id}/status`]: (init) => { sent.push(JSON.parse(String(init?.body))); return Response.json(made(negotiating, "e0000000-0000-4000-8000-000000000012")); },
    [`POST /api/leads/${second.id}/status`]: (init) => { sent.push(JSON.parse(String(init?.body))); return Response.json(made(second, "e0000000-0000-4000-8000-000000000014")); },
  });
  const user = userEvent.setup();
  mount(<SalesPipeline />);
  await screen.findByText("Park Ave gala");
  const select = async (name: string) => {
    await user.keyboard("{Control>}");
    await user.click(screen.getByText(name).closest("tr")!.querySelectorAll("td")[1]);
    await user.keyboard("{/Control}");
  };
  await select("Park Ave gala");
  await select("Quay supper");
  await choose(user, within(screen.getByRole("toolbar", { name: "Selected Rows" })).getByRole("combobox", { name: "Status" }), "Closing");
  // A selection's move asks nothing for Closing.
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent).toEqual([{ status: "closing", override: true }, { status: "closing", override: true }]);
  await waitFor(() => expect(currentToast()).not.toBeNull());
  mount(<ToastHost />);
  expect(await screen.findByText("2 events created")).toBeInTheDocument();
  expect(currentToast()?.href).toBeUndefined();
  dismissToast();

  // One lead alone: the event's own toast.
  sent.length = 0;
  await select("Quay supper");
  await choose(user, within(screen.getByRole("toolbar", { name: "Selected Rows" })).getByRole("combobox", { name: "Status" }), "Closing");
  await waitFor(() => expect(currentToast()).toMatchObject({ text: "Quay supper", href: "/events/e0000000-0000-4000-8000-000000000014" }));
  dismissToast();
});

describe("the Communication Log card", () => {
  const leadId = "d0000000-0000-4000-8000-000000000001";
  const taskId = "e0000000-0000-4000-8000-000000000002";
  const sam = { id: "b0000000-0000-4000-8000-000000000007", name: "Sam Rivera" };
  const logEntry = (overrides: Partial<Communication> = {}): Communication => ({
    id: "e0000000-0000-4000-8000-000000000001",
    leadId,
    clientId: null,
    eventId: null,
    kind: "call",
    occurredAt: "2030-06-13T19:30:00.000Z",
    summary: "Wants a tasting.",
    loggedById: null,
    loggedByName: "Priya",
    followUpDate: "2030-06-14",
    followUpTaskId: taskId,
    followUpOpen: true,
    followUp: { state: "due", taskId, dueAt: "2030-06-14T19:30:00.000Z", dueHasTime: true, people: [sam.name] },
    createdAt: now,
    ...overrides,
  });
  // 3:33 PM in New York on Thursday, June 13, 2030.
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-06-13T19:33:00Z") }));
  afterEach(() => vi.useRealTimers());
  const time = (part: string) => screen.getByRole("combobox", { name: `Follow-Up Time ${part}` });

  it("starts on a call with a follow-up tomorrow at the current time to the quarter hour, and logs it", async () => {
    const posts: unknown[] = [];
    const logged: Communication[] = [];
    mockApi({
      "GET /api/communications": () => Response.json(logged),
      "POST /api/communications": (init) => {
        posts.push(JSON.parse(String(init?.body)));
        logged.unshift(logEntry());
        return Response.json(logEntry(), { status: 201 });
      },
    });
    const user = userEvent.setup();
    mount(<CommunicationLog target={{ leadId }} salesperson={sam} />);
    expect(await screen.findByText("Nothing logged yet.")).toBeInTheDocument();
    expect(screen.getAllByRole("radio").map((option) => option.textContent)).toEqual(["Call", "Email", "Text", "Meeting", "Note"]);
    expect(screen.getByRole("radio", { name: "Call" })).toBeChecked();
    expect(screen.getByLabelText("Next Follow-Up")).toHaveValue("2030-06-14");
    expect([time("Hour"), time("Minute")].map((box) => (box as HTMLInputElement).value)).toEqual(["3", "30"]);
    expect(screen.getByRole("button", { name: "PM" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Sam Rivera gets a follow-up task due Fri, Jun 14, 2030 at 3:30 PM.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Log Conversation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a summary.");
    await user.click(screen.getByRole("radio", { name: "Email" }));
    await user.type(screen.getByLabelText("Summary"), "Wants a tasting.");
    // The error goes as soon as there is a summary.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // Any minute can be typed.
    await user.clear(time("Minute"));
    await user.type(time("Minute"), "40");
    expect(screen.getByText(/due Fri, Jun 14, 2030 at 3:40 PM/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Log Conversation" }));

    expect(await screen.findByText("Wants a tasting.", { selector: "li p" })).toBeInTheDocument();
    expect(posts).toEqual([{ leadId, kind: "email", summary: "Wants a tasting.", followUpDate: "2030-06-14", followUpTime: "15:40" }]);
    // The form is back at its starting values, ready for the next one.
    expect(screen.getByLabelText("Summary")).toHaveValue("");
    expect(screen.getByLabelText("Summary")).toHaveFocus();
    expect(screen.getByRole("radio", { name: "Call" })).toBeChecked();
    await waitFor(() => expect(time("Minute")).toHaveValue("30"));
  });

  it("logs with no follow-up once the date is cleared, and says so first", async () => {
    const posts: unknown[] = [];
    mockApi({
      "GET /api/communications": () => Response.json([]),
      "POST /api/communications": (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return Response.json(logEntry({ followUpDate: null, followUpTaskId: null, followUpOpen: false, followUp: null }), { status: 201 });
      },
    });
    const user = userEvent.setup();
    mount(<CommunicationLog target={{ leadId }} salesperson={null} />);
    // Nobody owns the record: the person logging gets the task.
    expect(await screen.findByText(/^You get a follow-up task due/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "No Follow-Up" }));
    expect(screen.getByText("No follow-up task will be made.")).toBeInTheDocument();
    expect(time("Hour")).toBeDisabled();
    await user.type(screen.getByLabelText("Summary"), "Left a message.");
    await user.click(screen.getByRole("button", { name: "Log Conversation" }));
    await waitFor(() => expect(posts).toEqual([{ leadId, kind: "call", summary: "Left a message.", followUpDate: null }]));
    await waitFor(() => expect(screen.getByLabelText("Next Follow-Up")).toHaveValue("2030-06-14"));
  });

  it("shows each entry's follow-up as due, overdue or done", async () => {
    const entry = (n: number, summary: string, followUp: Communication["followUp"]) =>
      logEntry({ id: `e0000000-0000-4000-8000-00000000010${n}`, summary, followUp });
    mockApi({
      "GET /api/communications": () => Response.json([
        entry(1, "Due one", { state: "due", taskId, dueAt: "2030-06-14T19:30:00.000Z", dueHasTime: true, people: [sam.name] }),
        entry(2, "Late one", { state: "due", taskId, dueAt: "2030-06-13T19:30:00.000Z", dueHasTime: true, people: [sam.name] }),
        entry(3, "Done one", { state: "done", taskId, doneAt: "2030-06-12T19:30:00.000Z", doneBy: "Priya" }),
        entry(4, "Plain one", null),
      ]),
    });
    mount(<CommunicationLog target={{ leadId }} salesperson={sam} />);
    const row = async (summary: string) => within((await screen.findByText(summary)).closest("li")!);
    const due = await row("Due one");
    expect(due.getByText("Follow-Up Due").parentElement).toHaveTextContent(/Fri, Jun 14, 2030 · 3:30 PM · Sam Rivera/);
    expect(due.queryByText("Overdue")).not.toBeInTheDocument();
    expect(due.getByRole("link", { name: "View Task" })).toHaveAttribute("href", expect.stringContaining(`/tasks/${taskId}`));
    expect((await row("Late one")).getByText("Overdue")).toBeInTheDocument();
    const done = await row("Done one");
    expect(done.getByText("Follow-Up Done").parentElement).toHaveTextContent(/Wed, Jun 12, 2030 · Priya/);
    expect(done.queryByText("Overdue")).not.toBeInTheDocument();
    expect((await row("Plain one")).queryByText(/Follow-Up/)).not.toBeInTheDocument();
  });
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
  await user.click(within(dialog).getByRole("button", { name: "Create Lead" }));
  // The message sits under Name, with the shared banner at the top.
  expect(within(dialog).getByLabelText("Name")).toHaveAccessibleDescription("Enter the lead's name.");
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("1 required field is empty.");
  expect(posts).toHaveLength(0);
  await user.type(within(dialog).getByLabelText("Name"), "Priya Shah");
  await user.type(within(dialog).getByLabelText("Phone"), "202-555-0177");
  await user.type(within(dialog).getByLabelText("Guests"), "40");
  await user.type(within(dialog).getByLabelText("Budget"), "$1,500–2k");
  await user.click(within(dialog).getByRole("button", { name: "Create Lead" }));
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
