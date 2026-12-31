import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { ClientEmail } from "../../shared/client-emails";
import { affectedBy } from "../../src/app/queryAreas";
import { currentToast, dismissToast, ToastHost } from "../../src/components/shared/toast";
import { LeadEmailsSection } from "../../src/features/leads/lead-emails";
import { routeAreas } from "../../worker/realtime";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";

// The lead page's Emails card: the emails the app sent for the lead, newest
// first, each opening to what was sent, and Fix and Resend on one that bounced
// or failed.
const leadId = "b0000000-0000-4000-8000-000000000001";
const ids = {
  proposal: "c0000000-0000-4000-8000-000000000001",
  inquiry: "c0000000-0000-4000-8000-000000000002",
  bounced: "c0000000-0000-4000-8000-000000000003",
  failed: "c0000000-0000-4000-8000-000000000004",
  resent: "c0000000-0000-4000-8000-000000000005",
};
const email = (extra: Partial<ClientEmail> = {}): ClientEmail => ({
  id: ids.proposal,
  kind: "proposal_sent",
  label: "Proposal sent · v3",
  to: "maya@example.com",
  subject: "Your proposal from Harbor Catering",
  body: "Hello Maya,\n\nYour proposal is attached.",
  status: "delivered",
  reason: "",
  test: false,
  startedByName: "Sky Lee",
  resendOfId: null,
  canResend: true,
  // 3:04 PM in New York.
  createdAt: "2026-12-12T20:04:00.000Z",
  ...extra,
});
const inquiry = (extra: Partial<ClientEmail> = {}) => email({
  id: ids.inquiry,
  kind: "inquiry_received",
  label: "We got your inquiry",
  subject: "We got your inquiry",
  body: "Thank you for writing to us.",
  status: "sent",
  startedByName: null,
  createdAt: "2026-12-10T14:15:00.000Z",
  ...extra,
});
const bounced = (extra: Partial<ClientEmail> = {}) => email({
  id: ids.bounced,
  to: "maya@exmaple.com",
  status: "bounced",
  reason: "Address not found",
  createdAt: "2026-12-11T15:00:00.000Z",
  ...extra,
});

type Resend = { to: string; saveToClient: boolean; requestId: string };
// The list the API answers, and what a resend answers; the presses it got.
function mount(rows: ClientEmail[], resend?: (body: Resend, emailId: string) => Response, onAddressSaved?: () => void) {
  const list = [...rows];
  const presses: (Resend & { emailId: string })[] = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `/api/leads/${leadId}/emails`) return Response.json(list);
    const sent = new RegExp(`^/api/leads/${leadId}/emails/([^/]+)/resend$`).exec(path);
    if (sent && init?.method === "POST" && resend) {
      const body = JSON.parse(String(init.body)) as Resend;
      presses.push({ ...body, emailId: sent[1] });
      const answer = resend(body, sent[1]);
      if (answer.ok) list.unshift(await answer.clone().json() as ClientEmail);
      return answer;
    }
    return Response.json({ error: { code: "NOT_FOUND", message: "Not found.", requestId: "a0000000-0000-4000-8000-00000000000f" } }, { status: 404 });
  });
  render(<TestAuth><MemoryRouter><ToastHost /><LeadEmailsSection leadId={leadId} onAddressSaved={onAddressSaved} /></MemoryRouter></TestAuth>);
  return presses;
}
const rows = () => screen.findAllByRole("listitem");
const refusal = (status: number, message: string) =>
  Response.json({ error: { code: "REFUSED", message, requestId: "a0000000-0000-4000-8000-00000000000f" } }, { status });

afterEach(() => dismissToast());

it("lists the emails newest first, each with what it was, who it went to, when, who sent it and its status", async () => {
  mount([email(), inquiry({ test: true })]);
  const [first, second] = await rows();
  expect(screen.getByRole("heading", { name: "Emails" })).toBeInTheDocument();
  expect(within(first).getByRole("button", { name: "Proposal sent · v3" })).toBeInTheDocument();
  expect(within(first).getByText(factLine("To maya@example.com · Dec 12, 2026, 3:04 PM · Sky Lee"))).toBeInTheDocument();
  expect(within(first).getByText("Delivered")).toHaveClass("status-pill--success");
  expect(within(first).queryByText("Test")).not.toBeInTheDocument();
  // Nobody started the acknowledgment, and it went out in test mode.
  expect(within(second).getByRole("button", { name: "We got your inquiry" })).toBeInTheDocument();
  expect(within(second).getByText(factLine("To maya@example.com · Dec 10, 2026, 9:15 AM · Automatic"))).toBeInTheDocument();
  expect(within(second).getByText("Sent")).toHaveClass("status-pill--info");
  expect(within(second).getByText("Test")).toBeInTheDocument();
});

it("gives every status its word and an icon, and leaves out the address the viewer may not see", async () => {
  mount([
    email({ status: "queued", to: "" }),
    email({ id: ids.bounced, status: "bounced", reason: "Address not found" }),
    email({ id: ids.failed, status: "failed", reason: "The sending service refused it" }),
    email({ id: ids.inquiry, status: "complained", reason: "Marked as spam" }),
  ]);
  const items = await rows();
  expect(within(items[0]).getByText(factLine("Dec 12, 2026, 3:04 PM · Sky Lee"))).toBeInTheDocument();
  const tags = items.map((item) => item.querySelector(".status-pill")!);
  expect(tags.map((tag) => tag.textContent)).toEqual(["Queued", "Bounced", "Failed", "Complained"]);
  expect(tags.map((tag) => tag.className.match(/status-pill--(\w+)/)?.[1])).toEqual(["neutral", "error", "error", "error"]);
  for (const tag of tags) expect(tag.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
});

it("opens a row to the subject and the message as sent, and folds it again", async () => {
  const user = userEvent.setup();
  mount([email()]);
  const [row] = await rows();
  const open = within(row).getByRole("button", { name: "Proposal sent · v3" });
  expect(open).toHaveAttribute("aria-expanded", "false");
  expect(within(row).queryByText("Your proposal from Harbor Catering")).not.toBeInTheDocument();
  await user.click(open);
  expect(open).toHaveAttribute("aria-expanded", "true");
  expect(within(row).getByText("Subject")).toBeInTheDocument();
  expect(within(row).getByText("Your proposal from Harbor Catering")).toBeInTheDocument();
  // The message keeps its line breaks.
  const message = row.querySelector(".lead-email-body")!;
  expect(message.textContent).toBe("Hello Maya,\n\nYour proposal is attached.");
  // An email that arrived has no reason to show.
  expect(row.querySelector(".lead-email-reason")).toBeNull();
  // Reading the message doesn't fold the row; the row's own line does.
  await user.click(message);
  expect(open).toHaveAttribute("aria-expanded", "true");
  await user.click(within(row).getByText(/^To maya@example\.com/));
  expect(open).toHaveAttribute("aria-expanded", "false");
});

it("shows why an email bounced, failed or was complained about once its row is open", async () => {
  const user = userEvent.setup();
  mount([
    bounced(),
    email({ id: ids.failed, status: "failed", reason: "The sending service refused it" }),
    email({ id: ids.inquiry, status: "complained", reason: "Marked as spam" }),
  ]);
  const items = await rows();
  expect(screen.queryByText(/address not found/i)).not.toBeInTheDocument();
  for (const item of items) await user.click(within(item).getByRole("button", { name: "Proposal sent · v3" }));
  expect(within(items[0]).getByText("Bounced: address not found")).toBeInTheDocument();
  expect(within(items[1]).getByText("Failed: the sending service refused it")).toBeInTheDocument();
  expect(within(items[2]).getByText("Complained: marked as spam")).toBeInTheDocument();
});

it("offers Fix and Resend on a bounced or failed row only, and only to someone who may resend", async () => {
  mount([
    bounced(),
    email({ id: ids.failed, status: "failed", reason: "The sending service refused it" }),
    email({ id: ids.proposal, status: "delivered" }),
    email({ id: ids.inquiry, status: "complained", reason: "Marked as spam" }),
    email({ id: ids.resent, status: "bounced", reason: "Address not found", canResend: false }),
  ]);
  const items = await rows();
  expect(items.map((item) => within(item).queryByRole("button", { name: "Fix and Resend" }) !== null)).toEqual([true, true, false, false, false]);
});

it("blocks Resend while the address is invalid, with a message under the field", async () => {
  const user = userEvent.setup();
  const presses = mount([bounced()], () => Response.json(email({ id: ids.resent })));
  await user.click(within((await rows())[0]).getByRole("button", { name: "Fix and Resend" }));
  const dialog = within(screen.getByRole("dialog", { name: "Fix and Resend" }));
  const address = dialog.getByLabelText("Email Address");
  // The address the email went to, to correct.
  expect(address).toHaveValue("maya@exmaple.com");
  expect(dialog.getByRole("checkbox", { name: "Save This Address to the Client" })).not.toBeChecked();
  await user.clear(address);
  await user.type(address, "maya at example");
  // Nothing is marked wrong before the first press.
  expect(dialog.queryByText("Enter a valid email address.")).not.toBeInTheDocument();
  await user.click(dialog.getByRole("button", { name: "Resend" }));
  expect(dialog.getByText("Enter a valid email address.")).toBeInTheDocument();
  expect(address).toHaveAttribute("aria-invalid", "true");
  await user.clear(address);
  expect(dialog.getByText("Enter an email address.")).toBeInTheDocument();
  await user.click(dialog.getByRole("button", { name: "Resend" }));
  expect(presses).toEqual([]);
  expect(screen.getByRole("dialog", { name: "Fix and Resend" })).toBeInTheDocument();
  // Cancel closes it and sends nothing.
  await user.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(presses).toEqual([]);
});

it("resends to the corrected address: the new email is on top, the old one stays, and a toast confirms", async () => {
  const user = userEvent.setup();
  const saved = vi.fn();
  const presses = mount([bounced(), inquiry()], (body) =>
    Response.json(email({ id: ids.resent, to: body.to, status: "sent", resendOfId: ids.bounced, createdAt: "2026-12-12T21:00:00.000Z" }), { status: 201 }), saved);
  await user.click(within((await rows())[0]).getByRole("button", { name: "Fix and Resend" }));
  const dialog = within(screen.getByRole("dialog", { name: "Fix and Resend" }));
  const address = dialog.getByLabelText("Email Address");
  await user.clear(address);
  await user.type(address, "maya@example.com");
  await user.click(dialog.getByRole("button", { name: "Resend" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(presses).toEqual([{ emailId: ids.bounced, to: "maya@example.com", saveToClient: false, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
  const items = await rows();
  expect(items).toHaveLength(3);
  expect(within(items[0]).getByText(factLine("To maya@example.com · Dec 12, 2026, 4:00 PM · Sky Lee"))).toBeInTheDocument();
  expect(within(items[0]).getByText("Sent")).toBeInTheDocument();
  expect(within(items[0]).queryByRole("button", { name: "Fix and Resend" })).not.toBeInTheDocument();
  // The email that bounced is as it was.
  expect(within(items[1]).getByText("Bounced")).toBeInTheDocument();
  expect(within(items[1]).getByText(/^To maya@exmaple\.com/)).toBeInTheDocument();
  expect(currentToast()).toMatchObject({ check: true, text: "maya@example.com" });
  // The address was not saved to the client.
  expect(saved).not.toHaveBeenCalled();
});

it("saves the corrected address to the client when asked, with a new request id for each press", async () => {
  const user = userEvent.setup();
  const saved = vi.fn();
  let refuse = true;
  const presses = mount([bounced()], (body) => {
    if (refuse) return refusal(409, "This address is blocked: an earlier email to it bounced.");
    return Response.json(email({ id: ids.resent, to: body.to, status: "queued", resendOfId: ids.bounced }), { status: 201 });
  }, saved);
  await user.click(within((await rows())[0]).getByRole("button", { name: "Fix and Resend" }));
  const dialog = within(screen.getByRole("dialog", { name: "Fix and Resend" }));
  await user.click(dialog.getByRole("checkbox", { name: "Save This Address to the Client" }));
  await user.click(dialog.getByRole("button", { name: "Resend" }));
  // A refusal stays in the dialog, which stays open.
  expect(await dialog.findByRole("alert")).toHaveTextContent("This address is blocked: an earlier email to it bounced.");
  expect(saved).not.toHaveBeenCalled();
  refuse = false;
  const address = dialog.getByLabelText("Email Address");
  await user.clear(address);
  await user.type(address, "  maya.ortiz@example.com ");
  expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
  await user.click(dialog.getByRole("button", { name: "Resend" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(presses.map(({ to, saveToClient }) => ({ to, saveToClient }))).toEqual([
    { to: "maya@exmaple.com", saveToClient: true },
    { to: "maya.ortiz@example.com", saveToClient: true },
  ]);
  expect(presses[0].requestId).not.toBe(presses[1].requestId);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(within((await rows())[0]).getByText("Queued")).toBeInTheDocument();
});

it("shows an address the server refuses under the field", async () => {
  const user = userEvent.setup();
  mount([bounced()], () => refusal(400, "Enter a valid email address."));
  await user.click(within((await rows())[0]).getByRole("button", { name: "Fix and Resend" }));
  const dialog = within(screen.getByRole("dialog", { name: "Fix and Resend" }));
  await user.click(dialog.getByRole("button", { name: "Resend" }));
  const message = await dialog.findByText(/^Enter a valid email address\. Reference:/);
  expect(message).toHaveClass("add-field__error");
  expect(dialog.getByLabelText("Email Address")).toHaveAccessibleDescription(/^Enter a valid email address\./);
  expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
});

it("shows an automatic email that was not sent as a quiet row with its reason", async () => {
  mount([inquiry({ status: "skipped", reason: "No email address", to: "", subject: "", body: "" })]);
  const [row] = await rows();
  expect(within(row).getByText("We got your inquiry")).toBeInTheDocument();
  expect(within(row).getByText(factLine("Not sent: no email address · Dec 10, 2026, 9:15 AM · Automatic"))).toBeInTheDocument();
  // No status tag, nothing to open and nothing to resend.
  expect(row).toHaveClass("lead-email--quiet");
  expect(row.querySelector(".status-pill")).toBeNull();
  expect(within(row).queryByRole("button")).not.toBeInTheDocument();
});

it("says so when no email was sent yet", async () => {
  mount([]);
  expect(await screen.findByText("No emails sent yet.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Emails" })).toBeInTheDocument();
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
});

it("is read again when a delivery report or a send arrives, so a status changes without a reload", () => {
  for (const path of ["/api/ingest/email-events", `/api/leads/${leadId}/emails/${ids.bounced}/resend`, "/api/proposals/p1/send"])
    expect(affectedBy(["lead-emails", leadId], routeAreas(path)), path).toBe(true);
  // A change elsewhere leaves the card as it is.
  expect(affectedBy(["lead-emails", leadId], ["inventory"])).toBe(false);
});
