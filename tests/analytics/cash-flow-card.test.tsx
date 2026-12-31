import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cashFlowReportSchema, type CashFlowReport, type DueInstallment } from "../../shared/cash-flow";
import { FilterNotes } from "../../src/components/reports/filter-notes";
import { CashFlowCard } from "../../src/features/analytics/cash-flow";
import { ReportFilterBar } from "../../src/features/analytics/filters";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";

const uuid = (n: number) => `c3000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const due = (at: number, dueDate: string, remainingCents: number, values: Partial<DueInstallment> = {}): DueInstallment => ({
  id: uuid(at), eventId: uuid(100 + at), eventTitle: `Synthetic event ${at}`, kind: "balance", label: "", dueDate,
  amountCents: remainingCents, remainingCents, overdue: dueDate < "2026-12-23", invoice: null, ...values,
});
const report = (values: Partial<CashFlowReport> = {}) => cashFlowReportSchema.parse({
  today: "2026-12-23",
  installments: [
    due(1, "2026-12-15", 50_000),
    due(2, "2026-12-24", 40_000, { kind: "deposit", invoice: { id: uuid(201), number: "INV-1224" } }),
    due(3, "2026-12-26", 60_000, { kind: "installment", label: "Second third", amountCents: 100_000 }),
    due(4, "2026-12-30", 200_000),
    due(5, "2027-03-10", 300_000),
  ],
  received: [{ date: "2026-12-02", cents: 70_000 }, { date: "2026-12-22", cents: 20_000 }],
  undated: { invoices: 0, cents: 0 },
  ...values,
});

let asked = 0;
let answer: () => Response;
const user = userEvent.setup();
beforeEach(() => {
  asked = 0;
  answer = () => Response.json(report());
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn((input: string, init?: RequestInit) => {
    if (input !== "/api/analytics/cash-flow") return rest(input, init);
    asked += 1;
    return Promise.resolve(answer());
  }));
});
const open = () => render(
  <TestAuth>
    <MemoryRouter initialEntries={["/analytics/overview"]}>
      <FilterNotes><ReportFilterBar /><CashFlowCard /></FilterNotes>
    </MemoryRouter>
  </TestAuth>,
);
const card = () => screen.getByRole("heading", { name: "Cash Flow" }).closest<HTMLElement>("section")!;
const IN_ONLY = "Payments due in only. Expenses are not included.";
const cells = (row: HTMLElement) => [...row.querySelectorAll("th, td")].map((cell) => cell.lastChild?.textContent ?? "");
async function openTable() {
  open();
  await user.click(await screen.findByRole("radio", { name: "Table" }));
}
const table = () => within(card()).getByRole("table", { name: "Cash Flow" });
const rows = () => within(table()).getAllByRole("row").slice(1).map(cells);
const opener = (name: RegExp) => within(table()).getByRole("button", { name });
const listed = () => within(screen.getByRole("dialog")).getAllByRole("listitem").map((row) => row.textContent);

describe("the Cash Flow card", () => {
  it("says what it covers, what is due apart from what is overdue, and that expenses are not in it", async () => {
    open();
    expect(await screen.findByText("$3,500 is still due: $3,000 in the next six weeks, and $500 overdue.")).toBeVisible();
    expect(within(card()).getByText(factLine("As of December 23, 2026 · By Due Date"))).toBeVisible();
    expect(within(card()).getByText(IN_ONLY)).toBeVisible();
    expect(within(card()).getByText("Received so far this week: $200.")).toBeVisible();
    expect(within(card()).getByText("Based on 4 scheduled payments.")).toBeVisible();
    expect(within(card()).queryByText(/no due date\./)).toBeNull();
    // Neither filter changes it, and the page says so.
    for (const filter of ["Period", "Event Type"]) expect(screen.getByText(`${filter} does not apply to Cash Flow.`)).toBeVisible();
  });

  it("puts overdue first, then six weeks, with received in a column of its own and no net", async () => {
    await openTable();
    expect(within(table()).getAllByRole("columnheader").slice(0, 5).map((head) => head.textContent)).toEqual(["Week of", "Deposits", "Remaining Balances", "Still Due", "Received"]);
    expect(rows()).toEqual([
      ["Overdue", "$0", "$500", "$500", "—"],
      ["Dec 21", "$400", "$600", "$1,000", "$200"],
      ["Dec 28", "$0", "$2,000", "$2,000", "—"],
      ["Jan 4", "$0", "$0", "$0", "—"],
      ["Jan 11", "$0", "$0", "$0", "—"],
      ["Jan 18", "$0", "$0", "$0", "—"],
      ["Jan 25", "$0", "$0", "$0", "—"],
      ["Total", "$400", "$3,100", "$3,500", "$200"],
    ]);
    expect(card().textContent).not.toMatch(/\bnet\b|outflow/i);
  });

  it("shows the same payments by month at once, without asking again", async () => {
    await openTable();
    expect(within(card()).getByRole("radiogroup", { name: "Show Payments By" })).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "By Month" }));
    expect(rows()).toEqual([
      ["Overdue", "$0", "$500", "$500", "—"],
      ["Dec 2026", "$400", "$2,600", "$3,000", "$900"],
      ["Jan 2027", "$0", "$0", "$0", "—"],
      ["Feb 2027", "$0", "$0", "$0", "—"],
      ["Mar 2027", "$0", "$3,000", "$3,000", "—"],
      ["Apr 2027", "$0", "$0", "$0", "—"],
      ["May 2027", "$0", "$0", "$0", "—"],
      ["Total", "$400", "$6,100", "$6,500", "$900"],
    ]);
    expect(screen.getByText("$6,500 is still due: $6,000 in the next six months, and $500 overdue.")).toBeVisible();
    expect(screen.getByText("Received so far this month: $900.")).toBeVisible();
    expect(screen.getByText(IN_ONLY)).toBeVisible();
    expect(asked).toBe(1);
  });

  it("opens the payments behind a week, by mouse and by keyboard, and gives the focus back", async () => {
    await openTable();
    await user.click(opener(/Open the payments due the week of Dec 21/));
    const dialog = screen.getByRole("dialog", { name: "Due the Week of Dec 21, 2026" });
    expect(dialog).toHaveTextContent("$1,000 still owed on 2 scheduled payments.");
    expect(listed()).toEqual([
      "Synthetic event 2INV-1224$400Deposit · Due Dec 24, 2026",
      "Synthetic event 3$600Installment — Second third · Due Dec 26, 2026of $1,000",
    ]);
    expect(within(dialog).getByRole("link", { name: "Synthetic event 2" })).toHaveAttribute("href", `/events/${uuid(102)}?tab=financials`);
    expect(within(dialog).getByRole("link", { name: "INV-1224" })).toHaveAttribute("href", `/sales/invoices/${uuid(201)}`);
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    const button = opener(/Open the payments due the week of Dec 28/);
    button.focus();
    await user.keyboard("{Enter}");
    expect(listed()).toEqual(["Synthetic event 4$2,000Balance · Due Dec 30, 2026"]);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(opener(/Open the payments due the week of Dec 28/)).toHaveFocus());
  });

  it("opens the overdue payments, and every payment from the total row; a week with none has nothing to open", async () => {
    await openTable();
    await user.click(opener(/Open the overdue payments/));
    expect(screen.getByRole("dialog", { name: "Overdue Payments" })).toHaveTextContent("$500 still owed on 1 scheduled payment.");
    expect(listed()).toEqual(["Synthetic event 1$500Balance · Due Dec 15, 2026 Overdue"]);
    await user.keyboard("{Escape}");
    await user.click(opener(/Open every payment still due/));
    expect(screen.getByRole("dialog", { name: "Every Payment Still Due" })).toHaveTextContent("$3,500 still owed on 4 scheduled payments.");
    expect(listed()).toHaveLength(4);
    await user.keyboard("{Escape}");
    expect(within(table()).queryByRole("button", { name: /the week of Jan 4/ })).toBeNull();
  });

  it("opens the payments behind a bar's total from the chart", async () => {
    open();
    await user.click(await within(card()).findByRole("button", { name: /Open the payments due the week of Dec 21/ }));
    expect(listed()).toHaveLength(2);
  });

  it("says when nothing is overdue, or only that is", async () => {
    answer = () => Response.json(report({ installments: [due(4, "2026-12-30", 200_000)] }));
    const { unmount } = open();
    expect(await screen.findByText("$2,000 is due in the next six weeks. Nothing is overdue.")).toBeVisible();
    unmount();
    const { queryClient } = await import("../../src/app/queryClient");
    queryClient.clear();
    answer = () => Response.json(report({ installments: [due(1, "2026-12-15", 50_000)] }));
    open();
    expect(await screen.findByText("$500 is overdue. Nothing is due in the next six weeks.")).toBeVisible();
  });

  it("counts the invoices that ask for more than their schedule in a line of their own", async () => {
    answer = () => Response.json(report({ undated: { invoices: 2, cents: 120_000 } }));
    open();
    expect(await screen.findByText("2 invoices ask for $1,200 with no due date.")).toBeVisible();
    expect(screen.getByText("$3,500 is still due: $3,000 in the next six weeks, and $500 overdue.")).toBeVisible();
  });

  it("keeps its line on expenses and what was received when nothing is scheduled", async () => {
    answer = () => Response.json(report({ installments: [] }));
    open();
    expect(await screen.findByText("No payments are scheduled.")).toBeVisible();
    expect(screen.getByText(IN_ONLY)).toBeVisible();
    expect(screen.getByText("Received so far this week: $200.")).toBeVisible();
    expect(card().textContent).not.toContain("$0");
  });

  it("doesn't say nothing is scheduled when a payment is due after the weeks shown", async () => {
    answer = () => Response.json(report({ installments: [due(5, "2027-03-10", 300_000)] }));
    open();
    expect(await screen.findByText("No payments are scheduled in the next six weeks.")).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "By Month" }));
    expect(screen.getByText("$3,000 is due in the next six months. Nothing is overdue.")).toBeVisible();
  });

  it("tells someone who is refused that they have no access, with no amounts", async () => {
    answer = () => Response.json({ error: { code: "FORBIDDEN", message: "You don't have access to this." } }, { status: 403 });
    open();
    expect(await screen.findByText("You don't have access to this report.")).toBeVisible();
    expect(screen.queryByRole("radio", { name: "By Month" })).toBeNull();
    expect(screen.queryByText(IN_ONLY)).toBeNull();
    expect(card().textContent).not.toContain("$");
  });
});
