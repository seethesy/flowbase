import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { EventProfit } from "../../src/features/events/event-financials";
import type { FlowEvent } from "../../shared/core-records";
import type { CostLine, EventFinancials } from "../../shared/event-financials";
import { fallbackSettings } from "../../shared/settings";
import { TestAuth } from "../auth-provider";

// Revenue, Cost and Profit on the Financials card, against an API that keeps what it is sent.
const eventId = "e0000000-0000-4000-8000-000000000881";
const event = { id: eventId, title: "Synthetic gala", status: "finished" } as FlowEvent;
let card: EventFinancials;
let sent: { method: string; path: string; body: Record<string, unknown> }[];
let refuse: string | null;

beforeEach(() => {
  queryClient.clear();
  sent = [];
  refuse = null;
  card = { eventId, revenueCents: null, prefill: { source: "invoice", cents: 1_248_000 }, costs: [], costsComplete: false, canEdit: true };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path.endsWith("/api/settings")) return Response.json(fallbackSettings);
    if (method !== "GET") {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      sent.push({ method, path: path.slice(path.indexOf("/financials")), body });
      if (refuse) return Response.json({ error: { code: "NOT_FINISHED", message: refuse, requestId: "00000000-0000-4000-8000-000000000001" } }, { status: 409 });
      const lineId = /\/costs\/([^/]+)/.exec(path)?.[1];
      const line = (): CostLine => ({ id: lineId ?? String(body.id), category: String(body.category), note: String(body.note), amountCents: Number(body.amountCents) });
      if (path.endsWith("/archive")) card = { ...card, costs: card.costs.filter((each) => each.id !== lineId) };
      else if (lineId) card = { ...card, costs: card.costs.map((each) => each.id === lineId ? line() : each) };
      else if (path.endsWith("/costs")) card = { ...card, costs: [...card.costs, line()] };
      else if (path.endsWith("/costs-complete")) card = { ...card, costsComplete: body.costsComplete as boolean };
      else card = { ...card, revenueCents: body.revenueCents as number | null };
    }
    return Response.json(card);
  });
});

const mount = () => render(
  <TestAuth><QueryClientProvider client={queryClient}><MemoryRouter><EventProfit event={event} /></MemoryRouter></QueryClientProvider></TestAuth>,
);
const type = (box: HTMLElement, text: string) => {
  fireEvent.change(box, { target: { value: text } });
  fireEvent.blur(box);
};
const box = (name: string) => screen.getByTestId(`financials-${name}`);

describe("revenue, cost and profit on the Financials card", () => {
  it("prefills the revenue from the invoice, keeps a typed one and follows the invoice again when cleared", async () => {
    mount();
    const revenue = await screen.findByRole("textbox", { name: "Revenue" });
    expect(revenue).toHaveValue("$12,480.00");
    expect(box("revenue")).toHaveTextContent("From the invoice");
    type(revenue, "12,000");
    await waitFor(() => expect(box("revenue")).not.toHaveTextContent("From the invoice"));
    expect(screen.getByRole("textbox", { name: "Revenue" })).toHaveValue("$12,000.00");
    type(screen.getByRole("textbox", { name: "Revenue" }), "");
    await waitFor(() => expect(box("revenue")).toHaveTextContent("From the invoice"));
    expect(screen.getByRole("textbox", { name: "Revenue" })).toHaveValue("$12,480.00");
    await waitFor(() => expect(sent.map((call) => call.body)).toEqual([{ revenueCents: 1_200_000 }, { revenueCents: null }]));
  });

  it("saves a new line at its first change, then its next changes on the same line", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Add cost" }));
    expect(sent).toEqual([]);
    type(screen.getByRole("textbox", { name: "Amount" }), "3120");
    type(screen.getByRole("textbox", { name: "Note" }), "Produce");
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((call) => call.method)).toEqual(["POST", "PUT"]);
    expect(sent[1].path).toBe(`/financials/costs/${sent[0].body.id as string}`);
    expect(sent[1].body).toMatchObject({ note: "Produce", amountCents: 312_000 });
    expect(screen.getByTestId("financials-cost-total")).toHaveTextContent("$3,120.00");
    expect(box("profit")).toHaveTextContent("$9,360.00");
    expect(box("profit")).toHaveTextContent("75.0% margin");
    expect(screen.getAllByRole("textbox", { name: "Amount" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove cost" }));
    await waitFor(() => expect(sent.at(-1)?.path).toMatch(/\/archive$/));
    expect(screen.queryByRole("textbox", { name: "Amount" })).not.toBeInTheDocument();
  });

  it("offers to add a category that isn't on the list, after the ones that match", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Add cost" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Category" }));
    const search = screen.getByRole("searchbox", { name: "Search options" });
    fireEvent.change(search, { target: { value: "Ve" } });
    const options = () => within(screen.getByRole("listbox")).getAllByRole("option").map((option) => option.textContent);
    expect(options()).toEqual(["Venue", "Travel", "Add “Ve” as a new category"]);
    fireEvent.change(search, { target: { value: "venue" } });
    expect(options()).toEqual(["Venue"]);
    fireEvent.change(search, { target: { value: "Valet" } });
    fireEvent.click(screen.getByRole("option", { name: "Add “Valet” as a new category" }));
    await waitFor(() => expect(sent[0]?.body).toMatchObject({ category: "Valet", newCategory: true }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Category" })).toHaveTextContent("Valet"));
  });

  it("marks the costs complete, and takes the mark off again", async () => {
    mount();
    const complete = await screen.findByRole("checkbox", { name: "Costs complete" });
    expect(complete).not.toBeChecked();
    expect(box("cost")).toHaveTextContent("Reports count this event's profit once every cost is in.");
    // The box shows the click at once, not when the card is drawn again.
    fireEvent.click(complete);
    expect(complete).toBeChecked();
    fireEvent.click(complete);
    expect(complete).not.toBeChecked();
    await waitFor(() => expect(sent.map((call) => [call.method, call.path, call.body])).toEqual([
      ["PUT", "/financials/costs-complete", { costsComplete: true }], ["PUT", "/financials/costs-complete", { costsComplete: false }],
    ]));
    refuse = "Financials open once the event is Finished.";
    fireEvent.click(complete);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("once the event is Finished"));
    expect(complete).not.toBeChecked();
  });

  it("refuses text that isn't an amount, and shows why a save failed", async () => {
    mount();
    type(await screen.findByRole("textbox", { name: "Revenue" }), "lots");
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter an amount in dollars");
    expect(sent).toEqual([]);
    refuse = "Financials open once the event is Finished.";
    type(screen.getByRole("textbox", { name: "Revenue" }), "100");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("once the event is Finished"));
    expect(screen.getByRole("textbox", { name: "Revenue" })).toHaveValue("$12,480.00");
  });

  it("shows a loss with a minus sign, and no boxes to someone who can't edit", async () => {
    card = { ...card, canEdit: false, prefill: { source: "proposal", cents: 100_000 }, costs: [{ id: "c0000000-0000-4000-8000-000000000001", category: "Valet", note: "", amountCents: 125_000 }] };
    mount();
    await screen.findByText("From the proposal");
    expect(box("profit")).toHaveTextContent("-$250.00");
    expect(box("profit")).toHaveTextContent("-25.0% margin");
    expect(box("profit")).toHaveClass("is-loss");
    expect(within(screen.getByRole("table", { name: "Costs" })).getByText("Valet")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add cost" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(box("cost")).toHaveTextContent("Costs not complete yet");
  });
});
