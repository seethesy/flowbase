import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EmailTemplate } from "../../shared/email-templates";
import { emailTemplatesApi } from "../../src/services/email-templates";
import { EmailDraftCard } from "../../src/features/common/email-draft";
import { TestAuth } from "../auth-provider";
import { choose, optionTexts } from "../dropdown-helpers";

// The email card: ready to write in without a template, and what picking one
// does to text already there.

const template = (id: string, name: string, group: "mine" | "company"): EmailTemplate => ({
  id: `f9860000-0000-4000-8000-00000000000${id}`, name, audience: "clients", subject: `${name} for {{event_name}}`,
  body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: `Body of ${name}` }] }] },
  shared: group === "company", ownerId: null, ownerName: null, group, canEdit: false, updatedAt: "2026-12-01T00:00:00.000Z",
});
const eventId = "f9860000-0000-4000-8000-0000000000e1";
let templates: EmailTemplate[];

beforeEach(() => {
  templates = [template("1", "Proposal sent", "company"), template("2", "My note", "mine")];
  vi.spyOn(emailTemplatesApi, "list").mockImplementation(async () => templates);
  vi.spyOn(emailTemplatesApi, "fill").mockResolvedValue({ to: "olivia@example.com", values: { event_name: "Fall gala" } });
  vi.spyOn(emailTemplatesApi, "used").mockResolvedValue(null);
  vi.spyOn(emailTemplatesApi, "drafted").mockResolvedValue(null);
  vi.spyOn(window, "open").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function open() {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TestAuth role="admin"><MemoryRouter><EmailDraftCard target={{ eventId }} onClose={() => undefined} /></MemoryRouter></TestAuth>
    </QueryClientProvider>,
  );
  const subject = await screen.findByRole("textbox", { name: "Subject" });
  return { user, subject, message: screen.getByRole("textbox", { name: "Message" }), picker: screen.getByRole("combobox", { name: "Template" }),
    gmail: screen.getByRole("button", { name: "Open in Gmail" }), copy: screen.getByRole("button", { name: "Copy" }) };
}

it("opens ready to write: To filled, no template, and nothing to send until something is written", async () => {
  const { user, subject, message, picker, gmail, copy } = await open();
  expect(screen.getByRole("textbox", { name: "To" })).toHaveValue("olivia@example.com");
  expect(subject).toHaveValue("");
  expect(message).toHaveValue("");
  expect(await optionTexts(user, picker)).toEqual(["No template", "My note", "Proposal sent"]);
  expect(gmail).toBeDisabled();
  expect(copy).toBeDisabled();
  await user.type(message, "Hello");
  expect(gmail).toBeEnabled();
  expect(copy).toBeEnabled();
  await user.clear(message);
  await user.type(subject, "   ");
  expect(gmail).toBeDisabled();
  await user.type(subject, "Parking");
  await user.click(gmail);
  await user.click(gmail);
  expect(new URL(vi.mocked(window.open).mock.calls[0][0] as string).searchParams.get("su")).toContain("Parking");
  // Noted once.
  expect(vi.mocked(emailTemplatesApi.drafted).mock.calls).toEqual([[{ eventId }, "   Parking"]]);
  expect(emailTemplatesApi.used).not.toHaveBeenCalled();
});

it("fills an empty draft from a template without asking, and keeps its text on going back to No template", async () => {
  const { user, subject, message, picker, gmail } = await open();
  await choose(user, picker, "Proposal sent");
  await waitFor(() => expect(subject).toHaveValue("Proposal sent for Fall gala"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  // Another template over untouched template text doesn't ask either.
  await choose(user, picker, "My note");
  await waitFor(() => expect(message).toHaveValue("Body of My note"));
  await user.click(gmail);
  expect(emailTemplatesApi.used).toHaveBeenCalledWith(templates[1].id, { eventId });
  await choose(user, picker, "No template");
  expect(message).toHaveValue("Body of My note");
  expect(picker).toHaveTextContent("No template");
});

it("asks before a template replaces what the person typed: No keeps it, Yes replaces it", async () => {
  const { user, subject, message, picker } = await open();
  await user.type(message, "My own words");
  await choose(user, picker, "Proposal sent");
  await user.click(await screen.findByRole("button", { name: "No, Keep It" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(message).toHaveValue("My own words");
  expect(subject).toHaveValue("");
  expect(picker).toHaveTextContent("No template");
  await choose(user, picker, "Proposal sent");
  await user.click(await screen.findByRole("button", { name: "Yes, Replace It" }));
  await waitFor(() => expect(message).toHaveValue("Body of Proposal sent"));
  expect(picker).toHaveTextContent("Proposal sent");
});

it("works with no templates at all", async () => {
  templates = [];
  const { user, message, gmail } = await open();
  await user.type(message, "Hello");
  expect(gmail).toBeEnabled();
});
