import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { Action } from "../../shared/policy";
import { baseBeoContent, baseProposalContent, blockKindLabelFor, type DocumentTemplate } from "../../shared/document-template";

// Personal proposal templates: a copy of a company template is edited in the
// same builder, but its style follows the company template, so the builder
// shows no style controls for it.
let allowed = new Set<Action>();
vi.mock("../../src/app/permissions", () => ({
  usePermissions: () => ({
    actor: { userId: "81900000-0000-4000-8000-000000000001", role: "salesperson" },
    can: (action: Action) => allowed.has(action),
  }),
  Allowed: ({ action, children }: { action: Action; children: React.ReactNode }) => (allowed.has(action) ? children : null),
}));
// The preview's font files aren't needed to draw the builder.
vi.mock("../../src/features/documents/render/fonts", () => ({ browserFonts: async () => new Uint8Array(), PREVIEW_FAMILY: "Preview", previewFontFaces: "" }));
const { queryClient } = await import("../../src/app/queryClient");
const { TemplateBuilder } = await import("../../src/features/settings/tabs/templates");

const companyId = "81900000-0000-4000-8000-0000000000c1";
const copyId = "81900000-0000-4000-8000-0000000000c2";
const template = (change: Partial<DocumentTemplate>): DocumentTemplate => ({
  id: companyId,
  name: "Base default proposal",
  documentType: "proposal",
  isDefault: true,
  owner: null,
  styleFrom: null,
  canEdit: true,
  draft: baseProposalContent(),
  unpublished: false,
  liveVersion: null,
  versions: [],
  updatedAt: "2026-12-11T10:00:00.000Z",
  pictures: {},
  ...change,
});

beforeEach(() => queryClient.clear());

function mount(shown: DocumentTemplate) {
  vi.mocked(fetch).mockImplementation(async (input) => {
    if (String(input) === `/api/document-templates/${shown.id}`) return Response.json(shown);
    throw new Error(`Unexpected request ${String(input)}`);
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <TemplateBuilder id={shown.id} onChanged={() => {}} onRemoved={() => {}} onPromoted={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("hides the style controls for a personal copy and says whose style it follows", async () => {
  allowed = new Set(["proposals.write"]);
  mount(template({ id: copyId, name: "Sam's proposal", isDefault: false, owner: { id: "81900000-0000-4000-8000-000000000001", name: "Sam Seller" }, styleFrom: { id: companyId, name: "Base default proposal" } }));
  expect(await screen.findByText("Style follows Base default proposal")).toBeTruthy();
  expect(screen.queryByText("Body Font")).toBeNull();
  expect(screen.queryByRole("button", { name: /Make Default/ })).toBeNull();
  // The owner still saves, publishes and deletes it.
  expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Delete/ })).toBeTruthy();
});

it("keeps the style controls on a company template", async () => {
  allowed = new Set(["settings.manage", "proposals.write"]);
  mount(template({}));
  await screen.findByRole("button", { name: "Publish" });
  expect(screen.queryByText(/Style follows/)).toBeNull();
  expect(screen.getByText("Body Font")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Make Default/ })).toBeTruthy();
});

// A block's kind is named for the template's document: a BEO's
// priced blocks are "Section from the event", named for the part they show;
// a proposal's stay "Priced section". Blocks and Style are tabs.
it("names a BEO template's priced blocks Section from the event, by the part they show", async () => {
  allowed = new Set(["settings.manage", "proposals.write"]);
  mount(template({ name: "Base default BEO", documentType: "beo", draft: baseBeoContent() }));
  await screen.findByRole("button", { name: "Publish" });
  for (const part of ["Food", "Drinks", "Staff", "Setup and Decor List", "Pull List", "Layout"])
    expect(screen.getByRole("listitem", { name: new RegExp(`^${part.replace("/", "\\/")}, Section from the event, block`) })).toBeTruthy();
  expect(screen.queryByText("Priced section")).toBeNull();
  expect(screen.queryByRole("listitem", { name: /Priced section/ })).toBeNull();
});

it("keeps Priced section on a proposal template's priced blocks", async () => {
  allowed = new Set(["settings.manage", "proposals.write"]);
  mount(template({}));
  await screen.findByRole("button", { name: "Publish" });
  expect(screen.getByRole("listitem", { name: /^Catering quote, Priced section, block/ })).toBeTruthy();
  expect(screen.queryByText("Section from the event")).toBeNull();
});

it("shows Blocks and Style as tabs, Blocks first", async () => {
  allowed = new Set(["settings.manage", "proposals.write"]);
  mount(template({}));
  await screen.findByRole("button", { name: "Publish" });
  const [blocks, style] = screen.getAllByRole("tab");
  expect([blocks.textContent, style.textContent]).toEqual(["Blocks", "Style"]);
  expect(blocks.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("Body Font").closest("[role=tabpanel]")?.hasAttribute("hidden")).toBe(true);
  fireEvent.click(style);
  expect(screen.getByText("Body Font").closest("[role=tabpanel]")?.hasAttribute("hidden")).toBe(false);
  expect(screen.queryByRole("region", { name: "Blocks" })).toBeNull();
  expect(screen.getByRole("region", { name: "Blocks", hidden: true }).closest("[role=tabpanel]")?.hasAttribute("hidden")).toBe(true);
});

it("names the kinds by document type", () => {
  expect(blockKindLabelFor("priced", "proposal")).toBe("Priced section");
  expect(blockKindLabelFor("priced", "beo")).toBe("Section from the event");
  expect(blockKindLabelFor("priced", "invoice")).toBe("Section from the event");
  expect(blockKindLabelFor("locked", "beo")).toBe("Locked text");
});

it("moves the two sections of a row together, and leaves one the whole width when the other is removed", async () => {
  allowed = new Set(["settings.manage", "proposals.write"]);
  mount(template({ name: "Base default BEO", documentType: "beo", draft: baseBeoContent() }));
  await screen.findByRole("button", { name: "Publish" });
  const blocks = () => within(screen.getByRole("region", { name: "Blocks" })).getAllByRole("listitem").map((one) => one.getAttribute("aria-label")!.replace(/, (Section from the event|Fields|Locked text|Photos|Custom slot|Schedule)?,? ?block \d+ of \d+/, "")).slice(0, 6);
  expect(blocks()).toEqual(["Booking Manager", "Event Summary", "Food, beside Schedule", "Schedule, beside Food", "Drinks, beside Staff", "Staff, beside Drinks"]);
  fireEvent.click(screen.getByRole("button", { name: "Move Schedule Down" }));
  const moved = ["Booking Manager", "Event Summary", "Drinks, beside Staff", "Staff, beside Drinks", "Food, beside Schedule", "Schedule, beside Food"];
  expect(blocks()).toEqual(moved);
  fireEvent.click(screen.getByRole("button", { name: "Remove Schedule" }));
  expect(blocks()).toEqual([...moved.slice(0, 4), "Food", "Pull List"]);
});
