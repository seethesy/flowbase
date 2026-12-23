import type { Page } from "@playwright/test";

// The Create Proposal dialog, opened from the lead page's Proposals card
// (At a glance has the same button while the lead has no Active proposal).
export const proposalsCard = (page: Page) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: "Proposals", exact: true }) });

export async function openCreateProposal(page: Page) {
  await proposalsCard(page).getByRole("button", { name: "Create Proposal" }).click();
  return page.getByRole("dialog", { name: "Create Proposal" });
}

export const submitProposal = (page: Page) =>
  page.getByRole("dialog", { name: "Create Proposal" }).getByRole("button", { name: "Create Proposal" }).click();

// How it starts: "From Scratch", "From a Template", "Copy of a Proposal" or "Import a File".
export const startCard = (page: Page, name: string) =>
  page.getByRole("dialog", { name: "Create Proposal" }).getByRole("radio", { name: new RegExp(`^${name}`) });

// An empty proposal named `title`; its own page opens.
export async function createProposal(page: Page, title: string) {
  const form = await openCreateProposal(page);
  await form.getByLabel("Title", { exact: true }).fill(title);
  await submitProposal(page);
}
