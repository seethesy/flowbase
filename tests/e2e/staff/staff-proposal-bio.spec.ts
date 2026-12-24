import { and, eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb } from "../database";
import { block, editCard, profileCards, saveCard } from "../record-page";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// Staff submits their own proposal title and bio on /profile; the
// Admin (the default sign-in) approves it on Inventory › Order › Approvals
// and it goes live.
const staff = seedUsers.find((user) => user.role === "staff")!;

test("Staff submits a proposal title and bio and the Admin approves it", async ({ page, browser }) => {
  await browserDb(async (db) => {
    await db.delete(s.approvalRequests).where(and(eq(s.approvalRequests.subjectType, "staff_proposal_bio"), eq(s.approvalRequests.subjectId, staff.id)));
    await db.update(s.users).set({ proposalTitle: "", proposalBio: "" }).where(eq(s.users.id, staff.id));
  });

  const context = await browser.newContext();
  const own = await context.newPage();
  await mockBrowserAuth(own, { userId: staff.id });
  await own.goto("/#/profile");
  const card = block(own, profileCards.proposals);
  await editCard(own, profileCards.proposals);
  await card.getByLabel("Proposal title").fill("Lead Server");
  await card.getByLabel("Proposal bio").fill("Synthetic bio line one.\nLine two.");
  await saveCard(own, profileCards.proposals, "Submit for approval");
  await expect(own.getByText("Change waiting for Admin")).toBeVisible();
  // Not live until approved.
  await expect(own.getByLabel("Live on proposals now")).not.toContainText("Lead Server");
  await context.close();

  await page.goto("/#/inventory/order/approvals");
  // The request is a row of the table; its Now | Requested compare sits in the row below.
  const compare = page.getByRole("table", { name: /Changes in Proposal title and bio for/ }).filter({ hasText: "Lead Server" });
  await expect(compare).toContainText("Synthetic bio line one.");
  const request = page.getByRole("row").filter({ hasText: /Proposal title and bio for/ })
    .filter({ has: page.getByRole("button", { name: "Approve", exact: true }) });
  const decided = page.waitForResponse((r) => r.url().includes("/api/approvals/") && r.url().endsWith("/approve"));
  await request.getByRole("button", { name: "Approve", exact: true }).click();
  expect((await decided).ok()).toBeTruthy();

  await page.goto(`/#/staff/${staff.id}`);
  const live = page.getByLabel("Live on proposals now");
  await expect(live).toContainText("Lead Server");
  await expect(live).toContainText("Line two.");
});
