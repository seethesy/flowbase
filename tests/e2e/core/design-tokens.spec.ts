import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { openLeadPage } from "../event-page";
import { proposalsCard } from "../create-proposal";

// As the seeded Admin: an unstyled card has the hairline border, the
// 10 px corners and the card shadow on Dashboard, a lead's page and Settings,
// and a card's main action is filled green. Screenshots are
// attached for review.

const cardLook = (page: Page) =>
  page.locator("section.panel, .dashboard-card").first().evaluate((card) => {
    const style = getComputedStyle(card);
    return { border: style.borderTopWidth, radius: style.borderTopLeftRadius, shadow: style.boxShadow };
  });

const expectCard = async (page: Page, name: string) => {
  await expect(page.locator("section.panel, .dashboard-card").first()).toBeVisible();
  const look = await cardLook(page);
  expect(look.border).toBe("1px");
  expect(look.radius).toBe("10px");
  expect(look.shadow).not.toBe("none");
  await test.info().attach(`${name}.png`, { body: await page.screenshot({ fullPage: false }), contentType: "image/png" });
};

test("cards have the hairline, corners and shadow; a card's main action is filled green", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
  await expectCard(page, "dashboard");

  // A lead with no proposal yet: Create Proposal is its Proposals card's main action.
  await openLeadPage(page, fallGala().id);
  const newProposal = proposalsCard(page).getByRole("button", { name: "Create Proposal" });
  await expect(newProposal).toBeVisible();
  await expectCard(page, "lead");
  expect(await newProposal.evaluate((button) => getComputedStyle(button).backgroundColor)).toBe("rgb(50, 116, 89)");

  await page.goto("/#/company-settings/company");
  await expectCard(page, "settings");
});
