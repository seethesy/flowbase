import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { proposalDetailSchema } from "../../shared/proposals";
import { queryClient } from "../../src/app/queryClient";
import { ProposalHistoryButton } from "../../src/features/sales/proposal-history";
import { TestAuth } from "../auth-provider";

// History on a proposal's row: its versions with their files, and what changed.
const id = "d0000000-0000-4000-8000-000000000011";
const someone = { id: "a0000000-0000-4000-8000-000000000001", name: "Sam Seller" };
const first = "a0000000-0000-4000-8000-000000000011";
const second = "a0000000-0000-4000-8000-000000000012";
const at = (day: number) => `2026-10-${day}T14:00:00.000Z`;
const file = (name: string) => ({ fileName: name, contentType: "application/pdf", size: 2048, url: `https://files.example/${name}`, downloadUrl: `https://files.example/${name}?download` });
const detail = {
  id, leadId: "b0000000-0000-4000-8000-000000000001", eventId: null, clientId: null, title: "Gala proposal", leadStatus: "p_sent",
  active: true, currentVersion: 2, assignedSalesperson: null, unfinished: false, canDelete: false, createdAt: at(10), updatedAt: at(14),
  sentAt: null, sentMethod: null, urlsExpireAt: null, pricing: null, currentGenerated: false,
  versions: [
    { id: second, number: 2, docx: null, pdf: file("second.pdf"), uploadedBy: null, uploadedAt: at(14), sentAt: null, sentMethod: null, current: true },
    { id: first, number: 1, docx: null, pdf: file("imported.pdf"), uploadedBy: someone, uploadedAt: at(10), sentAt: at(11), sentMethod: "google_docs", current: false },
  ],
  history: [
    { id: "c0000000-0000-4000-8000-000000000001", from: null, to: "p_creation", reason: "", manual: false, actor: someone, at: at(10) },
    { id: "c0000000-0000-4000-8000-000000000002", from: "p_creation", to: "p_sent", reason: "Emailed", manual: true, actor: someone, at: at(11) },
  ],
  changeLog: [{ id: "c0000000-0000-4000-8000-000000000003", versionId: second, path: "guests", oldValue: 40, newValue: 45, actor: null, at: at(14) }],
};

it("lists every version with its files, when it was sent, and what changed, newest first", async () => {
  // What the API answers fits its contract, so the dialog is tested on real data.
  proposalDetailSchema.parse(detail);
  vi.mocked(fetch).mockImplementation(async (input) => (String(input) === `/api/proposals/${id}` ? Response.json(detail) : Response.json([])));
  const user = userEvent.setup();
  render(<QueryClientProvider client={queryClient}><TestAuth><MemoryRouter><ProposalHistoryButton proposal={detail} /></MemoryRouter></TestAuth></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "History of Gala proposal" }));
  const dialog = await screen.findByRole("dialog", { name: "History of Gala proposal" });
  const versions = within(await within(dialog).findByRole("list", { name: "Versions" })).getAllByRole("listitem");
  expect(versions).toHaveLength(2);
  expect(versions[0]).toHaveTextContent("Version 2 (current)");
  expect(versions[1]).toHaveTextContent("Sam Seller");
  expect(versions[1]).toHaveTextContent("by Google Docs");
  const imported = within(versions[1]).getByRole("link", { name: "imported.pdf" });
  expect(imported).toHaveAttribute("href", "https://files.example/imported.pdf");
  expect(imported).toHaveAttribute("target", "_blank");
  const log = within(within(dialog).getByRole("list", { name: "Change log" })).getAllByRole("listitem");
  expect(log.map((row) => row.querySelector("span")!.textContent)).toEqual([
    "Version 2: guests: 40 → 45", "Status: P Creation → P Sent · Emailed", "Created in P Creation",
  ]);
  await user.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
