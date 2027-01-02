import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { setupStatusLine, type AutomatedEmails, type ClientEmailSetup } from "../../shared/client-emails";
import { queryClient } from "../../src/app/queryClient";
import { dismissToast, ToastHost } from "../../src/components/shared/toast";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";

// Company Settings › Company › Templates › Automated Emails: how sending is set up, a
// card per email the app sends by itself with its switches, and Send Me a Test.
// The preview's font files aren't needed to draw the Templates sub-tab.
vi.mock("../../src/features/documents/render/fonts", () => ({ browserFonts: async () => new Uint8Array(), PREVIEW_FAMILY: "Preview", previewFontFaces: "" }));
const { AutomatedEmailsPage } = await import("../../src/features/settings/tabs/automated-emails");
const { TemplatesTab } = await import("../../src/features/settings/tabs/templates");

const inquiryTemplate = "c0000000-0000-4000-8000-000000000001";
const proposalTemplate = "c0000000-0000-4000-8000-000000000002";
const testMode: ClientEmailSetup = { state: "test", from: "hello@example.com", copyTo: "inbox@example.com" };
const emails = (setup: ClientEmailSetup = testMode): AutomatedEmails => ({
  setup,
  inquiryReceived: {
    enabled: true,
    template: { id: inquiryTemplate, name: "We got your inquiry" },
    sources: [
      { key: "website", label: "Website Form", enabled: true },
      { key: "thumbtack", label: "Thumbtack", enabled: false },
      { key: "bark", label: "Bark", enabled: false },
    ],
  },
  proposalDelivery: { enabled: true, template: { id: proposalTemplate, name: "Proposal sent" } },
});
const refusal = (message: string, status = 409) =>
  Response.json({ error: { code: "CONFLICT", message, requestId: "a0000000-0000-4000-8000-00000000000f" } }, { status });

type Api = {
  setup?: ClientEmailSetup;
  save?: (patch: Record<string, unknown>) => Response | Promise<Response>;
  test?: (kind: string) => Response;
};
let asked: { method: string; path: string; body: unknown }[] = [];
beforeEach(() => { asked = []; queryClient.clear(); dismissToast(); });

function serve(api: Api) {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path.startsWith("/api/automated-emails")) asked.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (path === "/api/automated-emails" && method === "GET") return Response.json(emails(api.setup));
    if (path === "/api/automated-emails" && method === "PUT" && api.save) return api.save(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const test = /^\/api\/automated-emails\/(\w+)\/test$/.exec(path);
    if (test && method === "POST" && api.test) return api.test(test[1]);
    if (path.startsWith("/api/layout/")) return Response.json(null);
    if (path === "/api/layout-palette") return Response.json({ palette: null });
    return Response.json([]);
  });
}
function mount(api: Api = {}) {
  serve(api);
  render(
    <QueryClientProvider client={queryClient}><TestAuth><MemoryRouter>
      <ToastHost /><AutomatedEmailsPage />
    </MemoryRouter></TestAuth></QueryClientProvider>,
  );
}
const card = async (name: string) => within((await screen.findByRole("heading", { name, level: 2 })).closest("section")!);
const saves = () => asked.filter((one) => one.method === "PUT");

describe("the status line", () => {
  it.each<ClientEmailSetup>([
    { state: "live", from: "hello@example.com", copyTo: "inbox@example.com" },
    testMode,
    { state: "not_set_up", from: "", copyTo: "" },
  ])("says how sending is set up: $state", async (setup) => {
    mount({ setup });
    const line = await screen.findByText(factLine(setupStatusLine(setup)));
    expect(line.closest("[data-setup]")).toHaveAttribute("data-setup", setup.state);
  });

  it("reads as the three states are worded", () => {
    expect(setupStatusLine({ state: "live", from: "hello@example.com", copyTo: "inbox@example.com" })).toBe("Sending from hello@example.com · copies to inbox@example.com");
    expect(setupStatusLine(testMode)).toBe("Test mode: emails go only to the shared inbox");
    expect(setupStatusLine({ state: "not_set_up", from: "", copyTo: "" })).toBe("Not set up yet");
  });

  it("while not set up, says nothing is sent, links the setup steps and keeps the switches", async () => {
    mount({ setup: { state: "not_set_up", from: "", copyTo: "" } });
    expect(await screen.findByText("Nothing is sent until client email is set up. You can still change the switches.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Client Email Setup" })).toHaveAttribute("href", expect.stringMatching(/docs\/features\/notifications\.md#client-email-setup$/));
    for (const name of ["Send Inquiry Received Emails", "Website Form", "Send Proposal Delivery Emails"])
      expect(screen.getByRole("switch", { name })).toBeEnabled();
    // A test can't be sent, and the button says why.
    for (const button of screen.getAllByRole("button", { name: "Send Me a Test" })) {
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription("Set up client email to send a test.");
    }
  });

  it("links no setup steps once sending is set up", async () => {
    mount();
    await screen.findByText(setupStatusLine(testMode));
    expect(screen.queryByRole("link", { name: "Client Email Setup" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Nothing is sent/)).not.toBeInTheDocument();
  });
});

describe("the cards", () => {
  it("show each email's switch, when it is sent, its template and its sources", async () => {
    mount();
    const inquiry = await card("Inquiry Received");
    expect(inquiry.getByRole("switch", { name: "Send Inquiry Received Emails" })).toBeChecked();
    expect(inquiry.getByText("Sent once when a new inquiry arrives from an allowed source with an email address.")).toBeInTheDocument();
    expect(inquiry.getByRole("link", { name: "We got your inquiry" })).toHaveAttribute("href", `/company-settings/company?tab=templates&email-template=${inquiryTemplate}`);
    const sources = within(inquiry.getByRole("group", { name: "Sources" }));
    expect(sources.getAllByRole("switch").map((one) => [one.closest("label")!.textContent, (one as HTMLInputElement).checked]))
      .toEqual([["Website Form", true], ["Thumbtack", false], ["Bark", false]]);
    expect(inquiry.getByRole("button", { name: "Send Me a Test" })).toBeEnabled();

    const proposal = await card("Proposal Delivery");
    expect(proposal.getByRole("switch", { name: "Send Proposal Delivery Emails" })).toBeChecked();
    expect(proposal.getByText("Sent only when a salesperson presses Send Proposal.")).toBeInTheDocument();
    expect(proposal.getByRole("link", { name: "Proposal sent" })).toHaveAttribute("href", `/company-settings/company?tab=templates&email-template=${proposalTemplate}`);
    expect(proposal.queryByRole("group", { name: "Sources" })).not.toBeInTheDocument();
    expect(proposal.getByRole("button", { name: "Send Me a Test" })).toBeEnabled();
  });
});

describe("a switch", () => {
  it("saves at once, shows its new state before the server answers and then says Saved", async () => {
    const user = userEvent.setup();
    let answer!: (response: Response) => void;
    const waiting = new Promise<Response>((resolve) => { answer = resolve; });
    mount({ save: () => waiting });
    const thumbtack = await screen.findByRole("switch", { name: "Thumbtack" });
    await user.click(thumbtack);
    // Only the switch pressed is sent, and it reads on while the save runs.
    await waitFor(() => expect(saves().map((one) => one.body)).toEqual([{ inquiryReceived: { sources: { thumbtack: true } } }]));
    expect(thumbtack).toBeChecked();
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    const saved = emails();
    saved.inquiryReceived.sources[1].enabled = true;
    answer(Response.json(saved));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Thumbtack" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Website Form" })).toBeChecked();
  });

  it("sends each email's own switch", async () => {
    const user = userEvent.setup();
    mount({
      save: (patch) => {
        const next = emails();
        if ("proposalDelivery" in patch) next.proposalDelivery.enabled = false;
        else next.inquiryReceived.enabled = false;
        return Response.json(next);
      },
    });
    await user.click(await screen.findByRole("switch", { name: "Send Proposal Delivery Emails" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Send Proposal Delivery Emails" })).not.toBeChecked());
    await screen.findByText("Saved");
    await user.click(screen.getByRole("switch", { name: "Send Inquiry Received Emails" }));
    await waitFor(() => expect(saves().map((one) => one.body)).toEqual([{ proposalDelivery: { enabled: false } }, { inquiryReceived: { enabled: false } }]));
  });

  it("goes back and says why when the save is refused", async () => {
    const user = userEvent.setup();
    mount({ save: () => refusal("You can't change automated emails.", 403) });
    await user.click(await screen.findByRole("switch", { name: "Thumbtack" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You can't change automated emails.");
    await waitFor(() => expect(screen.getByRole("switch", { name: "Thumbtack" })).not.toBeChecked());
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });
});

describe("Send Me a Test", () => {
  it("says where the test went", async () => {
    const user = userEvent.setup();
    mount({ test: () => Response.json({ to: "test@example.com" }) });
    const inquiry = await card("Inquiry Received");
    await user.click(inquiry.getByRole("button", { name: "Send Me a Test" }));
    expect(await inquiry.findByText("Test sent to test@example.com")).toBeInTheDocument();
    expect(asked.filter((one) => one.method === "POST").map((one) => one.path)).toEqual(["/api/automated-emails/inquiry_received/test"]);
    // The other card's test is its own.
    const proposal = await card("Proposal Delivery");
    expect(proposal.queryByText(/Test sent to/)).not.toBeInTheDocument();
    await user.click(proposal.getByRole("button", { name: "Send Me a Test" }));
    expect(await proposal.findByText("Test sent to test@example.com")).toBeInTheDocument();
    expect(asked.filter((one) => one.method === "POST").map((one) => one.path)).toEqual([
      "/api/automated-emails/inquiry_received/test", "/api/automated-emails/proposal_sent/test",
    ]);
  });

  it("shows the server's message when the test can't be sent", async () => {
    const user = userEvent.setup();
    mount({ test: () => refusal("Client email isn't set up yet.") });
    const inquiry = await card("Inquiry Received");
    await user.click(inquiry.getByRole("button", { name: "Send Me a Test" }));
    expect(await inquiry.findByRole("alert")).toHaveTextContent("Client email isn't set up yet.");
    expect(inquiry.queryByText(/Test sent to/)).not.toBeInTheDocument();
    expect(inquiry.getByRole("button", { name: "Send Me a Test" })).toBeEnabled();
  });
});

describe("the Templates sections", () => {
  const open = (role: Role, at = "/company-settings/company?tab=templates") => {
    serve({});
    render(
      <QueryClientProvider client={queryClient}><TestAuth role={role}><MemoryRouter initialEntries={[at]}>
        <TemplatesTab />
      </MemoryRouter></TestAuth></QueryClientProvider>,
    );
  };
  const sections = () => screen.queryByRole("radiogroup", { name: "Template Pages" });

  it.each<Role>(["admin", "sales_manager"])("offer Automated Emails to %s", async (role) => {
    const user = userEvent.setup();
    open(role);
    const choices = within(sections()!).getAllByRole("radio");
    expect(choices.map((choice) => choice.textContent)).toEqual(["Templates", "Automated Emails"]);
    expect(choices[0]).toBeChecked();
    // The page's own content is the first section.
    expect(await screen.findByRole("heading", { name: "Email Templates" })).toBeInTheDocument();
    await user.click(choices[1]);
    expect(await screen.findByRole("heading", { name: "Inquiry Received" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Email Templates" })).not.toBeInTheDocument();
  });

  it("open on Automated Emails from its address", async () => {
    open("admin", "/company-settings/company?tab=templates&section=automated-emails");
    expect(await screen.findByRole("heading", { name: "Proposal Delivery" })).toBeInTheDocument();
    expect(within(sections()!).getByRole("radio", { name: "Automated Emails" })).toBeChecked();
  });

  it.each<Role>(["salesperson", "marketing"])("show %s no Automated Emails, by its address either", async (role) => {
    open(role, "/company-settings/company?tab=templates&section=automated-emails");
    expect(await screen.findByRole("heading", { name: "Email Templates" })).toBeInTheDocument();
    expect(sections()).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Automated Emails" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Inquiry Received" })).not.toBeInTheDocument();
    expect(asked).toEqual([]);
  });
});
