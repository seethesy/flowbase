import { test, expect, signInHere, type Page } from "../auth-fixture";
import { boxOf } from "../box";
import { expectNoCrowding } from "../no-crowding";
import { browserDb, seedInventory, seedLeads, seedRecords } from "../database";
import { chairs, fallGala, juniper, lead } from "../fixtures";
import { startEditing } from "../live-edit";
import { pageLoaded } from "../loading";
import { motionEnded } from "../settled";
import { taskInputSchema } from "../../../shared/tasks";
import { seedUsers } from "../../../worker/db/seed";
import { createTask } from "../../../worker/records/tasks/tasks";

// Moving the action bar: dragged by its handle or its closed icon, or with the
// arrow keys, anywhere in the page area and never out of it; it comes back
// there on a reload, for that person only.
const host = (page: Page) => page.locator("[data-action-bar]");
const bar = (page: Page) => host(page).locator(".action-bar");
const handle = (page: Page) => page.getByRole("button", { name: "Move the Actions bar. Drag, or use the arrow keys. Home puts it back." });
const icon = (page: Page) => page.getByRole("button", { name: /^Open the Actions bar/ });
const minimize = (page: Page) => bar(page).getByRole("button", { name: "Minimize", exact: true });
type Part = (page: Page) => ReturnType<typeof host>;
const box = (page: Page, part: Part = bar) => boxOf(part(page));

// The page area: beside the sidebar and under the top bar.
const pageArea = (page: Page) => page.evaluate(() => ({
  left: document.querySelector(".app-main")!.getBoundingClientRect().left,
  top: document.querySelector(".top-header")!.getBoundingClientRect().bottom,
  right: document.documentElement.clientWidth,
  bottom: window.innerHeight,
}));
async function expectInPageArea(page: Page, part: Part = bar) {
  const area = await pageArea(page);
  await expect.poll(async () => {
    const at = await box(page, part);
    return at.x >= area.left && at.y >= area.top && at.x + at.width <= area.right && at.y + at.height <= area.bottom;
  }).toBe(true);
}
async function drag(page: Page, part: Part, to: { x: number; y: number }) {
  await expect(part(page)).toBeVisible();
  const from = await box(page, part);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await expect(host(page)).toHaveAttribute("data-dragging", "");
  await page.mouse.up();
  await expect(host(page)).not.toHaveAttribute("data-dragging", "");
}
const expectTopRight = async (page: Page) => {
  const area = await pageArea(page);
  await expect.poll(async () => {
    const at = await box(page);
    return at.y - area.top < 24 && area.right - at.x - at.width < 24;
  }).toBe(true);
};
const open = async (page: Page) => {
  await page.goto("/#/tasks/all");
  await expect(bar(page)).toBeVisible();
  // Where it rests once it has slid in.
  await bar(page).evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
};

test("the handle drags the bar to the top right, and a reload shows it there", async ({ page }) => {
  await open(page);
  await drag(page, handle, { x: page.viewportSize()!.width - 2, y: 2 });
  await expectTopRight(page);
  await expectInPageArea(page);
  await page.reload();
  await expect(bar(page)).toBeVisible();
  await expectTopRight(page);
});

test("Minimize turns the bar into a round icon at the same place; dragging the icon moves it and a plain press opens the bar there", async ({ page }) => {
  await open(page);
  const { width, height } = page.viewportSize()!;
  await drag(page, handle, { x: width * 0.6, y: height * 0.4 });
  const before = await box(page);
  await minimize(page).hover();
  await expect(minimize(page).locator(".action-bar__label")).toBeVisible();
  await expect(minimize(page).locator(".action-bar__label")).toHaveText("Minimize (Ctrl+J)");
  await minimize(page).click();
  await expect(bar(page)).toHaveCount(0);
  await expect.poll(async () => Math.round((await box(page, icon)).height)).toBe(33);
  const closed = await box(page, icon);
  expect(Math.round(closed.width)).toBe(33);
  expect(Math.abs(closed.x + closed.width / 2 - before.x - before.width / 2)).toBeLessThan(10);
  expect(Math.abs(closed.y + closed.height / 2 - before.y - before.height / 2)).toBeLessThan(10);

  // A drag doesn't open it.
  await drag(page, icon, { x: width * 0.5, y: height * 0.7 });
  const moved = await box(page, icon);
  expect(moved.y - closed.y).toBeGreaterThan(100);
  await expect(bar(page)).toHaveCount(0);
  await icon(page).click();
  await expect(bar(page)).toBeVisible();
  await expect.poll(async () => { const at = await box(page); return Math.abs(at.y + at.height / 2 - moved.y - moved.height / 2); }).toBeLessThan(10);
});

test("the bar can't go under the sidebar or the top bar or off the window, and moves back in when the window shrinks", async ({ page, isMobile }) => {
  test.skip(isMobile, "The window changes size on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  // Its height on a desktop.
  await expect.poll(async () => Math.abs((await box(page)).height - 39.6)).toBeLessThan(0.6);
  for (const to of [{ x: 2, y: 400 }, { x: 2, y: 2 }, { x: 1278, y: 798 }]) {
    await drag(page, handle, to);
    await expectInPageArea(page);
  }
  await page.setViewportSize({ width: 900, height: 520 });
  await expectInPageArea(page);
});

test("the handle's arrow keys move the bar and Home puts it back at the bottom centre", async ({ page }) => {
  await open(page);
  const start = await box(page);
  await handle(page).focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => Math.round(start.y - (await box(page)).y)).toBeGreaterThanOrEqual(8);
  await page.keyboard.press("Shift+ArrowUp");
  await expect.poll(async () => Math.round(start.y - (await box(page)).y)).toBeGreaterThanOrEqual(72);
  await expect(handle(page)).toBeFocused();
  await page.keyboard.press("Home");
  await expect.poll(async () => { const at = await box(page); return Math.abs(at.y - start.y) + Math.abs(at.x - start.x); }).toBeLessThan(2);
  await expect(handle(page)).toBeFocused();
});

test("someone else on the same browser has the bar where they left it", async ({ page }) => {
  await open(page);
  await drag(page, handle, { x: page.viewportSize()!.width - 2, y: 2 });
  await expectTopRight(page);
  await signInHere(page, seedUsers.find((user) => user.role === "kitchen_lead")!.id);
  await expect(host(page)).not.toHaveAttribute("data-placed", "");
  await expect.poll(async () => { const at = await box(page); return page.viewportSize()!.height - at.y - at.height; }).toBeLessThan(80);
});

test("near the top right the Taskify menu opens below the bar, all of it on screen", async ({ page, isMobile }) => {
  test.skip(isMobile, "On a phone the menu is a bottom sheet.");
  await open(page);
  await drag(page, handle, { x: page.viewportSize()!.width - 2, y: 2 });
  await bar(page).locator("[data-bar-slot='taskify-menu']").click();
  const menu = host(page).getByRole("menu", { name: "Taskify" });
  await expect(menu).toBeVisible();
  // Where it rests once it has slid in.
  await menu.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
  const at = (await menu.boundingBox())!;
  const above = await box(page);
  expect(at.y).toBeGreaterThanOrEqual(above.y + above.height);
  expect(at.x + at.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(at.y + at.height).toBeLessThanOrEqual(page.viewportSize()!.height);
});

test("the moved bar isn't crowded at 1280×800 or on a phone, and leaves the page to the editor", async ({ page, isMobile }) => {
  test.skip(isMobile, "Sets its own window sizes.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await expectNoCrowding(bar(page));
  await drag(page, handle, { x: 1278, y: 2 });
  await expectNoCrowding(bar(page));
  await startEditing(page);
  await expect(host(page)).toHaveCount(0);
  await expectNoCrowding(page.locator("#main-content"));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(bar(page)).toBeVisible();
  await expectNoCrowding(bar(page));
  await expectInPageArea(page);
});

test.describe("by touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a finger drags the bar without scrolling the page, and taps the closed icon by its 44px area", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Touches are sent through Chromium's own protocol.");
    await open(page);
    const touches = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
      touches.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    const from = await box(page, handle);
    const x = from.x + from.width / 2;
    const y = from.y + from.height / 2;
    await touch("touchStart", x, y);
    for (let step = 1; step <= 5; step += 1) await touch("touchMove", x, y - step * 80);
    await touch("touchEnd");
    await expect.poll(async () => Math.round(from.y - (await box(page, handle)).y)).toBeGreaterThan(300);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expectInPageArea(page);

    // The click a browser may send after a drag is ignored for a moment, so
    // Minimize is pressed until it takes.
    await expect(async () => {
      if (await minimize(page).isVisible()) await minimize(page).click({ timeout: 1_000 });
      await expect(icon(page)).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 5_000 });
    await expect.poll(async () => Math.round((await box(page, icon)).width)).toBe(33);
    const closed = await box(page, icon);
    // Beside the circle, inside its tap area.
    expect(await page.evaluate(([left, top]) => Boolean(document.elementFromPoint(left, top)?.closest(".action-bar-icon")), [closed.x - 4, closed.y + closed.height / 2])).toBe(true);
    await expectInPageArea(page, icon);
  });
});

// On a phone the bar steps aside while it would be in the way, and the page
// ends above it.
test.describe("out of the way on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const search = (page: Page) => page.getByRole("textbox", { name: "Search leads" });
  const toEnd = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  // The buttons, links, fields and page numbers that lie under the bar.
  const covered = (page: Page) => page.evaluate(() => {
    const over = document.querySelector("[data-action-bar] > *")!.getBoundingClientRect();
    return [...document.querySelectorAll<HTMLElement>("#main-content :is(a, button, input, .pagination span), .app-footer span")]
      .filter((element) => element.checkVisibility({ visibilityProperty: true }))
      .filter((element) => {
        const at = element.getBoundingClientRect();
        return at.width > 0 && at.left < over.right && at.right > over.left && at.top < over.bottom && at.bottom > over.top;
      })
      .map((element) => element.getAttribute("aria-label") ?? element.textContent ?? "");
  });

  test("at the end of a page no button, link or page number is under the bar", async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await seedInventory({ items: Array.from({ length: 12 }, (_, n) => ({ ...chairs(), id: `d0000000-0000-4000-8000-0000000009${10 + n}`, name: `Synthetic chair ${n + 1}`, item: `Synthetic chair ${n + 1}`, code: `SYN-${n + 1}` })) });
    await browserDb(async (db) => {
      for (let n = 1; n <= 12; n++) await createTask(db, null, taskInputSchema.parse({ title: `Synthetic task ${n}`, managerIds: [seedUsers[0].id] }));
    });
    for (const path of ["/tasks/all", "/inventory", "/profile", `/events/${fallGala().id}`]) {
      await test.step(path, async () => {
        await page.goto(`/#${path}`);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeAttached();
        await pageLoaded(page);
        await expect(async () => {
          await toEnd(page);
          await expect(bar(page)).toBeVisible({ timeout: 2_000 });
          await motionEnded(host(page));
          expect(await covered(page)).toEqual([]);
        }).toPass({ timeout: 15_000 });
      });
    }
  });

  test("the slide-in menu and a drawer send the bar away until they close", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Open Navigation" }).click();
    await expect(page.locator(".sidebar")).toHaveClass(/mobile-open/);
    await expect(bar(page)).toBeHidden();
    await page.getByRole("button", { name: "Close Mobile Navigation" }).click();
    await expect(bar(page)).toBeVisible();
    await page.getByRole("button", { name: "Search Anything" }).click();
    await expect(page.getByRole("dialog", { name: "Search Your Workspace" })).toBeVisible();
    await expect(bar(page)).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(bar(page)).toBeVisible();
  });

  test("a field with the focus sends the bar away, and a minimized bar comes back minimized", async ({ page }) => {
    await seedLeads([lead()]);
    await page.goto("/#/leads");
    await expect(bar(page)).toBeVisible();
    await search(page).focus();
    await expect(bar(page)).toBeHidden();
    await search(page).blur();
    await expect(bar(page)).toBeVisible();
    await minimize(page).click();
    await expect(icon(page)).toBeVisible();
    await search(page).focus();
    await expect(icon(page)).toBeHidden();
    await search(page).blur();
    await expect(icon(page)).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
  });

  test("scrolling down sends the bar away and scrolling up brings it back", async ({ page }) => {
    await open(page);
    // A page four screens long, whatever the list holds, and a clock that is
    // still, so the page never comes to rest between two steps.
    await page.evaluate(() => { document.getElementById("main-content")!.style.minHeight = "400vh"; });
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1_000);
    await page.evaluate(() => window.scrollTo(0, 600));
    await expect(host(page)).toHaveAttribute("data-away", "scroll");
    await page.evaluate(() => window.scrollTo(0, 500));
    await expect(host(page)).not.toHaveAttribute("data-away", "scroll");
    await page.evaluate(() => window.scrollTo(0, 900));
    await expect(host(page)).toHaveAttribute("data-away", "scroll");
    await page.clock.resume();
    await expect(host(page)).not.toHaveAttribute("data-away", "scroll");
    await expect(bar(page)).toBeVisible();
  });

  test("the buttons that scroll the page rise above a bar moved under them", async ({ page }) => {
    await open(page);
    await page.evaluate(() => { document.getElementById("main-content")!.style.minHeight = "400vh"; });
    const down = page.getByRole("button", { name: "Jump to Bottom" });
    await expect(down).toBeVisible();
    await drag(page, handle, { x: 380, y: 740 });
    await expect(async () => {
      const [button, at] = [await boxOf(down), await box(page)];
      expect(at.x + at.width).toBeGreaterThan(button.x);
      expect(button.y + button.height).toBeLessThanOrEqual(at.y);
    }).toPass({ timeout: 5_000 });
  });

  test.describe("with reduced motion", () => {
    test.use({ reducedMotion: "reduce" });

    test("the bar goes and comes back without sliding", async ({ page }) => {
      await seedLeads([lead()]);
      await page.goto("/#/leads");
      await expect(bar(page)).toBeVisible();
      const moving = () => host(page).evaluate((element) => element.getAnimations({ subtree: true }).length);
      await search(page).focus();
      await expect(bar(page)).toBeHidden();
      expect(await moving()).toBe(0);
      await search(page).blur();
      await expect(bar(page)).toBeVisible();
      expect(await moving()).toBe(0);
    });
  });
});
