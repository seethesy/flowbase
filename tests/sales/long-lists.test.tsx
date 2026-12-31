import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLiveUpdates, type ChangeTransport } from "../../src/app/liveUpdates";
import { queryClient } from "../../src/app/queryClient";
import { BACKGROUND_FLOOR_MS, resetRefetchCauses } from "../../src/app/refetch-causes";
import { ContractsPage, PaymentPage } from "../../src/features/leads/financial-lists";
import { InvoicesPage } from "../../src/features/sales/invoices/invoices";
import { ProposalLibrary } from "../../src/features/sales/proposal-library";
import type { ContractListRow } from "../../shared/contracts";
import type { FlowEvent } from "../../shared/core-records";
import { baseInvoiceContent } from "../../shared/document-template";
import type { Document } from "../../shared/documents";
import type { InvoiceSendPreview } from "../../shared/invoice-email";
import type { Invoice, InvoiceListRow } from "../../shared/invoices";
import { LIST_PAGE } from "../../shared/list-pages";
import type { EventPayments, PaymentListRow } from "../../shared/payments";
import type { CreatedProposal, ProposalLibraryFile } from "../../shared/proposals";
import type { ChangeArea } from "../../shared/realtime";
import { TestAuth } from "../auth-provider";
import { choose } from "../dropdown-helpers";
import { failure, portionsOf, serve } from "../portions";

// Sales › Payment, Contracts, Invoices and Proposals while their rows arrive in
// portions: the first shows at once, the rest by themselves. Made-up answers.
const PORTION = 60;
const at = "2026-11-02T15:00:00.000Z";
const uuid = (kind: number, index: number) => `f115${kind}000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const name = (index: number) => `Booking ${String(index).padStart(3, "0")}`;
const payment = (index: number): PaymentListRow => ({
  id: uuid(1, index), eventId: uuid(2, index), eventTitle: name(index), clientName: "Example Client", type: "scheduled", kind: "deposit",
  dueDate: "2026-11-01", amountCents: 50_000, paidCents: 0, balanceCents: 50_000,
});
const contract = (index: number): ContractListRow => ({
  id: uuid(1, index), eventId: uuid(2, index), proposalId: uuid(4, index), versionId: uuid(5, index), signedAt: at, clientSigner: "Client", salespersonSigner: "Sam",
  cardOnFile: false, cardLast4: null, attachmentId: uuid(6, index), documentId: uuid(7, index), proposalTitle: "Signed proposal", eventTitle: name(index), clientName: "Example Client", openAddendums: 0,
});
const invoice = (index: number, over: Partial<InvoiceListRow> = {}): InvoiceListRow => ({
  id: uuid(1, index), eventId: uuid(2, index), number: `INV-${index}`, status: "pending", eventTitle: "Gala", eventDate: "2026-11-14", clientName: name(index), recipient: "client@example.com",
  amountTotal: 100_000, balanceDue: 100_000, paidToDate: 0, method: "check", sentAt: null, paidAt: null, createdAt: at, updatedAt: at, needsLines: false, documentId: uuid(7, index), ...over,
});
const proposal = (index: number, over: Partial<ProposalLibraryFile> = {}): ProposalLibraryFile => ({
  proposalId: uuid(1, index), title: name(index), lead: { id: uuid(3, index), name: "Gala", status: "pitching" }, event: { id: uuid(2, index), name: "Gala" }, versionId: uuid(5, index), versionNumber: 1,
  uploadedAt: at, createdAt: at, docx: { fileName: `file-${index}.docx` }, pdf: null, final: false, unfinished: false, active: true, canDelete: true, mayGenerateBeo: false, ...over,
});
const many = <Row,>(count: number, make: (index: number) => Row) => Array.from({ length: count }, (_, index) => make(index + 1));

type Which = "Payment" | "Contracts" | "Invoices" | "Proposals";
const pages: Record<Which, { page: ReactNode; route: string; largest: number; row: (index: number) => unknown }> = {
  Payment: { page: <PaymentPage />, route: "GET /api/events/payments/all", largest: LIST_PAGE.payments, row: payment },
  Contracts: { page: <ContractsPage />, route: "GET /api/proposals/contracts/all", largest: LIST_PAGE.contracts, row: contract },
  Invoices: { page: <InvoicesPage />, route: "GET /api/invoices", largest: LIST_PAGE.invoices, row: (index) => invoice(index) },
  Proposals: { page: <ProposalLibrary />, route: "GET /api/proposals/files", largest: LIST_PAGE.proposals, row: (index) => proposal(index) },
};
// Opens a page whose list has these rows. `routes` answers its other requests and
// can be added to later; `limits` holds each length of portion the page asked for.
function start<Row>(which: Which, rows: Row[], size = PORTION) {
  const list = portionsOf(rows, size);
  const limits = new Set<string | null>();
  const routes: Parameters<typeof serve>[0] = {
    [pages[which].route]: (url) => { limits.add(url.searchParams.get("limit")); return list.answer(url); },
  };
  serve(routes);
  const open = () => render(<TestAuth><QueryClientProvider client={queryClient}><MemoryRouter>{pages[which].page}</MemoryRouter></QueryClientProvider></TestAuth>);
  return { list, limits, routes, open };
}
const startWith = (which: Which, count: number) => start(which, many(count, pages[which].row));

const pager = () => document.querySelector(".pagination")?.textContent ?? "";
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const search = (placeholder: string, value: string) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
const press = (button: string, inside: Pick<typeof screen, "getByRole"> = screen) => fireEvent.click(inside.getByRole("button", { name: button }));
const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const more = () => screen.queryByRole("button", { name: /Loading…|Load More/ });

let stopLive = () => {};
// Another person's change arriving through live updates.
function liveUpdates() {
  let ping: Parameters<ChangeTransport>[0]["onPing"] = () => {};
  stopLive = startLiveUpdates(({ onPing, onConnected }) => { ping = onPing; onConnected(true); return () => {}; });
  return (...areas: ChangeArea[]) => act(() => ping(areas));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
  resetRefetchCauses();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  stopLive();
  stopLive = () => {};
  vi.useRealTimers();
});

describe.each(["Payment", "Contracts", "Proposals"] as const)("%s", (which) => {
  it("shows the first rows while the next are on their way, with Loading… under them, then every row", async () => {
    const { list, open } = startWith(which, 130);
    const release = list.hold(2);
    open();
    expect(await screen.findByText(name(1))).toBeInTheDocument();
    expect(screen.getByText(name(PORTION))).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Loading…" })).toBeDisabled();
    expect(screen.queryByText(name(PORTION + 1))).toBeNull();

    await release();
    expect(await screen.findByText(name(130))).toBeInTheDocument();
    expect(screen.getAllByText(/^Booking \d+$/)).toHaveLength(130);
    expect(more()).toBeNull();
    expect(list.asked).toEqual([1, 2, 3]);
  });
});

describe.each(["Payment", "Contracts", "Invoices", "Proposals"] as const)("%s", (which) => {
  // Only the invoices have a pager, with 25 rows a page.
  const counts = (all: string) => (which === "Invoices" ? `1–25 of ${all} invoices` : "");
  it("keeps its rows when a later portion fails, says why, and asks again only for Load More", async () => {
    const { list, limits, open } = startWith(which, 130);
    list.answers.set(2, async () => failure(500, "The server is busy."));
    open();
    expect(await screen.findByText(/The server is busy\./)).toBeInTheDocument();
    await wait(60_000);
    expect(list.asked).toEqual([1, 2]);
    expect(screen.getByText(name(1))).toBeInTheDocument();
    expect(pager()).toContain(counts("60+"));

    list.answers.delete(2);
    press("Load More");
    await waitFor(() => expect(list.asked).toEqual([1, 2, 2, 3]));
    await waitFor(() => expect(more()).toBeNull());
    expect(pager()).toContain(counts("130"));
    expect(screen.getAllByText(/^Booking \d+$/)).toHaveLength(which === "Invoices" ? 25 : 130);
    expect(screen.queryByText(/The server is busy\./)).toBeNull();
    // Each portion is as long as the list's largest.
    expect([...limits]).toEqual([String(pages[which].largest)]);
  });

  it("clears its rows when a later portion is refused", async () => {
    const { list, open } = startWith(which, 130);
    const release = list.hold(2, () => failure(403, "You no longer have access."));
    open();
    expect(await screen.findByText(name(1))).toBeInTheDocument();
    await release();
    expect(await screen.findByText(/You no longer have access\./)).toBeInTheDocument();
    expect(screen.queryByText(name(1))).toBeNull();
    // Nothing says that there are none.
    expect(screen.queryByText(/No proposals|No invoices|Signed proposals appear here/)).toBeNull();
    await wait(60_000);
    expect(list.asked).toEqual([1, 2]);
  });
});

it("fetches Payment's portions again for a payment on an event's page, and for nothing in the inventory", async () => {
  const changed = liveUpdates();
  const { list, open } = startWith("Payment", 130);
  open();
  expect(await screen.findByText(name(130))).toBeInTheDocument();
  await wait(BACKGROUND_FLOOR_MS + 1_000);
  changed("inventory", "vendors");
  await wait(BACKGROUND_FLOOR_MS + 1_000);
  expect(list.asked).toEqual([1, 2, 3]);
  list.rows = [...list.rows.slice(0, 129), { ...payment(130), paidCents: 12_300 }];
  changed("events", "tasks", "inventory", "production");
  await wait(1_000);
  expect(await screen.findByText("$123.00")).toBeInTheDocument();
  expect(list.asked).toEqual([1, 2, 3, 1, 2, 3]);
});

describe("Invoices", () => {
  const box = "Search client or number";
  const firstRow = () => screen.getAllByRole("row")[1];

  it("counts, searches, filters and sorts every invoice once the last is in", async () => {
    const rows = many(619, (index) => invoice(index, index % 40 === 0 ? { status: "paid", balanceDue: 0, paidToDate: 100_000 } : {}));
    const { list, open } = start("Invoices", [...rows, invoice(620, { clientName: "Aardvark Example" })], 500);
    const release = list.hold(2);
    open();
    expect(await screen.findByText(name(1))).toBeInTheDocument();
    await waitFor(() => expect(list.asked).toEqual([1, 2]));
    expect(pager()).toContain("1–25 of 500+ invoices");
    // Not found yet isn't not found.
    search(box, "aardvark");
    expect(screen.queryByText(name(1))).toBeNull();
    expect(screen.queryByText(/No invoices/)).toBeNull();

    await release();
    expect(await screen.findByText("Aardvark Example")).toBeInTheDocument();
    expect(pager()).toContain("1–1 of 1 ");
    search(box, "no such client");
    expect(await screen.findByText("No invoices match these filters.")).toBeInTheDocument();
    search(box, "");
    expect(pager()).toContain("1–25 of 620 invoices");
    press("Client");
    expect(firstRow()).toHaveTextContent("Aardvark Example");

    await choose(user(), screen.getByRole("combobox", { name: "Status" }), "Paid");
    await waitFor(() => expect(pager()).toContain("1–15 of 15 "));
    const shown = screen.getAllByRole("row").slice(1);
    expect(shown).toHaveLength(15);
    for (const row of shown) expect(within(row).getByText("Paid")).toBeInTheDocument();
    expect(list.asked).toEqual([1, 2]);
  });

  const opened = async () => {
    const page = start("Invoices", many(130, (index) => invoice(index)));
    page.open();
    await screen.findByText(name(1));
    await waitFor(() => expect(pager()).toContain("of 130 invoices"));
    return page;
  };
  // The save changes the first invoice, and the list's first portion is slow.
  const saves = async ({ list }: Awaited<ReturnType<typeof opened>>, over: Partial<InvoiceListRow>, save: () => void) => {
    const release = list.hold(1);
    list.rows = list.rows.map((row, index) => (index ? row : { ...row, ...over }));
    save();
    await waitFor(() => expect(list.asked).toEqual([1, 2, 3, 1]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(firstRow()).toHaveTextContent(name(1));
    await release();
    await waitFor(() => expect(list.asked).toEqual([1, 2, 3, 1, 2, 3]));
    await waitFor(() => expect(pager()).toContain("1–25 of 130 invoices"));
  };

  it("shows an invoice marked paid, and every row again", async () => {
    const page = await opened();
    const [{ eventId }] = page.list.rows;
    page.routes[`POST /api/events/${eventId}/payments`] = () => Response.json({
      eventId, schedule: [], payments: [], totalCents: 0, paidCents: 100_000, balanceCents: 0, overdueCount: 0, overdueCents: 0, today: "2026-11-02", reminderDays: 3, suggestions: [], canEdit: true,
    } satisfies EventPayments, { status: 201 });
    press("Mark Paid", within(firstRow()));
    await saves(page, { status: "paid", balanceDue: 0, paidToDate: 100_000, paidAt: at }, () => press("Record Payment"));
    expect(within(firstRow()).getByText("Paid")).toBeInTheDocument();
    expect(within(firstRow()).queryByRole("button", { name: "Mark Paid" })).toBeNull();
  });

  it("shows an invoice that was sent, and every row again", async () => {
    const page = await opened();
    const [{ id }] = page.list.rows;
    page.routes[`GET /api/invoices/${id}/send`] = () => Response.json({
      delivery: "email", refusal: null, to: "client@example.com", cc: [], subject: "Invoice", body: "Attached.", amountCents: 100_000, dueOn: null, updatedAt: at,
    } satisfies InvoiceSendPreview);
    page.routes[`POST /api/invoices/${id}/send`] = () => Response.json({
      ...page.list.rows[0], content: { lines: [], adjustments: [], paymentText: "" }, template: baseInvoiceContent(), company: { name: "Example Catering", address: "", logo: null },
    } satisfies Invoice);
    press("Send", within(firstRow()));
    const dialog = within(await screen.findByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("button", { name: "Send" })).toBeEnabled());
    await saves(page, { status: "sent", sentAt: at }, () => press("Send", dialog));
    expect(within(firstRow()).getByText("Sent")).toBeInTheDocument();
    expect(within(firstRow()).getByRole("button", { name: "Resend" })).toBeInTheDocument();
  });
});

describe("Proposals", () => {
  const box = "Search proposals";

  it.each(["List", "Grid"])("finds the oldest proposal by its file's name once it is in, as a %s", async (view) => {
    const { list, open } = start("Proposals", [...many(99, (index) => proposal(index)), proposal(100, { docx: { fileName: "harvest-supper.docx" } })]);
    const release = list.hold(2);
    open();
    expect(await screen.findByText(name(1))).toBeInTheDocument();
    fireEvent.click(screen.getByText(view));
    search(box, "harvest-supper");
    expect(screen.queryByText(name(1))).toBeNull();
    expect(screen.queryByText("No proposals")).toBeNull();
    expect(screen.getByRole("button", { name: "Loading…" })).toBeInTheDocument();

    await release();
    expect(await screen.findByText(name(100))).toBeInTheDocument();
    expect(screen.getByRole(view === "List" ? "table" : "list", { name: "Proposal Files" })).toBeInTheDocument();
    expect(screen.getAllByText(/^Booking \d+$/)).toHaveLength(1);
    search(box, "no such file");
    expect(await screen.findByText("No proposals")).toBeInTheDocument();
  });

  it("filters by lead status beyond the first portion", async () => {
    const { list, open } = start("Proposals", [...many(99, (index) => proposal(index)), proposal(100, { lead: { id: uuid(3, 100), name: "Gala", status: "closed" } })]);
    open();
    expect(await screen.findByText(name(100))).toBeInTheDocument();
    await choose(user(), screen.getByRole("combobox", { name: "Lead Status" }), "closed");
    await waitFor(() => expect(screen.queryByText(name(1))).toBeNull());
    expect(screen.getByText(name(100))).toBeInTheDocument();
    expect(list.asked).toEqual([1, 2]);
  });

  const made = (row: ProposalLibraryFile): CreatedProposal => ({
    id: row.proposalId, leadId: row.lead.id, eventId: row.event!.id, clientId: null, title: row.title, assignedSalesperson: null, leadStatus: "pitching", currentVersion: null, totalCents: null, unfinished: false,
    canDelete: true, active: true, createdAt: at, updatedAt: at, versions: [], history: [], sentAt: null, sentMethod: null, changeLog: [], urlsExpireAt: null, pricing: null, currentGenerated: false, signatures: [], signing: null, retired: [],
  });
  const gala: FlowEvent = {
    id: uuid(2, 999), title: "Spring gala", date: "2027-04-10", startTime: "18:00", endTime: null, startsAt: "2027-04-10T22:00:00.000Z", endsAt: null, client: null, pocContactId: null, venue: null, address: "", areas: [],
    eventType: "", serviceType: "", foodServiceStyle: "", guestCount: null, servingsCount: null, assignedSalespersonId: null, productionLeadId: null, assistantLeadIds: [], dressCode: "", arrivalTime: null,
    status: "preparation", bookedAt: null, planningStaleAt: null, archivedAt: null, createdAt: at, updatedAt: at,
  };
  const rowOf = (title: string) => screen.getByRole("row", { name: `Open ${title}` });
  // What a person does, the rows the server then has, and what the page shows of it.
  const changes: { what: string; next: (rows: ProposalLibraryFile[]) => ProposalLibraryFile[]; save: (routes: Parameters<typeof serve>[0]) => Promise<void>; shows: () => void }[] = [
    {
      what: "a new proposal",
      next: (rows) => [proposal(999, { title: gala.title, versionId: null, versionNumber: null, uploadedAt: null, docx: null }), ...rows],
      save: async (routes) => {
        routes["GET /api/events"] = () => Response.json([gala], { headers: { "X-Has-More": "false" } });
        routes["POST /api/proposals"] = () => Response.json(made(proposal(999, { title: gala.title })), { status: 201 });
        press("New Proposal");
        const dialog = within(await screen.findByRole("dialog"));
        await choose(user(), dialog.getByRole("combobox", { name: "Event" }), gala.id);
        await waitFor(() => expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue(gala.title));
        press("Create Proposal", dialog);
      },
      shows: () => expect(rowOf(gala.title)).toBeInTheDocument(),
    },
    {
      what: "Make Active",
      next: ([first, second, ...rest]) => [{ ...first, active: false }, { ...second, active: true }, ...rest],
      save: async (routes) => {
        routes[`POST /api/proposals/${uuid(1, 2)}/activate`] = () => Response.json(made(proposal(2)));
        press(`Make ${name(2)} the Active Proposal`);
      },
      shows: () => {
        expect(within(rowOf(name(2))).getByText("Active")).toBeInTheDocument();
        expect(within(rowOf(name(1))).queryByText("Active")).toBeNull();
      },
    },
    {
      // Someone else made it meanwhile: the page stays, and the button goes.
      what: "Generate BEO",
      next: ([first, ...rest]) => [{ ...first, mayGenerateBeo: false }, ...rest],
      save: async (routes) => {
        routes[`POST /api/proposals/${uuid(1, 1)}/beo`] = () => Response.json({ error: { code: "BEO_EXISTS", message: "This event already has a BEO.", requestId: uuid(9, 1) } }, { status: 409 });
        press("Generate BEO", within(rowOf(name(1))));
      },
      shows: () => expect(screen.queryByRole("button", { name: "Generate BEO" })).toBeNull(),
    },
    {
      what: "Delete",
      next: (rows) => rows.filter((row) => row.title !== name(3)),
      save: async (routes) => {
        routes[`DELETE /api/proposals/${uuid(1, 3)}`] = () => Response.json({ id: uuid(1, 3), deleted: true });
        press(`Delete ${name(3)}`);
        press("Delete Proposal", within(await screen.findByRole("dialog")));
      },
      shows: () => expect(screen.queryByText(name(3))).toBeNull(),
    },
  ];
  it.each(changes)("shows $what with the rows on screen meanwhile, and every row again", async ({ next, save, shows }) => {
    const { list, routes, open } = start("Proposals", [proposal(1, { mayGenerateBeo: true }), proposal(2, { active: false }), ...many(130, (index) => proposal(index)).slice(2)]);
    open();
    expect(await screen.findByText(name(130))).toBeInTheDocument();
    list.rows = next(list.rows);
    const release = list.hold(1);
    await save(routes);
    await waitFor(() => expect(list.asked.length).toBeGreaterThan(3));
    expect(screen.getByText(name(1))).toBeInTheDocument();
    expect(screen.getByText(name(130))).toBeInTheDocument();
    await release();
    await waitFor(() => { shows(); expect(screen.getAllByText(/^(Booking \d+|Spring gala)$/)).toHaveLength(list.rows.length); });
    expect(screen.getByText(name(130))).toBeInTheDocument();
    await waitFor(() => expect(more()).toBeNull());
  });
});

describe("Open File on Contracts", () => {
  const first = contract(1);
  const version = (number: number, id: string): Document["versions"][number] => ({
    id, number, fileName: "contract.pdf", size: 500, contentType: "application/pdf", createdAt: at, uploadedBy: null, uploaderName: null, url: `https://files.example.test/version-${number}`, downloadUrl: "https://files.example.test/download",
  });
  const file = (...versions: Document["versions"]): Document => ({
    id: first.documentId!, name: "Signed contract", docType: "contract", recordType: "lead", recordId: uuid(3, 1), group: "", protected: false, updatedAt: at, proposalId: null, invoiceStatus: null, versions,
  });
  const newer = version(2, uuid(6, 900));
  const openFile = async (answer: () => Response) => {
    const { routes, open } = startWith("Contracts", 2);
    routes[`GET /api/documents/${first.documentId}`] = answer;
    const tab = { opener: window as unknown, location: { href: "" }, close: vi.fn() };
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    open();
    await screen.findByText(name(1));
    vi.mocked(fetch).mockClear();
    fireEvent.click(screen.getAllByRole("button", { name: "Open File" })[0]);
    return tab;
  };
  afterEach(() => vi.mocked(window.open).mockRestore());

  it("opens the version recorded as the contract with one request, also when the file has a newer one", async () => {
    const tab = await openFile(() => Response.json(file(newer, version(1, first.attachmentId!))));
    await waitFor(() => expect(tab.location.href).toBe("https://files.example.test/version-1"));
    expect(tab.opener).toBeNull();
    expect(vi.mocked(fetch).mock.calls.map(([path]) => String(path))).toEqual([`/api/documents/${first.documentId}`]);
  });

  it.each([
    ["its version is gone", () => Response.json(file(newer)), "Contract file is unavailable."],
    ["the person can't open the record it is kept on", () => failure(404, "Document not found."), "Contract file is unavailable."],
    ["the person's role can't read documents", () => failure(403, "You don't have access to this."), "You don't have access to this."],
  ])("says so and closes the new tab when %s", async (_when, answer, message) => {
    const tab = await openFile(answer);
    expect(await screen.findByText(message, { exact: false })).toBeInTheDocument();
    expect(tab.close).toHaveBeenCalledTimes(1);
    expect(tab.location.href).toBe("");
    expect(screen.getByText(name(1))).toBeInTheDocument();
  });
});
