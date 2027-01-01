import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { proposalSendSchema, type ProposalSend } from "../../shared/client-emails";
import { proposalDetailSchema, type ProposalDetail } from "../../shared/proposals";
import { formatBusinessDate } from "../../shared/time";
import { queryClient } from "../../src/app/queryClient";
import { ToastHost, dismissToast } from "../../src/components/shared";
import { saveBlob } from "../../src/features/documents/export/download";
import { ProposalHistoryDialog } from "../../src/features/sales/proposal-history";
import { useProposalMore } from "../../src/features/sales/proposal-more";
import { SendProposalButton, SendProposalDialog } from "../../src/features/sales/proposal-send";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";

// Send Proposal: the proposal page's main button, its dialog, and how a version
// the app emailed reads in History. A download saves nothing in a test.
vi.mock("../../src/features/documents/export/download", async (original) => ({
  ...(await original<typeof import("../../src/features/documents/export/download")>()),
  saveBlob: vi.fn(),
}));

const id = "d0000000-0000-4000-8000-000000000958";
const versionId = "a0000000-0000-4000-8000-000000009583";
const uploadId = "b0000000-0000-4000-8000-000000009584";
const reference = "c0000000-0000-4000-8000-000000009585";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A day in a year gone by reads with its year; one in this year without.
const lastYear = "2025-12-12T15:00:00.000Z";
const now = new Date().toISOString();
const short = (value: string) => formatBusinessDate(value).replace(/, \d{4}$/, "");

const version = (sent: Partial<ProposalDetail["versions"][number]> = {}) => ({
  id: versionId, number: 3, docx: null,
  pdf: { fileName: "third.pdf", contentType: "application/pdf", size: 2048, url: "https://files.example/third.pdf" },
  uploadedBy: null, uploadedAt: now, sentAt: null, sentMethod: null, current: true, ...sent,
});
const detail = (over: Record<string, unknown> = {}): ProposalDetail => proposalDetailSchema.parse({
  id, leadId: "b0000000-0000-4000-8000-000000000001", eventId: null, clientId: null, title: "Sample gala proposal", leadStatus: "p_creation",
  active: true, currentVersion: 3, assignedSalesperson: null, unfinished: false, canDelete: false, createdAt: now, updatedAt: now,
  sentAt: null, sentMethod: null, urlsExpireAt: null, pricing: null, currentGenerated: false,
  versions: [version()], history: [], changeLog: [], ...over,
});
const sentDetail = () => detail({ leadStatus: "p_sent", sentAt: now, sentMethod: "app_email", versions: [version({ sentAt: now, sentMethod: "app_email" })] });
const opensWith = (over: Partial<ProposalSend> = {}): ProposalSend => proposalSendSchema.parse({
  setup: "live", enabled: true, version: { id: versionId, number: 3, savedAt: now, pdfStored: true },
  to: "dana.alder@example.com", subject: "Your proposal for the Sample gala", message: "Hi Dana,\n\nYour proposal for the Sample gala is attached.",
  templateName: "Proposal sent", ...over,
});
const email = (to: string) => ({
  id: "e0000000-0000-4000-8000-000000009586", kind: "proposal_sent", label: "Proposal sent · v3", to, subject: "Your proposal", body: "Hi Dana",
  status: "queued", reason: "", test: false, startedByName: "Test User", resendOfId: null, canResend: false, createdAt: now,
});
const refusal = (status: number, message: string) => Response.json({ error: { code: "REFUSED", message, requestId: reference } }, { status });

type Call = { method: string; path: string; body: Record<string, unknown> | null };
// The API as the dialog meets it: what it opens with, and what each write answers.
function api(open: ProposalSend, answer: (call: Call) => Response | Promise<Response> = (call) =>
  Response.json({ proposal: sentDetail(), email: email(String(call.body?.to)) })) {
  const calls: Call[] = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (method === "GET") return Response.json(path === `/api/proposals/${id}/send` ? open : []);
    const call = { method, path, body: typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null };
    calls.push(call);
    return answer(call);
  });
  return { calls, sends: () => calls.filter((call) => call.path === `/api/proposals/${id}/send`) };
}

function mount(props: Partial<Parameters<typeof SendProposalDialog>[0]> = {}) {
  const handlers = { onClose: vi.fn(), onSent: vi.fn(), pdf: vi.fn(async () => new Blob(["%PDF-1.7 sample"], { type: "application/pdf" })) };
  render(
    <QueryClientProvider client={queryClient}><TestAuth><MemoryRouter>
      <SendProposalDialog proposal={{ id, sentAt: null }} again={false} fileTitle="Sample gala" {...handlers} {...props} />
      <ToastHost />
    </MemoryRouter></TestAuth></QueryClientProvider>,
  );
  return handlers;
}
const dialog = () => screen.findByRole("dialog", { name: "Send Proposal" });
const sendButton = (box: HTMLElement) => within(box).getByRole("button", { name: /^Send/ });

beforeEach(() => dismissToast());

describe("the Send Proposal dialog", () => {
  it("opens with the version, PDF attached, the client's address and the template's subject and message", async () => {
    const { calls } = api(opensWith({ version: { id: versionId, number: 3, savedAt: lastYear, pdfStored: true } }));
    const { onClose } = mount();
    const box = await dialog();
    expect(await within(box).findByText(factLine("Version 3 · saved Dec 12, 2025"))).toBeInTheDocument();
    expect(within(box).getByText("PDF attached")).toBeInTheDocument();
    expect(within(box).getByLabelText("To")).toHaveValue("dana.alder@example.com");
    expect(within(box).getByLabelText("Subject")).toHaveValue("Your proposal for the Sample gala");
    expect(within(box).getByLabelText("Message")).toHaveValue("Hi Dana,\n\nYour proposal for the Sample gala is attached.");
    expect(within(box).getByText(/^Filled in from the company template Proposal sent\./)).toBeInTheDocument();
    expect(within(box).getByText("Sends once. The proposal is marked Sent.")).toBeInTheDocument();
    // Opening it, and leaving it, sends nothing.
    await userEvent.click(within(box).getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("blocks Send with a message under To while the address is missing or invalid", async () => {
    const user = userEvent.setup();
    const { calls } = api(opensWith());
    const { onSent, onClose } = mount();
    const box = await dialog();
    const to = await within(box).findByLabelText("To");
    await user.clear(to);
    await user.type(to, "dana.alder");
    await user.click(sendButton(box));
    expect(within(box).getByRole("alert")).toHaveTextContent("Enter a valid email address.");
    expect(to).toHaveAccessibleDescription("Enter a valid email address.");
    await user.clear(to);
    expect(within(box).getByRole("alert")).toHaveTextContent("Enter an email address.");
    await user.click(sendButton(box));
    expect(calls).toEqual([]);
    expect(onSent).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // A good address clears the message.
    await user.type(to, "dana.alder@example.com");
    expect(within(box).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("sends what was edited, once however often Send is pressed, then closes with a toast", async () => {
    const user = userEvent.setup();
    let release: (response: Response) => void = () => {};
    const { calls } = api(opensWith(), () => new Promise<Response>((answer) => { release = answer; }));
    const { onSent, onClose, pdf } = mount();
    const box = await dialog();
    const subject = await within(box).findByLabelText("Subject");
    await user.clear(subject);
    await user.type(subject, "Sample gala: your proposal");
    await user.clear(within(box).getByLabelText("Message"));
    await user.type(within(box).getByLabelText("Message"), "Dana, here it is.");
    await user.dblClick(sendButton(box));
    // While it sends, the button says so and takes no press.
    await waitFor(() => expect(sendButton(box)).toBeDisabled());
    expect(sendButton(box)).toHaveTextContent("Sending…");
    await user.click(sendButton(box));
    await user.type(subject, "{Enter}");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: "POST", path: `/api/proposals/${id}/send`,
      body: { versionId, to: "dana.alder@example.com", subject: "Sample gala: your proposal", message: "Dana, here it is.", again: false },
    });
    expect(calls[0].body?.requestId).toMatch(uuid);
    // The version's PDF is in storage, so none is made or uploaded.
    expect(calls[0].body).not.toHaveProperty("upload");
    expect(pdf).not.toHaveBeenCalled();
    release(Response.json({ proposal: sentDetail(), email: email("dana.alder@example.com") }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSent).toHaveBeenCalledWith(expect.objectContaining({ proposal: expect.objectContaining({ sentMethod: "app_email", leadStatus: "p_sent" }) }));
    // The toast, behind the dialog this test keeps open.
    expect(screen.getByText("Proposal sent to dana.alder@example.com")).toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });

  it("keeps the dialog open with the reason when the send is refused, and marks nothing", async () => {
    const user = userEvent.setup();
    const { sends } = api(opensWith(), () => refusal(409, "Today's limit for client emails is reached. Try again tomorrow."));
    const { onSent, onClose } = mount();
    const box = await dialog();
    await user.click(await within(box).findByRole("button", { name: "Send" }));
    expect(await within(box).findByRole("alert")).toHaveTextContent("Today's limit for client emails is reached. Try again tomorrow.");
    expect(onSent).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText(/^Proposal sent to/)).not.toBeInTheDocument();
    // What was typed stays, and Send can be pressed again: a new press, as nothing went out.
    expect(within(box).getByLabelText("To")).toHaveValue("dana.alder@example.com");
    await waitFor(() => expect(sendButton(box)).toBeEnabled());
    await user.click(sendButton(box));
    await waitFor(() => expect(sends()).toHaveLength(2));
    expect(sends()[1].body?.requestId).not.toBe(sends()[0].body?.requestId);
  });

  it("repeats the same press after a lost connection, so one email goes out", async () => {
    const user = userEvent.setup();
    let attempt = 0;
    const { sends } = api(opensWith(), (call) => {
      attempt += 1;
      if (attempt === 1) throw new TypeError("Failed to fetch");
      return Response.json({ proposal: sentDetail(), email: email(String(call.body?.to)) });
    });
    const { onClose } = mount();
    const box = await dialog();
    await user.click(await within(box).findByRole("button", { name: "Send" }));
    expect(await within(box).findByRole("alert")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(sendButton(box));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sends()).toHaveLength(2);
    expect(sends()[1].body?.requestId).toBe(sends()[0].body?.requestId);
  });

  it("uploads the PDF the browser made for a version with none in storage, then sends it", async () => {
    const user = userEvent.setup();
    const { calls } = api(opensWith({ version: { id: versionId, number: 3, savedAt: now, pdfStored: false } }), (call) =>
      call.path.endsWith("/send/pdf") ? Response.json({ uploadId, url: "https://storage.example/upload/third.pdf", headers: { "Content-Type": "application/pdf" } })
        : call.method === "PUT" ? new Response(null, { status: 200 })
        : Response.json({ proposal: sentDetail(), email: email(String(call.body?.to)) }));
    const { onClose, pdf } = mount({ again: true, proposal: { id, sentAt: lastYear } });
    const box = await dialog();
    expect(await within(box).findByText("This version was already sent on Dec 12, 2025. Sending it again emails the client another copy.")).toBeInTheDocument();
    await user.click(within(box).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(pdf).toHaveBeenCalledWith(versionId);
    const size = new Blob(["%PDF-1.7 sample"]).size;
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      `POST /api/proposals/${id}/send/pdf`, "PUT https://storage.example/upload/third.pdf", `POST /api/proposals/${id}/send`,
    ]);
    expect(calls[0].body).toEqual({ versionId, size });
    expect(calls[2].body).toMatchObject({ versionId, again: true, upload: { uploadId, size } });
  });

  it.each([
    ["not set up", opensWith({ setup: "not_set_up" }), "Client email is not set up yet."],
    ["switched off", opensWith({ enabled: false }), "Proposal emails are switched off in Company Settings."],
  ])("explains that client email is %s and offers the download, with no Send", async (_state, open, words) => {
    const user = userEvent.setup();
    const { calls } = api(open);
    const { pdf, onSent } = mount();
    const box = await dialog();
    expect(await within(box).findByText(words)).toBeInTheDocument();
    expect(within(box).getByText(factLine(`Version 3 · saved ${short(now)}`))).toBeInTheDocument();
    expect(within(box).queryByRole("button", { name: /^Send/ })).not.toBeInTheDocument();
    expect(within(box).queryByLabelText("To")).not.toBeInTheDocument();
    expect(within(box).queryByText("PDF attached")).not.toBeInTheDocument();
    await user.click(within(box).getByRole("button", { name: "Download PDF" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "Sample gala - Proposal v3.pdf"));
    expect(pdf).toHaveBeenCalledWith(versionId);
    // Nothing is sent or marked.
    expect(calls).toEqual([]);
    expect(onSent).not.toHaveBeenCalled();
  });

  it("says when the template left a field without a value", async () => {
    api(opensWith({ message: "Hi Dana,\n\nYour proposal for [Event Date] is attached." }));
    mount();
    expect(await within(await dialog()).findByText("The template had no value for [Event Date]. Type it in before you send.")).toBeInTheDocument();
  });
});

describe("the proposal page's Send Proposal button", () => {
  it("sends a saved version, and is off with the reason while there is none", async () => {
    const onSend = vi.fn();
    const { rerender } = render(<SendProposalButton proposal={{ sentAt: null, currentVersion: null }} onSend={onSend} />);
    const button = screen.getByRole("button", { name: "Send Proposal" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("Add a version before it can be sent");
    rerender(<SendProposalButton proposal={{ sentAt: null, currentVersion: 3 }} onSend={onSend} />);
    expect(screen.getByRole("button", { name: "Send Proposal" })).not.toHaveAttribute("title");
    await userEvent.click(screen.getByRole("button", { name: "Send Proposal" }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("reads Sent with the date once the current version went out", () => {
    render(<SendProposalButton proposal={{ sentAt: lastYear, currentVersion: 3 }} onSend={() => {}} />);
    expect(screen.getByTestId("proposal-sent")).toHaveTextContent("Sent Dec 12, 2025");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  // More's items as the page lists them.
  function More({ proposal }: { proposal: ProposalDetail }) {
    const items = useProposalMore()(proposal, { run: async () => true, onDeleted: () => {}, onSendAgain: () => {} }).items;
    return <ul>{items.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
  }
  const moreOf = (proposal: ProposalDetail, role?: "admin" | "kitchen_staff") => {
    const { unmount } = render(<MemoryRouter><TestAuth role={role}><More proposal={proposal} /></TestAuth></MemoryRouter>);
    const texts = screen.getAllByRole("listitem").map((item) => item.textContent);
    unmount();
    return texts;
  };

  it("moves into More as Send Again… once sent, for whoever writes proposals", () => {
    expect(moreOf(detail())).toEqual(["Upload New Version", "History"]);
    expect(moreOf(sentDetail())).toEqual(["Upload New Version", "Send Again…", "History"]);
    expect(moreOf(sentDetail(), "kitchen_staff")).toEqual(["History"]);
  });

  it("lists Compare Options for a lead's proposal with priced lines, and not for an event's", () => {
    const versions = [version({ structured: true })];
    expect(moreOf(detail({ versions }))).toEqual(["Upload New Version", "Compare Options", "History"]);
    expect(moreOf(detail({ versions, eventId: "e0000000-0000-4000-8000-000000000001" }))).toEqual(["Upload New Version", "History"]);
  });
});

it("History names a version the app emailed as sent by Email from the app", async () => {
  const sent = sentDetail();
  vi.mocked(fetch).mockImplementation(async (input) => (String(input) === `/api/proposals/${id}` ? Response.json(sent) : Response.json([])));
  render(<QueryClientProvider client={queryClient}><TestAuth><MemoryRouter><ProposalHistoryDialog proposal={sent} onClose={() => {}} /></MemoryRouter></TestAuth></QueryClientProvider>);
  const versions = await within(await screen.findByRole("dialog", { name: "History of Sample gala proposal" })).findByRole("list", { name: "Versions" });
  expect(within(versions).getByRole("listitem")).toHaveTextContent(`Sent ${formatBusinessDate(now)} by Email from the app`);
});
