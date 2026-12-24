import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { BookedEvent } from "../../shared/analytics-clients";
import { bySource, byVenue, partnerFigures, type LeadOutcome, type PartnersReport as Report } from "../../shared/analytics-partners";
import { queryClient } from "../../src/app/queryClient";
import { PartnersReport } from "../../src/features/analytics/partners";
import { clientReportsApi } from "../../src/services/analytics-clients";
import { TestAuth } from "../auth-provider";

const event = (id: string, values: Partial<BookedEvent>): BookedEvent => ({
  id, title: `Synthetic event ${id}`, date: "2026-04-10", eventType: "Wedding", finished: true, revenueCents: 500_000, costCents: 300_000, costsComplete: true,
  client: null, venue: { id: "hall", name: "Example Hall" }, source: "Planner", bookedOn: null, ...values,
});
const outcomes: LeadOutcome[] = ["booked", "booked", "lost", "lost", "lost", "open", "open", "open"];
const facts = {
  events: [event("1", {}), event("2", { venue: null, source: "", revenueCents: 900_000, costsComplete: false })],
  bookings: [],
  leads: outcomes.map((outcome, i) => ({ id: `l${i}`, name: `Synthetic lead ${i}`, date: "2026-04-02", eventType: "Wedding", source: "Planner", outcome })),
};
const report = (costs = true): Report => {
  const keys = partnerFigures.filter((key) => costs || (key !== "profit" && key !== "margin"));
  return { costs, venues: byVenue(facts, keys), referrals: bySource(facts, keys) };
};
beforeEach(() => {
  queryClient.clear();
  vi.restoreAllMocks();
});
const open = (data = report()) => {
  vi.spyOn(clientReportsApi, "partners").mockResolvedValue(data);
  return render(
    <QueryClientProvider client={queryClient}><TestAuth>
      <MemoryRouter initialEntries={["/analytics/clients-venues?from=2026-04-01&to=2026-04-30"]}><PartnersReport /></MemoryRouter>
    </TestAuth></QueryClientProvider>,
  );
};
const table = () => screen.findByRole("table", { name: "Venues and Referral Partners" });
const rows = async () => within(await table()).getAllByRole("row").slice(1).map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.lastChild?.textContent));

it("shows venues first, with conversion not collected and why, Unattributed last and a total", async () => {
  open();
  expect(await rows()).toEqual([
    ["Example Hall", "1", "0", "Not Collected", "$5,000", "$2,000", "40%"],
    ["Unattributed", "1", "0", "Not Collected", "$9,000", "—", "—"],
    ["Total", "2", "0", "Not Collected", "$14,000", "$2,0001 of 2 events", "40%1 of 2 events"],
  ]);
  expect(screen.getByText(/lost leads have no venue and a rate would count wins alone/)).toBeVisible();
});

it("switches to referrals: conversion with its counts, open leads beside it, and each column's own date", async () => {
  open();
  await table();
  await userEvent.click(screen.getByRole("radio", { name: "Referrals" }));
  expect(await rows()).toEqual([
    ["Planner", "83 open", "40%2 of 5", "0", "$5,000", "$2,000", "40%"],
    ["Unattributed", "0", "—", "0", "$9,000", "—", "—"],
    ["Total", "83 open", "40%2 of 5", "0", "$14,000", "$2,0001 of 2 events", "40%1 of 2 events"],
  ]);
  expect(within(await table()).getAllByRole("columnheader").map((head) => head.textContent)).toEqual([
    "Lead Source", "LeadsBy Date Received", "ConversionBy Date Received", "BookingsBy Booking Date", "RevenueBy Event Date", "ProfitBy Event Date", "MarginBy Event Date",
  ]);
});

it("opens a row's leads and events, each a link to its page", async () => {
  const user = userEvent.setup();
  open();
  await table();
  await user.click(screen.getByRole("radio", { name: "Referrals" }));
  await user.click(screen.getByRole("button", { name: "Planner" }));
  const dialog = await screen.findByRole("dialog", { name: "Planner" });
  expect(within(dialog).getByRole("link", { name: "Synthetic event 1" })).toHaveAttribute("href", "/events/1");
  expect(within(dialog).getByRole("link", { name: "Synthetic lead 0" })).toHaveAttribute("href", "/leads/l0");
  expect(within(dialog).getAllByText(/· Open/)).toHaveLength(3);
});

it("has no Profit or Margin column for someone who may not see costs", async () => {
  open(report(false));
  const heads = within(await table()).getAllByRole("columnheader").map((head) => head.textContent);
  expect(heads).toEqual(["Venue", "EventsBy Event Date", "BookingsBy Booking Date", "Conversion", "RevenueBy Event Date"]);
});
