import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { clientValues, repeatClients, type BookedEvent, type ClientsReport } from "../../shared/analytics-clients";
import type { FigureKey } from "../../shared/analytics";
import { ClientValueReport } from "../../src/features/analytics/client-value";
import { clientReportsApi } from "../../src/services/analytics-clients";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";

const april = { from: "2026-04-01", to: "2026-04-30" };
const event = (client: string, values: Partial<BookedEvent> = {}): BookedEvent => ({
  id: "e", title: "Synthetic event", date: "2026-04-10", eventType: "Wedding", finished: true, revenueCents: 200_000, costCents: 50_000, costsComplete: true,
  client: { id: client, name: client }, venue: null, source: "", bookedOn: "2026-03-05", ...values,
});
const events = [
  event("Juniper Example"), event("Juniper Example", { date: "2025-10-01" }),
  event("Juniper Example", { date: "2027-01-05", finished: false, revenueCents: 300_000, costsComplete: false, bookedOn: "2026-04-05" }),
  event("Alder Example", { date: "2025-05-01", revenueCents: 900_000 }),
];
const report = (costs = true): ClientsReport => {
  const keys: FigureKey[] = ["revenue", "booked_revenue", ...(costs ? ["profit" as const] : [])];
  return { asOf: "2026-12-23", costs, lifetime: clientValues(events, keys), period: clientValues(events, keys, april), repeat: repeatClients(events, april) };
};
beforeEach(() => {
  queryClient.clear();
  vi.restoreAllMocks();
});
const open = (data = report()) => {
  vi.spyOn(clientReportsApi, "clients").mockResolvedValue(data);
  return render(
    <QueryClientProvider client={queryClient}><TestAuth>
      <MemoryRouter initialEntries={["/analytics/clients-venues?from=2026-04-01&to=2026-04-30"]}><ClientValueReport /></MemoryRouter>
    </TestAuth></QueryClientProvider>,
  );
};
const table = () => screen.findByRole("table", { name: "Client Lifetime Value" });
const rows = async () => within(await table()).getAllByRole("row").slice(1).map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.lastChild?.textContent));

it("shows all time first, the best client on top, and the period's activity by its own name", async () => {
  const user = userEvent.setup();
  open();
  expect(await rows()).toEqual([
    ["Alder Example", "$9,000", "$9,000", "$8,500", "1", "Mar 5, 2026"],
    ["Juniper Example", "$4,000", "$7,000", "$3,000", "3", "Apr 5, 2026"],
  ]);
  expect(screen.getByText("All time, as of December 23, 2026")).toBeVisible();
  await user.click(screen.getByRole("radio", { name: "Selected Period" }));
  expect(screen.getByText(factLine("Activity in April 2026, not lifetime · By Event Date"))).toBeVisible();
  expect(await rows()).toEqual([["Juniper Example", "$2,000", "$2,000", "$1,500", "1", "Mar 5, 2026"]]);
  await user.click(screen.getByRole("radio", { name: "Lifetime" }));
  expect(await rows()).toHaveLength(2);
  expect(screen.getByText("All time, as of December 23, 2026")).toBeVisible();
});

it("says how many clients came back, with both counts", async () => {
  open();
  const figure = await screen.findByRole("group", { name: "Repeat Clients" });
  expect(figure).toHaveTextContent("50%");
  expect(figure).toHaveTextContent("1 of 2 clients who booked in March 2026 booked again in April 2026.");
});

it("says there isn't enough data when no one booked in the period before", async () => {
  open({ ...report(), repeat: repeatClients([], april) });
  expect(await screen.findByRole("group", { name: "Repeat Clients" })).toHaveTextContent("Not enough data to calculate. No client is known to have booked in March 2026.");
});

it("searches by name, sorts, and opens the client", async () => {
  const user = userEvent.setup();
  open();
  await user.click(within(await table()).getByRole("button", { name: "Booked" }));
  await user.click(within(await table()).getByRole("button", { name: "Booked" }));
  expect((await rows()).map(([name]) => name)).toEqual(["Juniper Example", "Alder Example"]);
  await user.type(screen.getByRole("textbox", { name: "Search clients" }), "alder");
  expect((await rows()).map(([name]) => name)).toEqual(["Alder Example"]);
  expect(screen.getByRole("link", { name: "Alder Example" })).toHaveAttribute("href", "#/clients/Alder Example");
  await user.type(screen.getByRole("textbox", { name: "Search clients" }), "zz");
  expect(screen.getByText("No client matches “alderzz”.")).toBeVisible();
  // The search doesn't undo the sort.
  await user.clear(screen.getByRole("textbox", { name: "Search clients" }));
  expect((await rows()).map(([name]) => name)).toEqual(["Juniper Example", "Alder Example"]);
});

it("has no Profit column for someone who may not see costs", async () => {
  open(report(false));
  expect(within(await table()).getAllByRole("columnheader").map((head) => head.textContent)).toEqual(["Client", "Realized Revenue", "Booked", "Events", "Last Booking"]);
});

it("doesn't call finished events with no total yet worth nothing", async () => {
  const some = [event("Alder Example", { revenueCents: null }), event("Alder Example", { finished: false, date: "2027-01-05", revenueCents: 300_000 })];
  open({ ...report(), lifetime: clientValues(some, ["revenue", "booked_revenue", "profit"]) });
  expect(await screen.findByText(/with booked events worth \$3,000\.$/)).toBeVisible();
});
