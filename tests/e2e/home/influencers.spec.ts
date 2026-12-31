import type { Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { browserDb, seedLeads, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { fallGala, juniper, lead } from "../fixtures";
import { choose, optionTexts } from "../dropdown";
import { block, editRecord, saveRecord } from "../record-page";

// Batch influencers on the real Worker and database: the Influencers list and
// page, the Social leads view, the event page's
// Influencers card and the influencer Email button.
// Synthetic people and handles only.

const marketer = () => seedUsers.find((user) => user.role === "marketing")!;
// DataTable's table has no accessible name; each of these pages has one table.
const influencersTable = (page: Page) => page.getByRole("table");

async function addInfluencer(page: Page, name: string, channels: { platform: string; handle: string; followers: string }[], favorite = false) {
  await page.getByRole("button", { name: "New Influencer" }).click();
  const dialog = page.getByRole("dialog", { name: "New Influencer" });
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  await dialog.getByRole("textbox", { name: "Niche" }).fill("Food");
  await dialog.getByRole("textbox", { name: "Area" }).fill("Brooklyn");
  for (const [index, channel] of channels.entries()) {
    if (index > 0) await dialog.getByRole("button", { name: "Add Channel" }).click();
    const n = index + 1;
    await choose(dialog.getByRole("combobox", { name: `Channel ${n} Platform` }), channel.platform);
    await dialog.getByRole("textbox", { name: `Channel ${n} Handle` }).fill(channel.handle);
    await dialog.getByRole("spinbutton", { name: `Channel ${n} Followers` }).fill(channel.followers);
  }
  if (favorite) await dialog.getByRole("checkbox", { name: "Favorite" }).check();
  await dialog.getByRole("button", { name: "Create Influencer" }).click();
  await expect(dialog).toHaveCount(0);
  // Saving opens the new influencer's page; go back to the list.
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await page.goto("/#/marketing/influencers");
  await expect(page.getByRole("heading", { name: "Influencers", level: 1 })).toBeVisible();
}

test("an influencer with two channels is listed with the largest channel, starred and opened", async ({ page }) => {
  await page.goto("/#/marketing/influencers");
  await expect(page.getByRole("heading", { name: "Influencers", level: 1 })).toBeVisible();
  await addInfluencer(page, "Sunny Eats", [
    { platform: "Instagram", handle: "@sunny.eats", followers: "48200" },
    { platform: "TikTok", handle: "sunny.eats", followers: "12000" },
  ]);
  await addInfluencer(page, "Quiet Creator", [{ platform: "Facebook", handle: "quiet.creator", followers: "900" }]);

  const table = influencersTable(page);
  const sunny = table.getByRole("row", { name: /Sunny Eats/ });
  // The Followers column shows the largest channel's count, naming it on hover;
  // both handles are chips.
  await expect(sunny).toContainText("48.2k");
  await expect(sunny.locator(".followers-text")).toHaveAttribute("title", "Instagram · 48,200 followers");
  await expect(sunny.getByRole("link", { name: /@sunny.eats/ }).first()).toHaveAttribute("href", "https://www.instagram.com/sunny.eats/");
  // No "leads from them" and no Avg guests column.
  await expect(table.getByRole("columnheader", { name: /guests/i })).toHaveCount(0);
  await expect(table.getByRole("columnheader", { name: "Worked With Us" })).toBeVisible();

  // The star is a big button; a favorite stays marked and sorts first.
  await expect(table.getByRole("row").nth(1)).toContainText("Quiet Creator");
  await sunny.getByRole("button", { name: "Star Sunny Eats" }).click();
  await expect(table.getByRole("button", { name: "Unstar Sunny Eats" })).toBeVisible();
  await expect(table.getByRole("row").nth(1)).toContainText("Sunny Eats");
  // The search box keeps the matching influencers; clearing it shows all.
  const search = page.getByRole("textbox", { name: "Search influencers…" });
  await search.fill("quiet");
  await expect(table.getByRole("row", { name: /Sunny Eats/ })).toHaveCount(0);
  await expect(table.getByRole("row", { name: /Quiet Creator/ })).toBeVisible();
  await search.fill("");
  await expect(table.getByRole("row", { name: /Sunny Eats/ })).toBeVisible();

  // The row opens the influencer's page.
  await sunny.getByRole("cell", { name: /^Sunny Eats/ }).click();
  await expect(page).toHaveURL(/\/marketing\/influencers\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Sunny Eats", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Unstar Sunny Eats" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Channels" }).getByRole("link")).toHaveCount(2);
  await expect(page.getByText("Not tagged on an event yet")).toBeVisible();
  // Edit from the page: the page-wide Edit, no dialog.
  await editRecord(page, "marketing.influencer");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await block(page, "profile").getByRole("textbox", { name: "Area", exact: true }).fill("Queens");
  await saveRecord(page, "marketing.influencer");
  await expect(page.getByText("Food · Queens")).toBeVisible();
});

// New influencer: no line under the title, Name in the Required box, the
// rest optional with Photo link last, and the channel note behind Channels' ⓘ.
test("New influencer has Name in the Required box, Create influencer, and the channel note behind ⓘ", async ({ page }) => {
  await page.goto("/#/marketing/influencers");
  await page.getByRole("button", { name: "New Influencer" }).click();
  const dialog = page.getByRole("dialog", { name: "New Influencer" });
  const note = "Their handles and follower counts; the channel with the most followers is shown first.";
  await expect(dialog).not.toHaveAttribute("aria-describedby");
  await expect(dialog.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create Influencer"]);
  await expect(dialog.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^Name\s*Required$/]);
  await expect(dialog.getByRole("region", { name: "Optional" }).locator(".add-field__label > :first-child"))
    .toHaveText(["Niche", "Area", "Email", "Phone", "Channels", "Bio", "Notes", "Photo Link"]);
  await expect(dialog.getByRole("region", { name: "Optional" }).getByRole("checkbox")).toHaveCount(2);
  await expect(dialog.getByText(note)).toBeHidden();
  const tip = dialog.getByRole("button", { name: "About Channels" });
  await expect(tip).toHaveAccessibleDescription(note);
  await tip.hover();
  await expect(dialog.getByText(note)).toBeVisible();
});

test("Create influencer with Name empty shows the message under Name and creates nothing", async ({ page }) => {
  await page.goto("/#/marketing/influencers");
  await page.getByRole("button", { name: "New Influencer" }).click();
  const dialog = page.getByRole("dialog", { name: "New Influencer" });
  await expect(dialog.locator(".add-field__error")).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Niche" }).fill("Food");
  await dialog.getByRole("button", { name: "Create Influencer" }).click();
  await expect(dialog.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Enter a name."]);
  await expect(dialog.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
  await expect(dialog).toBeVisible();
  expect(await browserDb((db) => db.select().from(s.influencers))).toHaveLength(0);
});

// The form is a modal card, so the page editor can't be open behind it: the
// New influencer button is checked with the editor open, the form at the
// same size without it.
test("New influencer at 1280×800: the button with the editor open, and the form's Required box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/influencers");
  const opener = page.getByRole("button", { name: "New Influencer" });
  await expect(opener).toBeVisible();
  await startEditing(page);
  await expect(opener).toBeVisible();
  await expectNoCrowding(page.locator('[data-page-header="marketing.influencers"]').first());
  await expectNoCrowding(page.locator('.filter-row[data-filter-row="marketing.influencers"]'));
  await cancelEditing(page);
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "New Influencer" });
  const required = dialog.getByRole("region", { name: "Required" });
  await expect(required).toBeVisible();
  await expectNoCrowding(required);
  for (const label of await dialog.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expect(dialog.getByRole("button", { name: "Create Influencer" })).toBeInViewport();
});

test("a marketing.read-only user sees the list but can't add or star", async ({ page, browser }) => {
  await page.goto("/#/marketing/influencers");
  await addInfluencer(page, "Sunny Eats", [{ platform: "Instagram", handle: "@sunny.eats", followers: "48200" }]);
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: seedUsers.find((user) => user.role === "staff")!.id });
  await other.goto("/#/marketing/influencers");
  await expect(influencersTable(other).getByRole("row", { name: /Sunny Eats/ })).toBeVisible();
  await expect(other.getByRole("button", { name: "New Influencer" })).toHaveCount(0);
  await expect(influencersTable(other).getByRole("button", { name: "Star Sunny Eats" })).toBeDisabled();
  await context.close();
});

test("a social lead shows on Social leads with its handle and stays an ordinary lead", async ({ page }) => {
  const socialId = "d0000000-0000-4000-8000-000000000783";
  await seedLeads([
    lead({ id: socialId, source: "Instagram", socialHandle: "@party.planner", name: "Synthetic Lead", message: "Can you do 40 people?" }),
    lead({ source: "Bark", name: "Bark Lead" }),
  ]);
  await page.goto("/#/marketing/influencers");
  await page.getByRole("radio", { name: "Social Leads" }).click();
  const table = page.getByRole("table");
  const row = table.getByRole("row", { name: /Synthetic Lead/ });
  await expect(row).toContainText("@party.planner");
  await expect(row).toContainText("Can you do 40 people?");
  await expect(row).toContainText("No");
  await expect(row.getByRole("link", { name: /@party.planner/ })).toHaveAttribute("href", "https://www.instagram.com/party.planner/");
  await expect(table.getByRole("row", { name: /Bark Lead/ })).toHaveCount(0);
  // The search box.
  const search = page.getByRole("textbox", { name: "Search social leads…" });
  await search.fill("nobody matches this");
  await expect(row).toHaveCount(0);
  await search.fill("");
  await expect(row).toBeVisible();

  // New social lead: the lead form with Instagram chosen and a Handle box.
  await page.getByRole("button", { name: "New Social Lead" }).click();
  const dialog = page.getByRole("dialog", { name: "New Lead" });
  await expect(dialog.getByRole("combobox", { name: /Source/ })).toContainText("Instagram");
  await dialog.getByRole("textbox", { name: "Handle" }).fill("@second.lead");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Second Lead");
  await dialog.getByRole("button", { name: "Create Lead" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(table.getByRole("row", { name: /Second Lead/ })).toContainText("@second.lead");

  // Still an ordinary lead: on Sales › Leads, with its own page. The handle has
  // no place on that page; it stays on the lead, for the Social leads table.
  await page.goto("/#/leads");
  await expect(page.getByText("Second Lead").first()).toBeVisible();
  await page.goto(`/#/leads/${socialId}`);
  await expect(page.getByRole("heading", { name: "Synthetic Lead", level: 1 })).toBeVisible();
  await expect(page.locator(".record-heading").getByRole("combobox", { name: "Lead Status" })).toBeVisible();
  await expect(page.locator("#main-content")).not.toContainText("@party.planner");
  await page.goto("/#/marketing/influencers");
  await page.getByRole("radio", { name: "Social Leads" }).click();
  await expect(row).toContainText("@party.planner");
});

test("an influencer is tagged on an event with posts, and the event lists on their page", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/marketing/influencers");
  await addInfluencer(page, "Sunny Eats", [{ platform: "Instagram", handle: "@sunny.eats", followers: "48200" }]);
  await page.goto(`/#/events/${fallGala().id}`);
  // The gala isn't a marketing event and nobody is tagged, so
  // the card is off until More › Cards ticks it.
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Tag Influencer" })).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "More", exact: true }), "cards");
  await choose(page.getByRole("combobox", { name: "Cards", exact: true }), { label: "Influencers" });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Tag Influencer" }).click();
  let dialog = page.getByRole("dialog", { name: "Tag an Influencer" });
  await choose(dialog.getByRole("combobox", { name: "Influencer" }), { label: "Sunny Eats (@sunny.eats)" });
  await dialog.getByRole("checkbox", { name: "Attended" }).check();
  await dialog.getByRole("textbox", { name: "Note" }).fill("Two reels");
  await dialog.getByRole("button", { name: "Tag Influencer" }).click();
  await expect(dialog).toHaveCount(0);
  const tagged = page.getByRole("list", { name: "Influencers" });
  await expect(tagged).toContainText("Sunny Eats");
  await expect(tagged).toContainText("Two reels");
  await expect(tagged).toContainText("0 posts");
  // Posts with their numbers add up. Add post is in the person's ⋯ menu.
  for (const [views, clicks] of [["2000", "12"], ["1500", "8"]]) {
    await choose(tagged.getByRole("combobox", { name: "More for Sunny Eats" }), "add-post");
    dialog = page.getByRole("dialog", { name: /Add a Post By Sunny Eats/ });
    await dialog.getByRole("textbox", { name: "Views" }).fill(views);
    await dialog.getByRole("textbox", { name: "Link Clicks" }).fill(clicks);
    await dialog.getByRole("button", { name: "Save Post" }).click();
    await expect(dialog).toHaveCount(0);
  }
  await expect(tagged.getByRole("list", { name: "Posts By Sunny Eats" }).getByRole("listitem")).toHaveCount(2);
  await expect(tagged).toContainText("2 posts");
  await expect(tagged).toContainText("3.5k views");
  await expect(tagged).toContainText("20 link clicks");
  // The influencer's page lists the event with the numbers.
  await tagged.getByRole("link", { name: "Sunny Eats" }).click();
  await expect(page.getByRole("heading", { name: "Sunny Eats", level: 1 })).toBeVisible();
  const events = page.getByRole("table");
  const row = events.getByRole("row", { name: /Fall gala/ });
  await expect(row).toContainText("Posted, Attended");
  await expect(row).toContainText("2");
  await expect(row).toContainText("3.5k");
  await expect(row).toContainText("20");
  await expect(page.getByText("Tagged on Fall gala")).toBeVisible();
  const facts = page.locator("section", { has: page.getByRole("heading", { name: "Facts" }) });
  await expect(facts.getByText("Yes", { exact: true })).toBeVisible();
});

test("Email on the influencer page offers Influencers templates, fills them and notes the draft", async ({ page }) => {
  await page.goto("/#/marketing/influencers");
  await addInfluencer(page, "Sunny Eats", [{ platform: "Instagram", handle: "@sunny.eats", followers: "48200" }]);
  await influencersTable(page).getByRole("cell", { name: /^Sunny Eats/ }).click();
  await expect(page.getByRole("heading", { name: "Sunny Eats", level: 1 })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { opened: string[] }).opened = [];
    window.open = ((url: string) => { (window as unknown as { opened: string[] }).opened.push(url); return null; }) as typeof window.open;
  });
  // Email is under More.
  await choose(page.locator('[data-page-header="marketing.influencer"]').getByRole("combobox", { name: "More", exact: true }), { label: "Email" });
  const card = page.getByRole("dialog", { name: "Draft an Email" });
  const templates = card.getByRole("combobox", { name: "Template" });
  // Only the Influencers templates are offered.
  await expect.poll(() => optionTexts(templates)).toEqual(["No template", "Invitation to an event", "Thank you and results"]);
  await choose(templates, "Invitation to an event");
  const preview = card.getByRole("region", { name: "Preview" });
  await expect(preview).toContainText("Hi Sunny Eats,");
  await expect(preview).toContainText("@sunny.eats");
  // The subject and the body both name the event, so both are marked.
  await expect(preview.locator("mark.email-missing", { hasText: "[Event Name]" })).toHaveCount(2);
  await card.getByRole("button", { name: "Open in Gmail" }).click();
  const [opened] = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(new URL(opened).searchParams.get("body")).toContain("Hi Sunny Eats,");
  await card.getByRole("button", { name: "Close Dialog" }).click();
  await expect(page.getByText("Email drafted from Invitation to an event")).toBeVisible();
});

test("Email on the influencer page opens ready to write, without a template, and notes the subject", async ({ page }) => {
  await page.goto("/#/marketing/influencers");
  await addInfluencer(page, "Sunny Eats", [{ platform: "Instagram", handle: "@sunny.eats", followers: "48200" }]);
  await influencersTable(page).getByRole("cell", { name: /^Sunny Eats/ }).click();
  await expect(page.getByRole("heading", { name: "Sunny Eats", level: 1 })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { opened: string[] }).opened = [];
    window.open = ((url: string) => { (window as unknown as { opened: string[] }).opened.push(url); return null; }) as typeof window.open;
  });
  await choose(page.locator('[data-page-header="marketing.influencer"]').getByRole("combobox", { name: "More", exact: true }), { label: "Email" });
  const card = page.getByRole("dialog", { name: "Draft an Email" });
  await expect(card.getByRole("combobox", { name: "Template" })).toHaveText("No template");
  await expect(card.getByRole("button", { name: "Open in Gmail" })).toBeDisabled();
  await card.getByRole("textbox", { name: "To" }).fill("sunny@example.com");
  await card.getByRole("textbox", { name: "Subject" }).fill("Brunch on Sunday");
  await card.getByRole("textbox", { name: "Message" }).fill("Would you like to join us?");
  await card.getByRole("button", { name: "Open in Gmail" }).click();
  const [opened] = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  const url = new URL(opened);
  expect([url.searchParams.get("to"), url.searchParams.get("su"), url.searchParams.get("body")]).toEqual(["sunny@example.com", "Brunch on Sunday", "Would you like to join us?"]);
  await card.getByRole("button", { name: "Close Dialog" }).click();
  await expect(page.getByText("Email drafted: Brunch on Sunday")).toBeVisible();
});

test("Influencers, an influencer's page and the event card at 1280×800 with the editor open", async ({ page }) => {
  // A marketing event shows the Influencers card with nobody tagged.
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), marketing: true }] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/influencers");
  await addInfluencer(page, "Sunny Eats", [{ platform: "Instagram", handle: "@sunny.eats", followers: "48200" }], true);
  await expect(influencersTable(page).getByRole("row", { name: /Sunny Eats/ })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="marketing.influencers"]').first());
  await expectNoCrowding(influencersTable(page));
  await cancelEditing(page);

  await influencersTable(page).getByRole("cell", { name: /^Sunny Eats/ }).click();
  await expect(page.getByRole("heading", { name: "Sunny Eats", level: 1 })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="marketing.influencer"]').first());
  await expectNoCrowding(page.getByRole("list", { name: "Channels" }));
  await cancelEditing(page);

  // The Social Leads table, one of them from the saved influencer.
  await seedLeads([
    lead({ source: "Instagram", socialHandle: "@sunny.eats", name: "Synthetic Lead", message: "Can you do 40 people?" }),
    lead({ id: "d0000000-0000-4000-8000-000000000784", source: "Facebook", name: "Second Lead" }),
  ]);
  await page.goto("/#/marketing/influencers");
  await page.getByRole("radio", { name: "Social Leads" }).click();
  await expect(page.getByRole("table").getByRole("row", { name: /Synthetic Lead/ })).toContainText("Sunny Eats");
  await startEditing(page);
  await expectNoCrowding(page.getByRole("table"));
  await cancelEditing(page);

  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("button", { name: "Tag Influencer" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator("section", { has: page.getByRole("heading", { name: "Influencers" }) }).first());
  await cancelEditing(page);
});

// Each tagged person is one row (bubble, channel, post count,
// ⋯ menu), so two of them keep the card short. Synthetic people.
test("two tagged people are one row each and the card stays under 200px at 1280×800", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), marketing: true }] });
  await browserDb(async (db) => {
    for (const [name, handle] of [["Sunny Eats", "sunny.eats"], ["Quiet Creator", "quiet.creator"]]) {
      const [person] = await db.insert(s.influencers).values({ name }).returning();
      await db.insert(s.influencerChannels).values({ influencerId: person.id, platform: "instagram", handle, followers: 48200 });
      await db.insert(s.eventInfluencers).values({ eventId: fallGala().id, influencerId: person.id, roles: ["posted", "attended"], note: "" });
    }
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${fallGala().id}`);
  const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Influencers", exact: true }) });
  const people = page.getByRole("list", { name: "Influencers" }).locator(":scope > li");
  await expect(people).toHaveCount(2);
  for (const name of ["Sunny Eats", "Quiet Creator"]) {
    const person = people.filter({ hasText: name });
    await expect(person).toContainText("0 posts");
    // One row: the name and its ⋯ menu share a line; no role badges, no button row.
    const bubble = (await person.getByRole("link", { name }).boundingBox())!;
    const menu = (await person.getByRole("combobox", { name: `More for ${name}` }).boundingBox())!;
    expect(Math.abs(bubble.y + bubble.height / 2 - (menu.y + menu.height / 2))).toBeLessThan(6);
    expect((await person.boundingBox())!.height).toBeLessThanOrEqual(48);
    await expect(person.getByRole("button")).toHaveCount(0);
  }
  // "Tag influencer" stays the card's one action button, in its header.
  await expect(card.getByRole("button", { name: "Tag Influencer" })).toHaveCount(1);
  await expect(card.locator(".section-heading").getByRole("button", { name: "Tag Influencer" })).toBeVisible();
  expect((await card.boundingBox())!.height).toBeLessThanOrEqual(200);
  await expectNoCrowding(card);
  await startEditing(page);
  await expectNoCrowding(card);
  await cancelEditing(page);
});

test("the Marketing role adds and stars influencers too", async ({ page, browser }) => {
  await page.goto("/#/marketing/influencers");
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: marketer().id });
  await other.goto("/#/marketing/influencers");
  await addInfluencer(other, "Quiet Creator", [{ platform: "TikTok", handle: "quiet.creator", followers: "900" }]);
  await expect(influencersTable(other).getByRole("button", { name: "Star Quiet Creator" })).toBeEnabled();
  await context.close();
});

// Followers is the largest channel's count alone, right
// aligned on one line with the channel named on hover, and sorts by the
// number with no count last. Synthetic influencers.
test("Followers cells are one right-aligned line with no icon, and sort largest first with no count last", async ({ page }) => {
  await browserDb(async (db) => {
    const rows = await db.insert(s.influencers).values([
      { name: "Synthetic Big" }, { name: "Synthetic Mid" }, { name: "Synthetic Small" }, { name: "Synthetic Uncounted" }, { name: "Synthetic Unlisted" },
    ]).returning({ id: s.influencers.id, name: s.influencers.name });
    const id = (name: string) => rows.find((row) => row.name === name)!.id;
    await db.insert(s.influencerChannels).values([
      { influencerId: id("Synthetic Big"), platform: "instagram", handle: "synthetic.big", followers: 1_200_000 },
      { influencerId: id("Synthetic Big"), platform: "tiktok", handle: "synthetic.big", followers: 3_000 },
      { influencerId: id("Synthetic Mid"), platform: "instagram", handle: "synthetic.mid", followers: 12_400 },
      { influencerId: id("Synthetic Small"), platform: "facebook", handle: "synthetic.small", followers: 900 },
      { influencerId: id("Synthetic Uncounted"), platform: "tiktok", handle: "synthetic.uncounted", followers: null },
    ]);
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/influencers");
  const table = influencersTable(page);
  await expect(table.getByRole("row", { name: /Synthetic Big/ })).toBeVisible();
  const headers = (await table.getByRole("columnheader").allInnerTexts()).map((text) => text.replace(/[↑↓]/g, "").trim());
  const column = headers.indexOf("Followers");
  expect(column).toBeGreaterThan(-1);
  const followers = (name: string) => table.getByRole("row", { name: new RegExp(name) }).getByRole("cell").nth(column);

  // The number alone, one line, right aligned, its heading too.
  for (const [name, shown] of [["Synthetic Big", "1.2M"], ["Synthetic Mid", "12.4k"], ["Synthetic Small", "900"], ["Synthetic Uncounted", "—"], ["Synthetic Unlisted", "—"]]) {
    const cell = followers(name);
    await expect(cell, name).toHaveText(shown);
    await expect(cell.locator("svg"), name).toHaveCount(0);
    await expect(cell, name).toHaveCSS("text-align", "right");
    const lines = await cell.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
    });
    expect(lines, name).toBe(1);
  }
  await expect(table.getByRole("columnheader", { name: /Followers/ })).toHaveCSS("text-align", "right");
  await expect(followers("Synthetic Mid").locator(".followers-text")).toHaveAttribute("title", "Instagram · 12,400 followers");
  await expectNoCrowding(table);

  // Sorted by the number, largest first, no count last either way.
  const names = async () => (await table.getByRole("row").allInnerTexts()).slice(1).map((text) => text.match(/Synthetic \w+/)?.[0] ?? "");
  await table.getByRole("columnheader", { name: /Followers/ }).getByRole("button").click();
  await expect.poll(async () => (await names()).slice(0, 3)).toEqual(["Synthetic Big", "Synthetic Mid", "Synthetic Small"]);
  expect((await names()).slice(3).sort()).toEqual(["Synthetic Uncounted", "Synthetic Unlisted"]);
  await table.getByRole("columnheader", { name: /Followers/ }).getByRole("button").click();
  await expect.poll(async () => (await names()).slice(0, 3)).toEqual(["Synthetic Small", "Synthetic Mid", "Synthetic Big"]);
  expect((await names()).slice(3).sort()).toEqual(["Synthetic Uncounted", "Synthetic Unlisted"]);
});
