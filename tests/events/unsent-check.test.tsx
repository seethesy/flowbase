import { render, screen, waitFor, within } from "@testing-library/react";
import { choose } from "../dropdown-helpers";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { paymentsApi } from "../../src/services/payments";
import { proposalsApi } from "../../src/services/proposals";
import { leadsApi } from "../../src/services/leads";
import { useUnsentCheck } from "../../src/features/events/unsent-check";

// Moving a lead to P Sent or Closed by hand asks
// first when no proposal is sent on record, or (Closed) no payment is
// recorded: Yes, send / Already Sent / Dismiss.

const LEAD = "44444444-4444-4444-8444-444444444444";
const EVENT = "11111111-1111-4111-8111-111111111111";
const OLDER = "22222222-2222-4222-8222-222222222222";
const NEWER = "33333333-3333-4333-8333-333333333333";

function Mover({ to, onMove }: { to: string; onMove: (extras: { paymentMethod?: string | null }) => void }) {
  const unsent = useUnsentCheck();
  const location = useLocation();
  return (
    <>
      <button type="button" onClick={() => void unsent.check(LEAD, to, onMove)}>Move</button>
      <p data-testid="where">{location.pathname + location.search}</p>
      {unsent.alert}
    </>
  );
}
const renderMover = (to: string, onMove: (extras: { paymentMethod?: string | null }) => void) =>
  render(
    <MemoryRouter initialEntries={["/leads"]}>
      <Routes><Route path="*" element={<Mover to={to} onMove={onMove} />} /></Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(proposalsApi, "listForLead").mockResolvedValue([
    { id: OLDER, active: false, createdAt: "2026-11-01T10:00:00.000Z" },
    { id: NEWER, active: false, createdAt: "2026-11-20T10:00:00.000Z" },
  ] as never);
  vi.spyOn(leadsApi, "get").mockResolvedValue({ id: LEAD, event: { id: EVENT, canceled: false } } as never);
});

it("asks before P Sent when no proposal is sent on record; Already Sent moves, Dismiss doesn't", async () => {
  vi.spyOn(proposalsApi, "get").mockImplementation(async (id) => ({ id, sentAt: null }) as never);
  const onMove = vi.fn();
  renderMover("p_sent", onMove);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("The proposal for this lead has not been sent. Proceed?");
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(onMove).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  await userEvent.click(await screen.findByRole("button", { name: "Already sent" }));
  expect(onMove).toHaveBeenCalledTimes(1);
});

it("doesn't ask before P Sent when any proposal was sent", async () => {
  vi.spyOn(proposalsApi, "get").mockImplementation(async (id) => ({ id, sentAt: id === OLDER ? "2026-11-02T10:00:00.000Z" : null }) as never);
  const onMove = vi.fn();
  renderMover("p_sent", onMove);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  await waitFor(() => expect(onMove).toHaveBeenCalledTimes(1));
});

it("Yes, send opens the primary proposal instead of moving", async () => {
  vi.spyOn(proposalsApi, "get").mockResolvedValue({ sentAt: null } as never);
  const onMove = vi.fn();
  renderMover("p_sent", onMove);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  await userEvent.click(await screen.findByRole("button", { name: "Yes, send" }));
  expect(screen.getByTestId("where")).toHaveTextContent(`/proposals/${NEWER}`);
  expect(onMove).not.toHaveBeenCalled();
});

it("asks before Closed when no proposal is sent, then when no payment is recorded", async () => {
  const get = vi.spyOn(proposalsApi, "get").mockImplementation(async (id) => ({ id, sentAt: null }) as never);
  const payments = vi.spyOn(paymentsApi, "get").mockResolvedValue({ payments: [] } as never);
  const onMove = vi.fn();
  renderMover("closed", onMove);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("The proposal for this lead has not been sent. Proceed?");
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  get.mockImplementation(async (id) => ({ id, sentAt: "2026-11-21T10:00:00.000Z" }) as never);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("The payment for this lead has not been sent. Proceed?");
  // Yes, send opens the lead's event (its Payments), not the proposal.
  await userEvent.click(screen.getByRole("button", { name: "Yes, send" }));
  expect(screen.getByTestId("where")).toHaveTextContent(new RegExp(`^/events/${EVENT}$`));
  payments.mockResolvedValue({ payments: [{ id: "p" }] } as never);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  await waitFor(() => expect(onMove).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("a lead with no event has no payment: Yes, send stays on the lead", async () => {
  vi.spyOn(proposalsApi, "get").mockImplementation(async (id) => ({ id, sentAt: "2026-11-21T10:00:00.000Z" }) as never);
  vi.spyOn(leadsApi, "get").mockResolvedValue({ id: LEAD, event: null } as never);
  const payments = vi.spyOn(paymentsApi, "get");
  const onMove = vi.fn();
  renderMover("closed", onMove);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("The payment for this lead has not been sent. Proceed?");
  expect(payments).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Yes, send" }));
  expect(screen.getByTestId("where")).toHaveTextContent(new RegExp(`^/leads/${LEAD}$`));
  expect(onMove).not.toHaveBeenCalled();
});

it("doesn't ask for other statuses", async () => {
  const onMove = vi.fn();
  renderMover("negotiation", onMove);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  await waitFor(() => expect(onMove).toHaveBeenCalledTimes(1));
  expect(proposalsApi.listForLead).not.toHaveBeenCalled();
});

// Closing asks only for an optional payment method.
it("asks Move to Closing? with only the payment method; Confirm passes it on", async () => {
  const onMove = vi.fn();
  renderMover("closing", onMove);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent("Move to Closing?");
  // One field: the payment method (no client, nothing else).
  expect(within(dialog).getAllByRole("combobox")).toHaveLength(1);
  expect(dialog.querySelectorAll("input:not([type=hidden]), textarea")).toHaveLength(0);
  await choose(userEvent.setup(), within(dialog).getByRole("combobox", { name: "Payment method" }), "zelle");
  await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(onMove).toHaveBeenCalledWith({ paymentMethod: "zelle" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(proposalsApi.listForLead).not.toHaveBeenCalled();
});

it("Confirm with no method moves with none; Cancel doesn't move", async () => {
  const onMove = vi.fn();
  renderMover("closing", onMove);
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(onMove).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  await userEvent.click(await screen.findByRole("button", { name: "Confirm" }));
  expect(onMove).toHaveBeenCalledWith({ paymentMethod: null });
});
