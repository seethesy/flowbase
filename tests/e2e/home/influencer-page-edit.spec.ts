import { and, eq, isNull } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb, insertNote, seedRecords } from "../database";
import { noteText, space } from "../notes-card";
import { answerDialog } from "../dialog";
import { choose } from "../dropdown";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// The influencer page is a standard record page ("Influencer" above
// the name, the star beside it, At a glance) with one page-wide Edit in the
// header instead of the Edit influencer dialog. Invented people and handles.
const pageKey = "marketing.influencer";
const sunnyId = "a0000000-0000-4000-8000-000000000834";
const quietId = "a0000000-0000-4000-8000-000000000835";
const cards = ["at-a-glance", "profile", "events", "notes", "facts", "activity"];
const header = (page: Page) => recordHeader(page, pageKey);
const glance = (page: Page, key: string) => page.locator(`section[aria-label="At a glance"] [data-glance="${key}"]`);
const channel = (page: Page, n: number) => block(page, "profile").getByRole("group", { name: `Channel ${n}`, exact: true });
const sidebarLink = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" });
const readOnly = () => seedUsers.find((user) => user.role === "staff")!;

// Sunny: two counted channels, tagged on the Fall gala with two dated posts.
// Quiet: nothing known yet.
async function seedInfluencers() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.influencers).values([
      { id: sunnyId, name: "Synthetic Sunny Eats", niche: "Food", area: "Brooklyn", bio: "Street food.", email: "sunny@example.com" },
      { id: quietId, name: "Synthetic Quiet Creator" },
    ]);
    await insertNote(db, { title: "Influencer notes", text: "Met at the market.", influencerId: sunnyId, source: `influencer:${sunnyId}` });
    await db.insert(s.influencerChannels).values([
      { influencerId: sunnyId, platform: "instagram", handle: "sunny.eats", followers: 48_200, sortOrder: 0 },
      { influencerId: sunnyId, platform: "tiktok", handle: "sunny.eats", followers: 12_000, sortOrder: 1 },
    ]);
    const [link] = await db.insert(s.eventInfluencers).values({ eventId: fallGala().id, influencerId: sunnyId, roles: ["posted"] }).returning({ id: s.eventInfluencers.id });
    await db.insert(s.influencerPosts).values([
      { eventInfluencerId: link.id, platform: "instagram", postedOn: "2026-11-01", views: 2000 },
      { eventInfluencerId: link.id, platform: "tiktok", postedOn: "2026-11-03", views: 1500 },
    ]);
  });
}
const influencerRow = async (id = sunnyId) => (await browserDb((db) => db.select().from(s.influencers).where(eq(s.influencers.id, id))))[0];
// The influencer's live channels (a save archives the old rows and writes the new set).
const channelRows = () => browserDb((db) => db.select().from(s.influencerChannels)
  .where(and(eq(s.influencerChannels.influencerId, sunnyId), isNull(s.influencerChannels.archivedAt))));
// Counts the influencer's PATCHes from here on.
const influencerWrites = (page: Page) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/influencers\/[^/]+$/.test(request.url()) && request.method() === "PATCH") writes.push(request.url());
  });
  return writes;
};
async function openInfluencer(page: Page, id = sunnyId, name = "Synthetic Sunny Eats") {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/marketing/influencers/${id}`);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
}

test("the label Influencer above the name, the star beside it, and At a glance with niche, area, followers, events and last post", async ({ page }) => {
  await seedInfluencers();
  await openInfluencer(page);
  await expect(page.getByRole("link", { name: /All influencers/ }).first()).toHaveAttribute("href", "#/marketing/influencers");
  await expect(header(page).locator(".eyebrow")).toHaveText("Influencer");
  await expect(header(page).locator(".record-title-line").getByRole("button", { name: "Unstar Synthetic Sunny Eats" })).toHaveCount(0);
  await expect(header(page).locator(".record-title-line").getByRole("button", { name: "Star Synthetic Sunny Eats" })).toBeVisible();
  await expect(page.locator('section[aria-label="At a glance"] .glance-tile')).toHaveCount(5);
  await expect(glance(page, "niche")).toContainText("Food");
  await expect(glance(page, "area")).toContainText("Brooklyn");
  // Every channel's followers added up.
  await expect(glance(page, "followers")).toContainText("60.2k");
  await expect(glance(page, "followers")).toContainText("across 2 channels");
  await expect(glance(page, "events")).toContainText("1");
  await expect(glance(page, "lastPost")).toContainText("Nov 3, 2026");
  // Above the wide column (Profile, Events, Notes) and the rail (Facts, Activity).
  const top = (await block(page, "at-a-glance").boundingBox())!;
  for (const id of ["profile", "facts"]) expect((await block(page, id).boundingBox())!.y).toBeGreaterThan(top.y);

  // Nothing known shows a dash.
  await openInfluencer(page, quietId, "Synthetic Quiet Creator");
  for (const key of ["niche", "area", "followers", "lastPost"]) await expect(glance(page, key).locator(".field-value")).toHaveText("—");
  await expect(glance(page, "events").locator(".field-value")).toHaveText("0");
});

test("Edit turns the profile fields and channels into inputs on the page; a new channel and the bio save in one press", async ({ page }) => {
  await seedInfluencers();
  await openInfluencer(page);
  const writes = influencerWrites(page);
  await expectNoCardEdit(page, cards);
  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  // No dialog opens: the page's cards are the form.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(header(page).locator(".eyebrow")).toHaveText("Influencer · Editing");
  await expect(header(page).getByRole("textbox", { name: "Influencer name" })).toHaveValue("Synthetic Sunny Eats");
  const profile = block(page, "profile");
  await expect(profile.getByRole("textbox", { name: "Niche", exact: true })).toHaveValue("Food");
  await expect(profile.getByRole("textbox", { name: "Area", exact: true })).toHaveValue("Brooklyn");
  await expect(profile.getByRole("textbox", { name: "Photo link", exact: true })).toHaveValue("");
  await expect(profile.getByRole("textbox", { name: "Bio", exact: true })).toHaveValue("Street food.");
  await expect(channel(page, 1).getByRole("textbox", { name: "Channel 1 handle" })).toHaveValue("sunny.eats");
  await expect(channel(page, 2).getByRole("spinbutton", { name: "Channel 2 followers" })).toHaveValue("12000");
  await expect(block(page, "facts").getByRole("textbox", { name: "Email", exact: true })).toHaveValue("sunny@example.com");
  await expect(block(page, "facts").getByRole("textbox", { name: "Phone", exact: true })).toHaveValue("");
  // The Notes card is no part of Edit: its Company note saves by itself.
  await expect(space(block(page, "notes"), "Company", 1)).toBeChecked();
  await expect(noteText(block(page, "notes"), "Influencer notes")).toHaveText("Met at the market.");
  // Events, posts and Activity stay as they are (the Events card's only
  // boxes are its From and To filters); More stays while editing.
  await expect(block(page, "events").getByRole("textbox")).toHaveCount(2);
  await expect(block(page, "events").getByRole("textbox", { name: /^Events (from|to)$/ })).toHaveCount(2);
  await expect(header(page).getByRole("combobox", { name: "More", exact: true })).toBeVisible();
  await expectNoCardEdit(page, cards);

  // Add a channel and change the bio, then one Save changes.
  await profile.getByRole("button", { name: "Add channel" }).click();
  await choose(channel(page, 3).getByRole("combobox", { name: "Channel 3 platform" }), "YouTube");
  await channel(page, 3).getByRole("textbox", { name: "Channel 3 handle" }).fill("@sunny.tv");
  await channel(page, 3).getByRole("spinbutton", { name: "Channel 3 followers" }).fill("900");
  await profile.getByRole("textbox", { name: "Bio", exact: true }).fill("Street food and night markets.");
  await saveRecord(page, pageKey);
  expect(writes).toHaveLength(1);
  await expect.poll(async () => (await influencerRow()).bio).toBe("Street food and night markets.");
  // Handles are stored bare, without the typed "@".
  expect((await channelRows()).map((row) => [row.platform, row.handle, row.followers]).sort()).toEqual([
    ["instagram", "sunny.eats", 48_200], ["tiktok", "sunny.eats", 12_000], ["youtube", "sunny.tv", 900],
  ].sort());
  await expect(page.getByRole("list", { name: "Channels" }).getByRole("listitem")).toHaveCount(3);
  await expect(block(page, "profile")).toContainText("Street food and night markets.");
  await expect(glance(page, "followers")).toContainText("across 3 channels");
});

test("Save changes names the first field that stops it and keeps every typed value", async ({ page }) => {
  await seedInfluencers();
  await openInfluencer(page);
  const writes = influencerWrites(page);
  await editRecord(page, pageKey);
  await block(page, "profile").getByRole("textbox", { name: "Bio", exact: true }).fill("Kept as typed");
  await block(page, "profile").getByRole("button", { name: "Add channel" }).click();
  await header(page).getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Profile › Channel 3: enter the handle." })).toBeVisible();
  const handle = channel(page, 3).getByRole("textbox", { name: "Channel 3 handle" });
  await expect(handle).toHaveAttribute("aria-invalid", "true");
  await expect(handle).toBeFocused();
  await expectEditing(page, pageKey);
  await expect(block(page, "profile").getByRole("textbox", { name: "Bio", exact: true })).toHaveValue("Kept as typed");
  expect(writes).toHaveLength(0);
  await channel(page, 3).getByRole("button", { name: "Remove channel 3" }).click();
  await saveRecord(page, pageKey);
  await expect.poll(async () => (await influencerRow()).bio).toBe("Kept as typed");
  expect(await channelRows()).toHaveLength(2);
});

databaseTest("a role with Marketing read access only sees no Edit", async ({ page }) => {
  await seedInfluencers();
  await mockBrowserAuth(page, { userId: readOnly().id });
  await openInfluencer(page);
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(header(page).locator(`[data-header-action="${pageKey}.edit"]`)).toHaveCount(0);
  await expect(header(page).getByRole("button", { name: "Star Synthetic Sunny Eats" })).toBeDisabled();
  await expectNoCardEdit(page, cards);
  await expect(page.locator(`section[aria-label="At a glance"] .glance-tile`)).toHaveCount(5);
});

// The API refuses changes to an archived influencer: Restore comes first.
test("an archived influencer has no Edit until restored", async ({ page }) => {
  await seedInfluencers();
  await browserDb((db) => db.update(s.influencers).set({ archivedAt: new Date() }).where(eq(s.influencers.id, quietId)));
  await openInfluencer(page, quietId, "Synthetic Quiet Creator");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await choose(header(page).getByRole("combobox", { name: "More", exact: true }), { label: "Restore" });
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
});

test("the star marks and unmarks a favorite without Edit, and Save changes leaves it as starred", async ({ page }) => {
  await seedInfluencers();
  await openInfluencer(page);
  const star = (name: "Star" | "Unstar") => header(page).getByRole("button", { name: `${name} Synthetic Sunny Eats` });
  await star("Star").click();
  await expect(star("Unstar")).toBeVisible();
  await expect.poll(async () => (await influencerRow()).favorite).toBe(true);
  await star("Unstar").click();
  await expect(star("Star")).toBeVisible();
  await expect.poll(async () => (await influencerRow()).favorite).toBe(false);
  // Starred during Edit: the save sends only the typed change.
  await editRecord(page, pageKey);
  await star("Star").click();
  await expect(star("Unstar")).toBeVisible();
  await block(page, "profile").getByRole("textbox", { name: "Area", exact: true }).fill("Queens");
  await saveRecord(page, pageKey);
  await expect.poll(async () => (await influencerRow()).area).toBe("Queens");
  expect((await influencerRow()).favorite).toBe(true);
  await expect(star("Unstar")).toBeVisible();
});

test("with unsaved changes, leaving the page or Cancel asks first", async ({ page }) => {
  await seedInfluencers();
  await openInfluencer(page);
  await editRecord(page, pageKey);
  const bio = block(page, "profile").getByRole("textbox", { name: "Bio", exact: true });
  await bio.fill("Not saved yet");
  await sidebarLink(page).click();
  await answerDialog(page, "Keep editing");
  await expect(page).toHaveURL(new RegExp(`#/marketing/influencers/${sunnyId}$`));
  await expect(bio).toHaveValue("Not saved yet");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(block(page, "profile")).toContainText("Street food.");
  await editRecord(page, pageKey);
  await block(page, "profile").getByRole("textbox", { name: "Area", exact: true }).fill("Not saved");
  await sidebarLink(page).click();
  await answerDialog(page, "Discard");
  await expect(page).not.toHaveURL(/#\/marketing\/influencers\//);
  const row = await influencerRow();
  expect(row.bio).toBe("Street food.");
  expect(row.area).toBe("Brooklyn");
});

test("the influencer page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await seedInfluencers();
  await openInfluencer(page);
  await editRecord(page, pageKey);
  // A channel of another platform adds its profile link to the row.
  await block(page, "profile").getByRole("button", { name: "Add channel" }).click();
  await choose(channel(page, 3).getByRole("combobox", { name: "Channel 3 platform" }), "Other");
  await expect(channel(page, 3).getByRole("textbox", { name: "Channel 3 link" })).toBeVisible();
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["at-a-glance", "profile", "facts", "notes"]) await expectNoCrowding(block(page, id));
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const id of ["at-a-glance", "profile", "facts", "notes"]) await expectNoCrowding(block(page, id));
  await cancelEditing(page);
});
