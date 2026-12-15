import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Action } from "../../shared/policy";
import type { Lead } from "../../shared/leads";

// A record's warnings are one badge beside the page title. Clicking
// it says why each shows, with Dismiss for whoever may edit the lead.
let allowed = new Set<Action>();
vi.mock("../../src/app/permissions", () => ({
  usePermissions: () => ({
    actor: { userId: "38000000-0000-4000-8000-000000000001", role: "admin" },
    can: (action: Action) => allowed.has(action),
  }),
  Allowed: ({ action, children }: { action: Action; children: React.ReactNode }) => (allowed.has(action) ? children : null),
}));
const dismissWarning = vi.fn();
vi.mock("../../src/services/leads", () => ({ leadsApi: { dismissWarning: (...args: unknown[]) => dismissWarning(...args) } }));
const { RecordWarnings } = await import("../../src/features/events/record-warnings");

const id = "e0000000-0000-4000-8000-000000000001";
const other = "e0000000-0000-4000-8000-000000000002";
const duplicateId = "d0000000-0000-4000-8000-000000000001";
const lead = (overrides: Partial<Lead> = {}): Lead => ({
  id,
  receivedAt: "2026-11-30T15:00:00.000Z",
  channel: "manual",
  source: "Phone",
  socialHandle: "",
  sourceLeadId: "",
  sourceLeadUrl: "",
  purchased: false,
  name: "Maya Ortiz",
  email: "",
  phone: "",
  eventDate: null,
  guestCount: null,
  location: "",
  eventType: "",
  budget: "",
  message: "",
  status: "inquiry",
  lostReason: "",
  firstRespondedAt: null,
  firstResponseSeconds: null,
  assignedSalespersonId: null,
  convertedClientId: null,
  convertedEventId: id,
  needsReview: true,
  warnings: [{ kind: "needs_review", causes: ["no_date"] }],
  duplicates: [],
  mergedIntoLeadId: null,
  archivedAt: null,
  createdAt: "2026-11-30T15:00:00.000Z",
  updatedAt: "2026-11-30T15:00:00.000Z",
  ...overrides,
});
const show = (shown: Lead, onChanged = vi.fn()) =>
  render(
    <MemoryRouter>
      <RecordWarnings lead={shown} onChanged={onChanged} />
    </MemoryRouter>,
  );

describe("the record's warning badge", () => {
  beforeEach(() => {
    allowed = new Set<Action>(["leads.read", "leads.update"]);
    dismissWarning.mockReset();
  });

  it("shows Needs review and, clicked, why: no event date", async () => {
    show(lead());
    await userEvent.click(screen.getByRole("button", { name: /Needs review/ }));
    const dialog = screen.getByRole("dialog", { name: "Warnings" });
    expect(within(dialog).getByText("No event date")).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Dismiss" })).toBeVisible();
  });

  it("dismisses a warning and hands back the record", async () => {
    const onChanged = vi.fn();
    const after = lead({ needsReview: false, warnings: [] });
    dismissWarning.mockResolvedValue(after);
    show(lead(), onChanged);
    await userEvent.click(screen.getByRole("button", { name: /Needs review/ }));
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(dismissWarning).toHaveBeenCalledWith(id, "needs_review");
    expect(onChanged).toHaveBeenCalledWith(after);
  });

  it("counts several warnings and names the possible duplicate with a link", async () => {
    show(lead({
      warnings: [
        { kind: "needs_review", causes: ["no_date", "no_contact"] },
        { kind: "possible_duplicate", causes: [duplicateId] },
      ],
      duplicates: [{
        duplicateId,
        reason: "email",
        client: null,
        lead: { id: other, name: "Jane Doe", source: "Bark", channel: "collector", status: "inquiry", receivedAt: "2026-11-30T15:00:00.000Z", eventDate: null, assignedSalespersonId: null },
      }],
    }));
    await userEvent.click(screen.getByRole("button", { name: /2 warnings/ }));
    const dialog = screen.getByRole("dialog", { name: "Warnings" });
    expect(within(dialog).getByText("No email or phone")).toBeVisible();
    expect(within(dialog).getByText(/Looks like the lead from/)).toHaveTextContent("Looks like the lead from Jane Doe received");
    expect(within(dialog).getByRole("link", { name: "Jane Doe" })).toHaveAttribute("href", `/events/${other}`);
    expect(within(dialog).getAllByRole("button", { name: "Dismiss" })).toHaveLength(2);
  });

  it("shows the reasons but no Dismiss to someone who can't edit the lead", async () => {
    allowed = new Set<Action>(["leads.read"]);
    show(lead());
    await userEvent.click(screen.getByRole("button", { name: /Needs review/ }));
    expect(screen.getByText("No event date")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });

  it("shows nothing without warnings", () => {
    const { container } = show(lead({ needsReview: false, warnings: [] }));
    expect(container).toBeEmptyDOMElement();
  });
});
