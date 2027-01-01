import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { baseProposalContent, type DocumentTemplate, type TemplateSummary } from "../../shared/document-template";
import type { EmailTemplate } from "../../shared/email-templates";
import { can as roleCan, type Action } from "../../shared/policy";
import { myTemplateLink, myTemplatesLink } from "../../shared/settings-tabs";

// Settings › My Templates: a person's own proposal and email templates, each
// card with the company's under them to copy, and the builder one opens in.
// Company settings › Templates keeps the company's and, for the Admin,
// everyone else's.
const me = "10800000-0000-4000-8000-000000000001";
const other = "10800000-0000-4000-8000-000000000002";
let role: Role = "salesperson";
vi.mock("../../src/app/permissions", () => ({
  usePermissions: () => {
    const actor = { userId: me, role };
    return { actor, can: (action: Action) => roleCan(actor, action) };
  },
}));
// The preview's font files aren't needed to draw the builder.
vi.mock("../../src/features/documents/render/fonts", () => ({ browserFonts: async () => new Uint8Array(), PREVIEW_FAMILY: "Preview", previewFontFaces: "" }));
const { queryClient } = await import("../../src/app/queryClient");
const { MyTemplates } = await import("../../src/features/settings/tabs/my-templates");
const { TemplatesTab } = await import("../../src/features/settings/tabs/templates");

const company = { id: "10800000-0000-4000-8000-0000000000c1", name: "Base default proposal" };
const summary = (change: Partial<TemplateSummary>): TemplateSummary => ({
  ...company, documentType: "proposal", isDefault: false, owner: null, styleFrom: null, eventTypeIds: [], liveNumber: 1, unpublished: false, ...change,
});
const own = (id: string, name: string, change: Partial<TemplateSummary> = {}) =>
  summary({ id, name, owner: { id: me, name: "Sam Seller" }, styleFrom: company, liveNumber: null, unpublished: true, ...change });
const email = (id: string, name: string, change: Partial<EmailTemplate> = {}): EmailTemplate => ({
  id, name, audience: "clients", subject: "Your event", body: { type: "doc", content: [{ type: "paragraph" }] } as EmailTemplate["body"],
  shared: false, ownerId: me, ownerName: "Sam Seller", group: "mine", canEdit: true, updatedAt: "2026-12-11T10:00:00.000Z", ...change,
});
const full = (one: TemplateSummary): DocumentTemplate => ({
  id: one.id, name: one.name, documentType: one.documentType, isDefault: one.isDefault, owner: one.owner, styleFrom: one.styleFrom,
  canEdit: true, draft: baseProposalContent(), unpublished: one.unpublished, liveVersion: null, versions: [], updatedAt: "2026-12-11T10:00:00.000Z", pictures: {},
});
const ids = { draft: "10800000-0000-4000-8000-0000000000d1", live: "10800000-0000-4000-8000-0000000000d2", made: "10800000-0000-4000-8000-0000000000d3",
  mail: "10800000-0000-4000-8000-0000000000e1", shared: "10800000-0000-4000-8000-0000000000e2", theirs: "10800000-0000-4000-8000-0000000000d4" };

// A small stand-in for the two template APIs.
let proposals: TemplateSummary[] = [];
let emails: EmailTemplate[] = [];
let sent: { method: string; path: string; body: unknown }[] = [];
function serve() {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as { name?: string } : undefined;
    if (method !== "GET") sent.push({ method, path, body });
    const [, , resource, id, action] = path.split("?")[0].split("/");
    if (resource === "document-templates") {
      if (method === "GET") return Response.json(id ? full(proposals.find((one) => one.id === id)!) : proposals);
      if (action === "archive") {
        proposals = proposals.filter((one) => one.id !== id);
        return new Response(null, { status: 204 });
      }
      const made = own(ids.made, body!.name!);
      proposals = [...proposals, made];
      return Response.json(full(made), { status: 201 });
    }
    if (resource === "email-templates") {
      if (method === "GET") return Response.json(emails);
      if (action === "archive") {
        emails = emails.filter((one) => one.id !== id);
        return new Response(null, { status: 204 });
      }
      const made = email(ids.made, body!.name!, body as Partial<EmailTemplate>);
      emails = [...emails, made];
      return Response.json(made, { status: 201 });
    }
    return Response.json({ error: { code: "NOT_FOUND", message: "Not here." } }, { status: 404 });
  });
}
beforeEach(() => {
  queryClient.clear();
  role = "salesperson";
  sent = [];
  proposals = [summary({ isDefault: true }), summary({ id: other, name: "Base default BEO", documentType: "beo" }),
    own(ids.draft, "Garden parties"), own(ids.live, "Weddings", { liveNumber: 3, unpublished: false })];
  emails = [email(ids.mail, "Checking in"),
    email(ids.shared, "Proposal sent", { shared: true, ownerId: null, ownerName: null, group: "company", canEdit: false })];
  serve();
});
afterEach(cleanup);

function open(path = myTemplatesLink, element = <MyTemplates />) {
  const router = createMemoryRouter([{ path: "/settings", element }, { path: "/company-settings/templates", element }], { initialEntries: [path] });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { address: () => router.state.location.pathname + router.state.location.search };
}
const row = (list: HTMLElement, name: string) => within(list).getByText(name).closest("li")!;
const confirmDelete = async () => fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));

describe("My Proposal Templates", () => {
  it("lists a person's own with their status, and the company's proposal templates to copy", async () => {
    open();
    const mine = await screen.findByRole("list", { name: "My Proposal Templates" });
    expect(within(mine).getAllByRole("listitem").map((item) => item.querySelector("strong")!.textContent)).toEqual(["Garden parties", "Weddings"]);
    expect(row(mine, "Garden parties").textContent).toContain("Draft");
    expect(row(mine, "Weddings").textContent).toContain("Live v3");
    expect(within(row(mine, "Weddings")).getByRole("link", { name: "Edit Weddings" }).getAttribute("href")).toBe(myTemplateLink(ids.live));
    const companys = screen.getByRole("list", { name: "Company Proposal Templates" });
    expect(within(companys).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Make My Copy of Base default proposal"]);
    expect(screen.getByText("Only you see and use these. Start from scratch or from a company template.")).toBeTruthy();
  });

  it("duplicates and deletes one here", async () => {
    open();
    const mine = await screen.findByRole("list", { name: "My Proposal Templates" });
    fireEvent.click(within(mine).getByRole("button", { name: "Duplicate Weddings" }));
    expect(await within(mine).findByText("Copy of Weddings")).toBeTruthy();
    expect(sent).toEqual([{ method: "POST", path: `/api/document-templates/${ids.live}/copy`, body: { name: "Copy of Weddings" } }]);
    fireEvent.click(within(mine).getByRole("button", { name: "Delete Garden parties" }));
    await confirmDelete();
    await waitFor(() => expect(within(mine).queryByText("Garden parties")).toBeNull());
    expect(sent.at(-1)!.path).toBe(`/api/document-templates/${ids.draft}/archive`);
  });

  it("Make My Copy opens the new draft in the builder, and closing it comes back", async () => {
    const { address } = open();
    fireEvent.click(await screen.findByRole("button", { name: "Make My Copy of Base default proposal" }));
    const name = await screen.findByRole("textbox", { name: "Template Name" }, { timeout: 5000 }) as HTMLInputElement;
    expect(name.value).toBe("Copy of Base default proposal");
    expect(address()).toBe(myTemplateLink(ids.made));
    expect(sent).toEqual([{ method: "POST", path: `/api/document-templates/${company.id}/copy`, body: { name: "Copy of Base default proposal" } }]);
    fireEvent.click(screen.getByRole("link", { name: "Back to My Templates" }));
    expect(address()).toBe(myTemplatesLink);
    expect(await within(await screen.findByRole("list", { name: "My Proposal Templates" })).findByText("Copy of Base default proposal")).toBeTruthy();
  });

  it("New Template takes a name and opens the builder", async () => {
    const { address } = open();
    fireEvent.click(await screen.findByRole("button", { name: "New Template" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name of Your Template" }), { target: { value: "Tastings" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(address()).toBe(myTemplateLink(ids.made)));
    expect(sent).toEqual([{ method: "POST", path: "/api/document-templates/mine", body: { name: "Tastings" } }]);
  });

  it("asks before closing the builder with unsaved changes, but not after deleting the template", async () => {
    const { address } = open(myTemplateLink(ids.draft));
    fireEvent.change(await screen.findByRole("textbox", { name: "Template Name" }, { timeout: 5000 }), { target: { value: "Garden lunches" } });
    fireEvent.click(screen.getByRole("link", { name: "Back to My Templates" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep Editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(address()).toBe(myTemplateLink(ids.draft));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await confirmDelete();
    await waitFor(() => expect(address()).toBe(myTemplatesLink));
    await act(async () => {});
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("My Email Templates", () => {
  it("edits, duplicates and deletes a person's own", async () => {
    open();
    const mine = () => screen.getByRole("list", { name: "My Email Templates" });
    await screen.findByRole("list", { name: "My Email Templates" });
    fireEvent.click(within(mine()).getByRole("button", { name: "Edit Checking in" }));
    const card = await screen.findByRole("dialog", { name: "Edit Email Template" });
    expect((within(card).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Checking in");
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(mine()).getByRole("button", { name: "Duplicate Checking in" }));
    expect(await within(mine()).findByText("Copy of Checking in")).toBeTruthy();
    expect(sent.at(-1)).toMatchObject({ method: "POST", path: "/api/email-templates", body: { name: "Copy of Checking in", shared: false, subject: "Your event" } });
    fireEvent.click(within(mine()).getByRole("button", { name: "Delete Checking in" }));
    await confirmDelete();
    await waitFor(() => expect(within(mine()).queryByText("Checking in")).toBeNull());
  });

  it("Make My Copy starts a personal one with the company's wording", async () => {
    open();
    const companys = await screen.findByRole("list", { name: "Company Email Templates" });
    expect(within(companys).queryByRole("button", { name: /^(Edit|Delete)/ })).toBeNull();
    fireEvent.click(within(companys).getByRole("button", { name: "Make My Copy of Proposal sent" }));
    const card = await screen.findByRole("dialog", { name: "New Email Template" });
    fireEvent.click(within(card).getByRole("button", { name: "Save Template" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ path: "/api/email-templates", body: { name: "Proposal sent", subject: "Your event", shared: false } });
  });

  it("starts a new one as the person's own, even for someone who keeps the company's", async () => {
    role = "sales_manager";
    open();
    fireEvent.click(await screen.findByRole("button", { name: "New Email Template" }));
    const card = await screen.findByRole("dialog", { name: "New Email Template" });
    expect((within(card).getByRole("checkbox", { name: "Shared With Everyone" }) as HTMLInputElement).checked).toBe(false);
  });
});

it("a role that can't write proposals has only My Email Templates", async () => {
  role = "marketing";
  open(myTemplateLink(ids.draft));
  expect(await screen.findByRole("heading", { name: "My Email Templates" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "My Proposal Templates" })).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).startsWith("/api/document-templates"))).toBe(false);
});

describe("Company settings › Templates", () => {
  it("shows the Admin the company's and other people's templates, none of their own", async () => {
    role = "admin";
    proposals = [...proposals, own(ids.theirs, "Kim's picnics", { owner: { id: other, name: "Kim Seller" } })];
    emails = [...emails, email(ids.theirs, "Kim's note", { ownerId: other, ownerName: "Kim Seller", group: "others", canEdit: false })];
    open("/company-settings/templates", <TemplatesTab />);
    const list = await screen.findByRole("region", { name: "Templates" });
    await waitFor(() => expect(list.textContent).toContain("Base default proposal"));
    const section = screen.getByRole("region", { name: "Email Templates" });
    expect(await within(section).findByText("Kim's note")).toBeTruthy();
    expect(within(section).getByText("Proposal sent")).toBeTruthy();
    expect(within(section).queryByText("Checking in")).toBeNull();
    expect(within(section).getByRole("link", { name: "Your own templates are in Settings › My Templates" }).getAttribute("href")).toBe(myTemplatesLink);
    // The list, whichever way it is drawn at this width.
    const picker = within(list).queryByRole("combobox", { name: "Template" });
    if (picker) fireEvent.click(picker);
    await waitFor(() => expect(document.body.textContent).toContain("Kim's picnics"));
    expect(document.body.textContent).not.toContain("Garden parties");
  });

  it("shows someone who keeps email templates the company's, without the document templates", async () => {
    role = "sales_manager";
    emails = emails.map((one) => (one.shared ? { ...one, canEdit: true } : one));
    open("/company-settings/templates", <TemplatesTab />);
    const section = screen.getByRole("region", { name: "Email Templates" });
    expect(await within(section).findByRole("button", { name: "Edit Proposal sent" })).toBeTruthy();
    expect(within(section).queryByText("Checking in")).toBeNull();
    expect(screen.queryByRole("region", { name: "Templates" })).toBeNull();
  });
});
