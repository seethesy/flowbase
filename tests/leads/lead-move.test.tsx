import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { choose } from "../dropdown-helpers";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { EventStatus } from "../../shared/core-records";
import type { LeadStatus } from "../../shared/leads";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { paymentsApi } from "../../src/services/payments";
import { proposalsApi } from "../../src/services/proposals";
import { leadsApi } from "../../src/services/leads";
import { useLeadMove, type LeadMoveAnswers } from "../../src/features/leads/lead-move";

// What a move of one lead asks: P Sent when and how the proposal was sent,
// Closing the payment method, Closed the signed contract, Lost why.

const LEAD = "44444444-4444-4444-8444-444444444444";
const EVENT = "11111111-1111-4111-8111-111111111111";
const OLDER = "22222222-2222-4222-8222-222222222222";
const ACTIVE = "33333333-3333-4333-8333-333333333333";
const VERSION = "55555555-5555-4555-8555-555555555555";

const refused = vi.hoisted(() => new Set<string>());
vi.mock("../../src/app/permissions", () => ({
  usePermissions: () => ({ actor: { userId: "a", role: "admin" }, can: (action: string) => !refused.has(action) }),
}));

type Save = (answers: LeadMoveAnswers) => Promise<void>;
type Move = { to: LeadStatus } | { event: EventStatus; internal?: boolean };
function Mover({ move, onSave, onError }: { move: Move; onSave: Save; onError: (message: string) => void }) {
  const moves = useLeadMove(onError);
  const location = useLocation();
  return <>
    <button type="button" onClick={() => void ("to" in move
      ? moves.move({ id: LEAD, name: "Fall gala" }, move.to, onSave)
      : moves.moveEvent({ leadId: LEAD, internal: move.internal, title: "Fall gala" }, move.event, onSave))}>Move</button>
    <p data-testid="where">{location.pathname + location.search}</p>
    {moves.dialog}
    <ConfirmHost />
  </>;
}
const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
const start = (move: Move) => {
  const onSave = vi.fn<Save>(async () => {});
  const onError = vi.fn();
  render(<MemoryRouter initialEntries={["/leads"]}><Routes><Route path="*" element={<Mover move={move} onSave={onSave} onError={onError} />} /></Routes></MemoryRouter>);
  return { onSave, onError };
};
const proposal = (patch: object = {}) => ({
  id: ACTIVE, title: "Fall gala proposal", sentAt: null, sentMethod: null, versions: [{ id: VERSION, current: true }], ...patch,
});

beforeEach(() => {
  vi.restoreAllMocks();
  refused.clear();
  vi.spyOn(proposalsApi, "listForLead").mockResolvedValue([
    { id: OLDER, active: false, createdAt: "2026-11-20T10:00:00.000Z" },
    { id: ACTIVE, active: true, createdAt: "2026-11-01T10:00:00.000Z" },
  ] as never);
  vi.spyOn(proposalsApi, "get").mockResolvedValue(proposal() as never);
  vi.spyOn(proposalsApi, "contracts").mockResolvedValue([]);
  vi.spyOn(leadsApi, "get").mockResolvedValue({ id: LEAD, status: "p_creation", event: { id: EVENT, canceled: false, opens: true } } as never);
  vi.spyOn(paymentsApi, "get").mockResolvedValue({ payments: [{ id: "p" }] } as never);
});

it("P Sent asks when and how, for the Active proposal, and passes both on with the move", async () => {
  const { onSave } = start({ to: "p_sent" });
  await press("Move");
  const dialog = await screen.findByRole("dialog", { name: "Record the proposal as sent" });
  expect(dialog).toHaveTextContent("Fall gala proposal");
  expect(proposalsApi.get).toHaveBeenCalledWith(ACTIVE);
  fireEvent.change(within(dialog).getByLabelText("Sent date"), { target: { value: "2026-11-03" } });
  await choose(userEvent.setup(), within(dialog).getByRole("combobox", { name: "How it was sent" }), "google_docs");
  await press("Save");
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  const { sent } = onSave.mock.calls[0][0];
  expect(sent?.method).toBe("google_docs");
  expect(new Date(sent!.sentAt).toDateString()).toBe(new Date(2026, 10, 3).toDateString());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("Cancel moves nothing, and a refused save keeps the form open with the reason", async () => {
  const { onSave } = start({ to: "p_sent" });
  await press("Move");
  await press("Cancel");
  expect(onSave).not.toHaveBeenCalled();
  onSave.mockRejectedValue(new Error("Someone else moved this lead."));
  await press("Move");
  await press("Save");
  expect(await screen.findByText("Someone else moved this lead.")).toBeVisible();
  expect(screen.getByRole("dialog", { name: "Record the proposal as sent" })).toBeVisible();
});

it("a lead with no proposal moves to P Sent and Closed with nothing recorded", async () => {
  vi.spyOn(proposalsApi, "listForLead").mockResolvedValue([]);
  const { onSave } = start({ to: "p_sent" });
  await press("Move");
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({}));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("a proposal with no version has nothing to record: the person moves anyway or opens it", async () => {
  vi.spyOn(proposalsApi, "get").mockResolvedValue(proposal({ versions: [] }) as never);
  const { onSave } = start({ to: "p_sent" });
  await press("Move");
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("The proposal has no version yet");
  await press("Move without recording");
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({}));
  await press("Move");
  await press("Open proposal");
  expect(screen.getByTestId("where")).toHaveTextContent(`/proposals/${ACTIVE}`);
  expect(onSave).toHaveBeenCalledTimes(1);
});

const signContract = async () => {
  const dialog = await screen.findByRole("dialog", { name: "Record signed contract" });
  fireEvent.change(within(dialog).getByLabelText("Client signed date"), { target: { value: "2026-11-05" } });
  fireEvent.change(within(dialog).getByLabelText("Client signer"), { target: { value: "Cleo Client" } });
  fireEvent.change(within(dialog).getByLabelText("Salesperson signer"), { target: { value: "Sam Seller" } });
  return dialog;
};

it("Closed asks for the signed contract of a sent proposal", async () => {
  vi.spyOn(proposalsApi, "get").mockResolvedValue(proposal({ sentAt: "2026-11-02T17:00:00.000Z", sentMethod: "email" }) as never);
  const { onSave } = start({ to: "closed" });
  await press("Move");
  const dialog = await signContract();
  expect(within(dialog).queryByLabelText("Sent date")).toBeNull();
  await press("Record booking");
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  expect(onSave.mock.calls[0][0]).toEqual({ contract: expect.objectContaining({ clientSigner: "Cleo Client", salespersonSigner: "Sam Seller", signedAt: "2026-11-05T12:00:00.000Z", attachmentId: null }) });
});

it("Closed also asks when the proposal was sent, while that isn't recorded", async () => {
  const { onSave } = start({ to: "closed" });
  await press("Move");
  const dialog = await signContract();
  fireEvent.change(within(dialog).getByLabelText("Sent date"), { target: { value: "2026-11-02" } });
  await press("Record booking");
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  expect(onSave.mock.calls[0][0]).toMatchObject({ sent: { method: "email" }, contract: { clientSigner: "Cleo Client" } });
});

it("Closed asks no contract for one already signed, nor of a person who can't record one", async () => {
  vi.spyOn(proposalsApi, "contracts").mockResolvedValue([{ versionId: VERSION }] as never);
  const { onSave } = start({ to: "closed" });
  await press("Move");
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({}));
  vi.spyOn(proposalsApi, "contracts").mockResolvedValue([]);
  refused.add("bookings.record");
  await press("Move");
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("Closed asks first when no payment is recorded: Already sent goes on, Yes, send opens the event", async () => {
  vi.spyOn(paymentsApi, "get").mockResolvedValue({ payments: [] } as never);
  const { onSave } = start({ to: "closed" });
  await press("Move");
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("The payment for this lead has not been sent. Proceed?");
  await press("Dismiss");
  await press("Move");
  await press("Already sent");
  await screen.findByRole("dialog", { name: "Record signed contract" });
  await press("Cancel");
  await press("Move");
  await press("Yes, send");
  expect(screen.getByTestId("where")).toHaveTextContent(new RegExp(`^/events/${EVENT}$`));
  expect(onSave).not.toHaveBeenCalled();
});

it("a lead with no event has no payment: Yes, send stays on the lead", async () => {
  vi.spyOn(leadsApi, "get").mockResolvedValue({ id: LEAD, status: "p_sent", event: null } as never);
  start({ to: "closed" });
  await press("Move");
  await press("Yes, send");
  expect(paymentsApi.get).not.toHaveBeenCalled();
  expect(screen.getByTestId("where")).toHaveTextContent(new RegExp(`^/leads/${LEAD}$`));
});

it("Closing asks only for the payment method, which may stay empty", async () => {
  const { onSave } = start({ to: "closing" });
  await press("Move");
  const dialog = await screen.findByRole("alertdialog", { name: "Move to Closing?" });
  expect(within(dialog).getAllByRole("combobox")).toHaveLength(1);
  expect(dialog.querySelectorAll("input:not([type=hidden]), textarea")).toHaveLength(0);
  await press("Confirm");
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ paymentMethod: null }));
  await press("Move");
  await choose(userEvent.setup(), await screen.findByRole("combobox", { name: "Payment method" }), "zelle");
  await press("Confirm");
  await waitFor(() => expect(onSave).toHaveBeenLastCalledWith({ paymentMethod: "zelle" }));
  expect(proposalsApi.listForLead).not.toHaveBeenCalled();
});

it("Lost needs why", async () => {
  const { onSave } = start({ to: "lost" });
  await press("Move");
  await screen.findByRole("alertdialog", { name: "Mark Fall gala as Lost?" });
  expect(screen.getByRole("button", { name: "Mark lost" })).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: "Why was it lost?" }), { target: { value: "Booked elsewhere" } });
  await press("Mark lost");
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ reason: "Booked elsewhere" }));
});

it("other statuses ask nothing", async () => {
  const { onSave } = start({ to: "negotiation" });
  await press("Move");
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({}));
  expect(proposalsApi.listForLead).not.toHaveBeenCalled();
});

it("an event's Confirmed asks what its lead's Closed asks, and nothing when the lead is there already or stays Lost", async () => {
  const leadAt = (status: LeadStatus) => vi.spyOn(leadsApi, "get")
    .mockResolvedValue({ id: LEAD, status, event: { id: EVENT, canceled: false, opens: true } } as never);
  leadAt("closing");
  const first = start({ event: "preparation" });
  await press("Move");
  await screen.findByRole("dialog", { name: "Record signed contract" });
  await press("Cancel");
  expect(first.onSave).not.toHaveBeenCalled();
  for (const [times, status] of (["closed", "lost"] as const).entries()) {
    leadAt(status);
    await press("Move");
    await waitFor(() => expect(first.onSave).toHaveBeenCalledTimes(times + 1));
    expect(first.onSave).toHaveBeenLastCalledWith({});
  }
});

it("an internal event's status asks nothing", async () => {
  const { onSave } = start({ event: "preparation", internal: true });
  await press("Move");
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({}));
  expect(leadsApi.get).not.toHaveBeenCalled();
});

it("tells the screen why a move with no form was refused", async () => {
  const { onSave, onError } = start({ to: "negotiation" });
  onSave.mockRejectedValue(new Error("Nope."));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Move" })); });
  await waitFor(() => expect(onError).toHaveBeenCalledWith("Nope."));
});
