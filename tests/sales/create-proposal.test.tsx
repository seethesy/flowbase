import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { CreateProposalDialog } from "../../src/features/sales/create-proposal";
import { TestAuth } from "../auth-provider";
import { choose } from "../dropdown-helpers";

// The Create Proposal dialog: what each start asks for and sends, the ones that
// can't be used, and an import tried again after a failure.
const uuid = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const leadId = uuid(1);
const made = uuid(2);
const templates = [{ id: uuid(10), name: "House proposal", group: "default" }, { id: uuid(11), name: "Weddings", group: "company" }];
const choice = (n: number, title: string, extra: Record<string, unknown> = {}) =>
  ({ id: uuid(n), title, lead: { id: leadId, name: "Harbor supper" }, client: "Juniper Example", totalCents: 1_840_000, refusal: null, ...extra });
const detail = {
  id: made, leadId, eventId: null, clientId: null, title: "Harbor supper", assignedSalesperson: null, leadStatus: "pitching", currentVersion: null,
  totalCents: null, unfinished: false, canDelete: true, active: true, createdAt: "2026-10-21T10:00:00.000Z", updatedAt: "2026-10-21T10:00:00.000Z",
  pricing: null, currentGenerated: false, sentAt: null, sentMethod: null, changeLog: [], versions: [], history: [], urlsExpireAt: null,
};
type Api = { templates?: unknown[]; own?: unknown[]; found?: unknown[]; any?: boolean; create?: () => Response; upload?: () => Response };
let creates: Record<string, unknown>[];
let imports: number;
beforeEach(() => { queryClient.clear(); creates = []; imports = 0; });

// The new proposal's page, with what the dialog tells it was left out.
function ProposalStub() {
  const { retired } = useLocation().state as { retired: string[] };
  return <><p>The proposal's page</p>{retired.length > 0 && <p>Without {retired.join(", ")}</p>}</>;
}

function mount(api: Api = {}) {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === "/api/proposals/templates") return Response.json(api.templates ?? templates);
    if (path.startsWith("/api/proposals/copy-choices"))
      return Response.json({ lead: api.own ?? [], found: path.includes("q=") ? api.found ?? [] : [], any: api.any ?? true });
    if (path === "/api/proposals/imports") {
      imports += 1;
      return Response.json({ importId: uuid(20), upload: { url: "https://files.example/put", headers: { "Content-Type": "application/pdf" } }, expiresAt: "2026-10-21T10:00:00.000Z" }, { status: 201 });
    }
    if (path === "https://files.example/put") return (api.upload ?? (() => new Response(null, { status: 200 })))();
    if (path === "/api/proposals" && init?.method === "POST") {
      creates.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return (api.create ?? (() => Response.json(detail, { status: 201 })))();
    }
    return Response.json([]);
  });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={createMemoryRouter([
      { path: "/", element: <CreateProposalDialog leadId={leadId} title="Harbor supper" onClose={onClose} /> },
      { path: "/proposals/:id", element: <ProposalStub /> },
    ])} /></TestAuth></QueryClientProvider>,
  );
  return onClose;
}
const start = (name: RegExp) => screen.getByRole("radio", { name });
const submit = () => userEvent.click(screen.getByRole("button", { name: "Create Proposal" }));
const pdf = (name = "Outside.pdf") => new File(["%PDF"], name, { type: "application/pdf" });

it("starts from scratch with the title filled in, and opens the new proposal", async () => {
  mount();
  expect(start(/^From Scratch/)).toHaveAttribute("aria-checked", "true");
  expect(screen.getAllByRole("radio").map((radio) => radio.querySelector("strong")?.textContent))
    .toEqual(["From Scratch", "From a Template", "Copy of a Proposal", "Import a File"]);
  expect(screen.getByLabelText("Title")).toHaveValue("Harbor supper");
  await submit();
  expect(await screen.findByText("The proposal's page")).toBeInTheDocument();
  expect(creates).toEqual([{ leadId, title: "Harbor supper", start: { from: "scratch" } }]);
});

it("needs a title", async () => {
  mount();
  await userEvent.clear(screen.getByLabelText("Title"));
  await submit();
  expect(screen.getByText("Give the proposal a title.")).toBeInTheDocument();
  expect(creates).toEqual([]);
});

it("starts from the default template, or the one picked", async () => {
  mount();
  await userEvent.click(start(/^From a Template/));
  expect(await screen.findByLabelText("Template")).toHaveTextContent("House proposal");
  await choose(userEvent.setup(), screen.getByLabelText("Template"), "Weddings");
  await submit();
  await waitFor(() => expect(creates).toMatchObject([{ start: { from: "template", templateId: uuid(11) } }]));
});

it("tells the new proposal's page what a copy was made without", async () => {
  mount({ own: [choice(31, "Stations menu")], create: () => Response.json({ ...detail, retired: ["Synthetic arch"] }, { status: 201 }) });
  await userEvent.click(start(/^Copy of a Proposal/));
  expect(await screen.findByRole("radio", { name: "Stations menu" })).toBeChecked();
  await submit();
  expect(await screen.findByText("Without Synthetic arch")).toBeInTheDocument();
});

it("copies this lead's own, or one found by its client", async () => {
  mount({
    own: [choice(30, "Uploaded menu", { refusal: "file", totalCents: null }), choice(31, "Stations menu"), choice(32, "Buffet menu")],
    found: [choice(33, "Garden menu", { lead: { id: uuid(3), name: "Garden lunch" }, client: "Willow Example", totalCents: 900_000 })],
  });
  await userEvent.click(start(/^Copy of a Proposal/));
  // The first that can be copied is picked.
  expect(await screen.findByRole("radio", { name: "Stations menu" })).toBeChecked();
  const own = screen.getByRole("list", { name: "Proposals to copy" });
  expect(own).toHaveTextContent("Stations menuThis lead · $18,400.00");
  expect(within(own).getByRole("radio", { name: "Uploaded menu" })).toBeDisabled();
  expect(own).toHaveTextContent("An uploaded file, which can't be copied");
  await userEvent.type(screen.getByRole("searchbox"), "willow");
  await userEvent.click(await screen.findByRole("radio", { name: "Garden menu" }));
  expect(screen.getByRole("list", { name: "Proposals found" })).toHaveTextContent("Garden menuWillow Example · Garden lunch · $9,000.00");
  // It stays in sight after the search is cleared.
  await userEvent.clear(screen.getByRole("searchbox"));
  await waitFor(() => expect(screen.queryByRole("list", { name: "Proposals found" })).toBeNull());
  expect(screen.getByRole("radio", { name: "Garden menu" })).toBeChecked();
  await submit();
  await waitFor(() => expect(creates).toMatchObject([{ start: { from: "copy", proposalId: uuid(33) } }]));
});

it("dims the starts that can't be used and says why", async () => {
  mount({ templates: [], any: false });
  await waitFor(() => expect(start(/^From a Template/)).toBeDisabled());
  expect(start(/^From a Template/)).toHaveTextContent("No proposal template is set up yet.");
  await waitFor(() => expect(start(/^Copy of a Proposal/)).toBeDisabled());
  expect(start(/^Copy of a Proposal/)).toHaveTextContent("There is no proposal to copy yet.");
  // Arrow keys pass over them.
  start(/^From Scratch/).focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(start(/^Import a File/)).toHaveAttribute("aria-checked", "true");
});

it("keeps a failed import open with the reason, and tries again with the same file", async () => {
  let failing = true;
  const onClose = mount({
    create: () => (failing
      ? Response.json({ error: { code: "INTERNAL_ERROR", message: "Something went wrong.", requestId: uuid(9) } }, { status: 500 })
      : Response.json(detail, { status: 201 })),
  });
  await userEvent.click(start(/^Import a File/));
  await submit();
  expect(screen.getByText("Choose a PDF or Word file.")).toBeInTheDocument();
  await userEvent.upload(screen.getByLabelText("Proposal file"), pdf());
  await submit();
  expect(await screen.findByText(/Something went wrong\./)).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
  failing = false;
  await submit();
  expect(await screen.findByText("The proposal's page")).toBeInTheDocument();
  // One upload; both tries name it, so the server makes one proposal of it.
  expect(imports).toBe(1);
  expect(creates.map((body) => body.start)).toEqual([{ from: "import", importId: uuid(20) }, { from: "import", importId: uuid(20) }]);
});

it("makes nothing when the file doesn't reach storage", async () => {
  mount({ upload: () => new Response(null, { status: 500 }) });
  await userEvent.click(start(/^Import a File/));
  await userEvent.upload(screen.getByLabelText("Proposal file"), pdf());
  await submit();
  expect(await screen.findByText(/The upload failed/)).toBeInTheDocument();
  expect(creates).toEqual([]);
});
