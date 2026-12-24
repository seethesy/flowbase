import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import type { EventDocs } from "../../shared/event-hub";
import type { EventPayments, Payment, ScheduleItem } from "../../shared/payments";
import { fallbackSettings } from "../../shared/settings";
import { queryClient } from "../../src/app/queryClient";
import { EventFinancialsCard } from "../../src/features/events/event-financials-card";
import { TestAuth } from "../auth-provider";

// The Financials card and its parts, against an API that keeps what it is sent.
const eventId = "e0000000-0000-4000-8000-000000000882";
const id = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = "2026-11-01T12:00:00.000Z";
let event: FlowEvent;
const gala: FlowEvent = {
  id: eventId,
  title: "Fall gala",
  date: "2026-11-14",
  startTime: "18:00",
  endTime: null,
  startsAt: "2026-11-14T23:00:00.000Z",
  endsAt: null,
  client: { id: "f0000000-0000-4000-8000-0000000000c1", name: "Juniper & Co." },
  pocContactId: "c0000000-0000-4000-8000-0000000000a1",
  venue: null,
  address: "100 Garden Way",
  areas: [],
  eventType: "Gala",
  serviceType: "",
  foodServiceStyle: "",
  guestCount: 120,
  servingsCount: null,
  assignedSalespersonId: null,
  productionLeadId: null,
  assistantLeadIds: [],
  dressCode: "",
  arrivalTime: null,
  eventNotes: null,
  status: "preparation",
  bookedAt: now,
  planningStaleAt: null,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
};
let payments: EventPayments;
let docs: EventDocs;
let sent: { method: string; path: string; body: unknown }[];

const scheduled = (n: number, values: Partial<ScheduleItem>): ScheduleItem =>
  ({ id: id(n), kind: "deposit", label: "", amountCents: 150_000, dueDate: "2026-10-01", paidCents: 0, remainingCents: 150_000, overdue: false, fromProposal: false, ...values });
const received = (n: number, values: Partial<Payment>): Payment =>
  ({ id: id(n), method: "check", amountCents: 150_000, receivedOn: "2026-09-28", reference: "", note: "", recordedBy: { id: id(99), name: "Example Seller" }, recordedAt: "2026-09-28T15:00:00.000Z", ...values });
const doc = (allowed: boolean, url: string | null, creatable = false) => ({ allowed, url, external: false, creatable });

beforeEach(() => {
  queryClient.clear();
  sent = [];
  event = { ...gala, status: "preparation", paymentMethod: null };
  payments = { eventId, schedule: [], payments: [], totalCents: 0, paidCents: 0, balanceCents: 0, overdueCount: 0, overdueCents: 0, today: "2026-11-05", reminderDays: 3, suggestions: [], canEdit: true };
  docs = { proposal: doc(false, null), contract: doc(false, null), payment: doc(false, null), beo: doc(false, null), invoice: doc(true, null, true) } as EventDocs;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    if (method !== "GET") sent.push({ method, path: path.replace(`/api/events/${eventId}`, ""), body });
    if (path.endsWith("/api/settings")) return Response.json(fallbackSettings);
    if (path.endsWith("/payment-method")) return Response.json((event = { ...event, paymentMethod: body!.paymentMethod as FlowEvent["paymentMethod"], updatedAt: "2026-11-05T16:00:00.000Z" }));
    if (path.endsWith("/docs/invoice/ensure")) {
      docs = { ...docs, invoice: doc(true, `/sales/invoices/${id(50)}`) } as EventDocs;
      return Response.json(docs.invoice);
    }
    if (path.endsWith("/docs")) return Response.json(docs);
    if (path.includes("/payments")) return Response.json(payments);
    if (path.endsWith("/financials")) return Response.json({ eventId, revenueCents: null, prefill: null, costs: [], costsComplete: false, canEdit: true });
    return Response.json([]);
  });
});

function Card({ sees = { profit: true, payments: true }, canEdit = true }) {
  const [shown, setShown] = useState(event);
  return <TestAuth><MemoryRouter><EventFinancialsCard event={shown} sees={sees} canEdit={canEdit} onEvent={setShown} onPaid={() => {}} /></MemoryRouter></TestAuth>;
}
const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((cell) => cell.textContent);
const later = "Revenue, cost and profit appear when the event is Finished.";

describe("the Financials card", () => {
  it("shows the payment parts, and when the rest appears, until the event is Finished", async () => {
    const { unmount } = render(<Card />);
    expect(await screen.findByText(later)).toBeInTheDocument();
    for (const name of ["Payment Method", "Payment History"]) expect(await screen.findByRole("heading", { name })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Invoice" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Revenue" })).toBeNull();
    unmount();
    event = { ...event, status: "finished" };
    render(<Card />);
    for (const name of ["Revenue", "Cost", "Profit"]) expect(await screen.findByRole("heading", { name })).toBeInTheDocument();
    expect(screen.queryByText(later)).toBeNull();
  });

  it("shows each part only to those who may see it", async () => {
    event = { ...event, status: "finished", paymentMethod: "zelle" };
    const { unmount } = render(<Card sees={{ profit: false, payments: true }} />);
    expect(await screen.findByRole("heading", { name: "Payment History" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Revenue" })).toBeNull();
    expect(screen.queryByText(later)).toBeNull();
    unmount();
    queryClient.clear();
    docs = { ...docs, invoice: doc(false, null) } as EventDocs;
    render(<Card sees={{ profit: false, payments: false }} canEdit={false} />);
    expect(await screen.findByText("Zelle")).toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path).endsWith("/docs"))).toBe(true));
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Financials", "Payment Method"]);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("saves the payment method when it is picked, and a new payment starts with it", async () => {
    const user = userEvent.setup();
    render(<Card />);
    await user.click(await screen.findByRole("combobox", { name: "Payment Method" }));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Not set", "Card (Square)", "Zelle", "ACH", "Wire", "Check", "Cash"]);
    await user.click(screen.getByRole("option", { name: "Zelle" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Payment Method" })).toBeEnabled());
    expect(sent).toEqual([{ method: "PUT", path: "/payment-method", body: { paymentMethod: "zelle" } }]);
    expect(screen.getByRole("combobox", { name: "Payment Method" })).toHaveTextContent("Zelle");
    await user.click(await screen.findByRole("button", { name: "Record Payment" }));
    expect(within(await screen.findByRole("dialog")).getByRole("combobox", { name: "Method" })).toHaveTextContent("Zelle");
  });

  it("lists payments and scheduled payments by date, the unpaid as Not Paid Yet and overdue after their date", async () => {
    payments = {
      ...payments, totalCents: 500_000, paidCents: 200_000, balanceCents: 300_000, overdueCount: 1, overdueCents: 100_000,
      schedule: [
        scheduled(1, { paidCents: 150_000, remainingCents: 0 }),
        scheduled(2, { kind: "installment", label: "Second part", dueDate: "2026-11-01", paidCents: 50_000, remainingCents: 100_000, overdue: true }),
        // Labelled with its own kind: said once.
        scheduled(3, { kind: "balance", label: "Balance", amountCents: 200_000, remainingCents: 200_000, dueDate: "2026-12-01" }),
      ],
      payments: [received(4, { method: "wire", amountCents: 200_000, reference: "WR-81" })],
    };
    render(<Card />);
    const table = await screen.findByRole("table", { name: "Payment History" });
    expect(within(table).getAllByRole("columnheader").slice(0, 5).map((head) => head.textContent)).toEqual(["Date", "For", "Method", "Amount", "Recorded By"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(cells(rows[0]).slice(1, 5)).toEqual(["Deposit, Installment — Second part", "WireWR-81", "$2,000.00", "Example Seller"]);
    expect(cells(rows[1])[0]).toMatch(/^Due /);
    expect(cells(rows[1]).slice(1, 5)).toEqual(["Installment — Second part", "Not Paid Yet Overdue", "$1,000.00of $1,500.00", "—"]);
    expect(cells(rows[2]).slice(1, 5)).toEqual(["Balance", "Not Paid Yet", "$2,000.00", "—"]);
    expect(screen.getByTestId("payments-total")).toHaveTextContent("$5,000.00");
    expect(screen.getByTestId("payments-paid")).toHaveTextContent("$2,000.00");
    expect(screen.getByTestId("payments-balance")).toHaveTextContent("$3,000.00");
    // The paid one stays within reach.
    const user = userEvent.setup();
    expect(screen.queryByRole("button", { name: "Edit Deposit" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "1 scheduled payment is paid" }));
    await user.click(screen.getByRole("button", { name: "Edit Deposit" }));
    expect(await screen.findByRole("dialog", { name: "Edit Scheduled Payment" })).toBeInTheDocument();
  });

  it("gives someone who only sees payments no button to change them", async () => {
    payments = { ...payments, canEdit: false, schedule: [scheduled(1, {})], payments: [received(2, {})] };
    render(<Card canEdit={false} />);
    const history = await screen.findByRole("table", { name: "Payment History" });
    expect(within(history).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Record Payment" })).toBeNull();
    expect(within(history).getAllByRole("columnheader")).toHaveLength(5);
  });

  it("makes the invoice on the card, then links to it", async () => {
    const invoice = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input).startsWith("/api/invoices")
      ? new Response(JSON.stringify([]), { headers: { "Content-Type": "application/json" } }) : invoice(input, init));
    const user = userEvent.setup();
    render(<Card />);
    await user.click(await screen.findByRole("button", { name: "Create Invoice" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Create Invoice" })).toBeNull());
    expect(sent.map((call) => call.method)).toEqual(["POST"]);
    expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path).startsWith("/api/invoices?eventId="))).toBe(true);
  });
});
