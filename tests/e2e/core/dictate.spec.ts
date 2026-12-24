import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { expectNoCrowding } from "../no-crowding";
import { startEditing } from "../live-edit";
import { seedUsers } from "../../../worker/db/seed";

// Dictate is switched off (src/features/home/dictate-switch.ts): the action bar
// has no Dictate button on any page or for any role, no key or menu starts a
// dictation, and Help doesn't name it. Invented records.
const host = (page: Page) => page.locator("[data-action-bar]");
const slots = (page: Page) => host(page).locator("[data-bar-slot]").evaluateAll((buttons) => buttons.map((button) => (button as HTMLElement).dataset.barSlot));
const gala = fallGala();

// Counts every time the page asks for the microphone.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const counted = window as unknown as { microphoneAsks: number };
    counted.microphoneAsks = 0;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => {
        counted.microphoneAsks++;
        throw new DOMException("denied", "NotAllowedError");
      } },
    });
  });
});
const microphoneAsks = (page: Page) => page.evaluate(() => (window as unknown as { microphoneAsks: number }).microphoneAsks);

test("no page shows a Dictate button, and Taskify and the pinned record close the gap", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala] });
  for (const path of ["/#/", "/#/tasks/all", "/#/leads", `/#/events/${gala.id}`, "/#/documents"]) {
    await page.goto(path);
    await expect(host(page).locator("[data-bar-slot='collapse']")).toBeVisible();
    await expect.poll(() => slots(page), path).toEqual(["taskify", "taskify-menu", "pin", "collapse"]);
    await expect(host(page).locator(".action-bar__divider")).toHaveCount(2);
    await expectNoCrowding(host(page).locator(".action-bar"));
  }
});

for (const role of ["sales_manager", "kitchen_lead", "staff", "part_time_staff"] as const)
  test(`the bar has no Dictate button for the ${role.replaceAll("_", " ")} role`, async ({ page }) => {
    await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === role)!.id });
    await page.goto("/#/tasks");
    await expect(host(page).locator("[data-bar-slot='pin']")).toBeVisible();
    expect(await slots(page)).not.toContain("dictate");
  });

test("no key or menu starts a dictation, and Taskify and the pin menu work as before", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala] });
  await page.goto(`/#/events/${gala.id}`);
  const pin = host(page).locator("[data-bar-slot='pin']");
  await pin.click();
  await expect(pin).toHaveAccessibleName("Pinned: Fall gala");
  await pin.click();
  const pinMenu = page.getByRole("menu");
  await expect(pinMenu.locator(".pin-menu__head")).toHaveText("Fall gala");
  await expect(pinMenu.getByText(/dictat/i)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await host(page).locator("[data-bar-slot='taskify']").click();
  const taskifyMenu = host(page).getByRole("menu", { name: "Taskify" });
  await expect(taskifyMenu).toContainText("From Selection");
  await expect(taskifyMenu.getByText(/dictat/i)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(taskifyMenu).toHaveCount(0);

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const key of ["d", "m", "ControlOrMeta+Shift+d", "ControlOrMeta+Shift+m", "Alt+d"]) await page.keyboard.press(key);
  await expect(host(page).locator(".voice-strip__stop, .voice-panel")).toHaveCount(0);
  expect(await microphoneAsks(page)).toBe(0);
});

test("Help has no Dictate entry", async ({ page }) => {
  await page.goto("/#/help");
  await expect(page.locator("#main-content .shortcut-table")).toBeVisible();
  await expect(page.locator("#main-content").getByText(/\bdictat/i)).toHaveCount(0);
});

test("at 1280×800 the Dashboard has no crowding with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is a desktop tool.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/");
  await expect(host(page).locator(".action-bar")).toBeVisible();
  await expectNoCrowding(host(page).locator(".action-bar"));
  await startEditing(page);
  await expect(host(page)).toHaveCount(0);
  await expect(page.locator(".dashboard-cards [data-placeholder='card']")).toHaveCount(0);
  await expectNoCrowding(page.locator("[data-page-header='dashboard.home']"));
  await expectNoCrowding(page.locator(".dashboard-cards"));
});
