import type { Page } from "@playwright/test";
import { boxOf } from "../box";
import { test, expect } from "../auth-fixture";
import { motionEnded } from "../settled";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// The sidebar slides between wide and the icon rail when the person collapses
// or expands it, the page's left edge moving with it; on a phone it slides in
// from the left and back out. The first load, a reload and reduce motion show
// it at once. Its foot holds three bordered icon buttons, Collapse sidebar,
// Settings and Help: side by side while it is wide, stacked on the rail, and
// sliding between the two with the sidebar.

const tools = (page: Page) => page.locator("aside.sidebar .sidebar-tool");
type Box = { x: number; y: number; width: number; height: number };
const toolBoxes = (page: Page): Promise<Box[]> =>
  tools(page).evaluateAll((all) => all.map((tool) => {
    const { x, y, width, height } = tool.getBoundingClientRect();
    return { x, y, width, height };
  }));
// Side by side: one line, left to right, with room between.
function expectRow(boxes: Box[]) {
  expect(boxes).toHaveLength(3);
  for (const box of boxes) expect(Math.abs(box.y - boxes[0].y)).toBeLessThanOrEqual(0.5);
  expect(boxes[1].x - (boxes[0].x + boxes[0].width)).toBeGreaterThanOrEqual(6);
  expect(boxes[2].x - (boxes[1].x + boxes[1].width)).toBeGreaterThanOrEqual(6);
}
// Stacked: one column, top to bottom, with room between.
function expectStack(boxes: Box[]) {
  expect(boxes).toHaveLength(3);
  for (const box of boxes) expect(Math.abs(box.x - boxes[0].x)).toBeLessThanOrEqual(0.5);
  expect(boxes[1].y - (boxes[0].y + boxes[0].height)).toBeGreaterThanOrEqual(6);
  expect(boxes[2].y - (boxes[1].y + boxes[1].height)).toBeGreaterThanOrEqual(6);
}
// Presses the button named `name` and reads where the three buttons are on
// every frame for `ms`.
function pressAndTrack(page: Page, name: string, ms = 450): Promise<{ at: number; boxes: Box[] }[]> {
  return page.evaluate(
    ({ name, ms }) =>
      new Promise<{ at: number; boxes: { x: number; y: number; width: number; height: number }[] }[]>((resolve) => {
        const frames: { at: number; boxes: { x: number; y: number; width: number; height: number }[] }[] = [];
        const start = performance.now();
        document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!.click();
        const frame = () => {
          frames.push({
            at: performance.now() - start,
            boxes: [...document.querySelectorAll("aside.sidebar .sidebar-tool")].map((tool) => {
              const { x, y, width, height } = tool.getBoundingClientRect();
              return { x, y, width, height };
            }),
          });
          if (performance.now() - start < ms) requestAnimationFrame(frame);
          else resolve(frames);
        };
        requestAnimationFrame(frame);
      }),
    { name, ms },
  );
}

type Sample = { at: number; width: number; right: number; pageLeft: number; tallest: number };

// Presses the button named `name` and reads the sidebar on every frame for
// `ms`: its width and right edge, the page area's left edge, and the tallest
// label measured in lines (a label that wrapped reads 2 or more).
function pressAndSample(page: Page, name: string, ms = 450): Promise<Sample[]> {
  return page.evaluate(
    ({ name, ms }) =>
      new Promise<Sample[]>((resolve) => {
        const samples: Sample[] = [];
        const read = (start: number) => {
          const sidebar = document.querySelector<HTMLElement>("aside.sidebar")!.getBoundingClientRect();
          const main = document.querySelector<HTMLElement>(".app-main")!.getBoundingClientRect();
          let tallest = 0;
          for (const label of document.querySelectorAll<HTMLElement>("aside.sidebar .primary-nav a > .sidebar-text, aside.sidebar .secondary-nav a > .sidebar-text")) {
            const size = parseFloat(getComputedStyle(label).fontSize);
            tallest = Math.max(tallest, Math.floor(label.scrollHeight / (size * 1.25)));
          }
          samples.push({ at: performance.now() - start, width: sidebar.width, right: sidebar.right, pageLeft: main.left, tallest });
        };
        const button = document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
        const start = performance.now();
        button.click();
        const frame = () => {
          read(start);
          if (performance.now() - start < ms) requestAnimationFrame(frame);
          else resolve(samples);
        };
        requestAnimationFrame(frame);
      }),
    { name, ms },
  );
}

test.describe("on a desktop", () => {
  test.skip(({ isMobile }) => isMobile, "Phones open the sidebar as a drawer instead.");
  test.use({ viewport: { width: 1400, height: 900 }, reducedMotion: "no-preference" });

  test("collapsing slides the sidebar to the icon rail in about 220 ms, labels on one line, the page edge with it", async ({ page }) => {
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar).not.toHaveClass(/collapsed/);
    await expect(sidebar.getByRole("link", { name: "Events" }).first()).toBeVisible();

    const collapsing = await pressAndSample(page, "Collapse Sidebar");
    // Part way: between wide and narrow.
    expect(collapsing.some((sample) => sample.width > 80 && sample.width < 230)).toBe(true);
    // Narrow by about 220 ms (with room for a slow frame), not at once.
    const narrow = collapsing.find((sample) => sample.width <= 68.5)!;
    expect(narrow.at).toBeGreaterThan(120);
    expect(narrow.at).toBeLessThan(400);
    for (const sample of collapsing) {
      // The page's left edge moves with the sidebar's right edge.
      expect(Math.abs(sample.pageLeft - sample.right)).toBeLessThanOrEqual(1.5);
      // No label wraps onto a second line.
      expect(sample.tallest).toBeLessThanOrEqual(1);
    }
    await expect(sidebar).toHaveClass(/collapsed/);
    await expect(sidebar.locator(".logo-text")).toBeHidden();
    await expect(sidebar.locator(".nav-label")).toBeHidden();

    // Expanding plays it back, the labels fading in once there is room.
    const expanding = await pressAndSample(page, "Expand Sidebar");
    expect(expanding.some((sample) => sample.width > 80 && sample.width < 230)).toBe(true);
    for (const sample of expanding) {
      expect(Math.abs(sample.pageLeft - sample.right)).toBeLessThanOrEqual(1.5);
      expect(sample.tallest).toBeLessThanOrEqual(1);
    }
    expect(expanding.at(-1)!.width).toBe(240);
    await expect(sidebar.locator(".logo-text")).toBeVisible();
    await expect(sidebar.getByText("WORKSPACE")).toBeVisible();
  });

  test("the foot shows Collapse sidebar, Settings and Help as bordered icon buttons: side by side when wide, stacked on the rail", async ({ page }) => {
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar).not.toHaveClass(/collapsed/);
    await expect(tools(page)).toHaveCount(3);
    // In this order, each an icon with a border and no words, named for hover
    // (Collapse with its shortcut's keys after its name) and a screen reader.
    const named = async () => tools(page).evaluateAll((all) => all.map((tool) =>
      [tool.getAttribute("aria-label"), (tool.getAttribute("title") ?? "").replace(/ \([^)]+\)$/, ""), (tool.textContent ?? "").trim()]));
    expect(await named()).toEqual([["Collapse Sidebar", "Collapse Sidebar", ""], ["Settings", "Settings", ""], ["Help", "Help", ""]]);
    await expect(tools(page).first()).toHaveAttribute("title", /^Collapse Sidebar \(.+\)$/);
    for (const tool of await tools(page).all()) {
      await expect(tool).toBeVisible();
      await expect(tool.locator("svg")).toBeVisible();
      await expect(tool).toHaveCSS("border-top-width", "1px");
      await expect(tool).toHaveCSS("border-top-style", "solid");
      expect((await tool.boundingBox())!.width).toBe(36);
      expect((await tool.boundingBox())!.height).toBe(36);
    }
    await expect(page.getByRole("button", { name: "Collapse Sidebar" })).toBeVisible();
    const foot = page.getByRole("navigation", { name: "Settings and Help" });
    await expect(foot.getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("href", "#/settings");
    await expect(foot.getByRole("link", { name: "Help", exact: true })).toHaveAttribute("href", "#/help");
    expectRow(await toolBoxes(page));
    // They sit above the profile, inside the sidebar.
    const side = (await sidebar.boundingBox())!;
    const profile = (await sidebar.locator(".profile").boundingBox())!;
    for (const box of await toolBoxes(page)) {
      expect(box.x).toBeGreaterThanOrEqual(side.x);
      expect(box.x + box.width).toBeLessThanOrEqual(side.x + side.width);
      expect(box.y + box.height).toBeLessThanOrEqual(profile.y);
    }

    await page.getByRole("button", { name: "Collapse Sidebar" }).click();
    await expect(sidebar).toHaveClass(/collapsed/);
    await expect.poll(() => sidebar.evaluate((element) => element.getBoundingClientRect().width)).toBe(68);
    await motionEnded(sidebar);
    // The same three, in the same order, one under the other; Collapse is now Expand.
    expect(await named()).toEqual([["Expand Sidebar", "Expand Sidebar", ""], ["Settings", "Settings", ""], ["Help", "Help", ""]]);
    const stacked = await toolBoxes(page);
    expectStack(stacked);
    const rail = (await sidebar.boundingBox())!;
    const profileOnRail = (await sidebar.locator(".profile").boundingBox())!;
    for (const box of stacked) {
      // Centred on the rail.
      expect(Math.abs(box.x + box.width / 2 - (rail.x + rail.width / 2))).toBeLessThanOrEqual(1);
      expect(box.y + box.height).toBeLessThanOrEqual(profileOnRail.y);
    }

    // Settings opens the person's own settings and Help opens Help & resources.
    await foot.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(foot.getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "page");
    await foot.getByRole("link", { name: "Help", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Help & Resources", level: 1 })).toBeVisible();
    await expect(sidebar).toHaveClass(/collapsed/);
  });

  test("collapsing and expanding slides the three buttons between their row and their stack", async ({ page }) => {
    await page.goto("/#/");
    await expect(page.locator("aside.sidebar")).not.toHaveClass(/collapsed/);
    await expect(tools(page)).toHaveCount(3);
    const row = await toolBoxes(page);
    expectRow(row);

    const collapsing = await pressAndTrack(page, "Collapse Sidebar");
    const stack = collapsing.at(-1)!.boxes;
    expectStack(stack);
    // The stack grows up from the row's place: Help ends where it was, under
    // Settings, under Collapse.
    expect(Math.abs(stack[2].y - row[2].y)).toBeLessThanOrEqual(1);
    expect(stack[0].y).toBeLessThan(row[0].y - 60);
    // Part way, Settings and Help are between their two places, left of where
    // they sat in the row and right of the stack, with Collapse part of the way up.
    const between = (frame: { boxes: Box[] }, index: number) =>
      frame.boxes[index].x < row[index].x - 2 && frame.boxes[index].x > stack[index].x + 2;
    expect(collapsing.some((frame) => between(frame, 1) && between(frame, 2)
      && frame.boxes[0].y < row[0].y - 2 && frame.boxes[0].y > stack[0].y + 2)).toBe(true);
    // In place by about 220 ms (with room for a slow frame), not at once.
    const settled = collapsing.find((frame) => frame.boxes.every((box, index) => Math.abs(box.x - stack[index].x) < 0.5 && Math.abs(box.y - stack[index].y) < 0.5))!;
    expect(settled.at).toBeGreaterThan(120);
    expect(settled.at).toBeLessThan(400);
    // They keep their size and their order all the way.
    for (const frame of collapsing) {
      for (const box of frame.boxes) expect(Math.round(box.width)).toBe(36);
      expect(frame.boxes[1].x + frame.boxes[1].y).toBeGreaterThan(frame.boxes[0].x + frame.boxes[0].y);
      expect(frame.boxes[2].x + frame.boxes[2].y).toBeGreaterThan(frame.boxes[1].x + frame.boxes[1].y);
    }

    // Expanding plays it back.
    const expanding = await pressAndTrack(page, "Expand Sidebar");
    expect(expanding.some((frame) => frame.boxes[2].x > stack[2].x + 2 && frame.boxes[2].x < row[2].x - 2)).toBe(true);
    const back = expanding.at(-1)!.boxes;
    expectRow(back);
    for (const [index, box] of back.entries()) expect(Math.abs(box.x - row[index].x)).toBeLessThanOrEqual(0.5);
  });

  test("reloading with the sidebar collapsed shows it collapsed without sliding", async ({ page }) => {
    await page.goto("/#/");
    await page.getByRole("button", { name: "Collapse Sidebar" }).click();
    await expect.poll(() => page.locator("aside.sidebar").evaluate((element) => element.getBoundingClientRect().width)).toBe(68);
    await page.reload();
    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar).toHaveClass(/collapsed/);
    // No slide is armed until the person toggles it.
    await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-motion/);
    await expect(sidebar).toHaveCSS("transition-duration", "0s");
    await expect(page.locator(".app-main")).toHaveCSS("transition-duration", "0s");
    expect(await sidebar.evaluate((element) => element.getBoundingClientRect().width)).toBe(68);
    // The three buttons are already stacked, and stay put.
    await expect(tools(page).first()).toHaveCSS("transition-property", /^(?!.*transform)/);
    expectStack(await toolBoxes(page));
  });

  test("at 1280×800 the sidebar's links don't crowd, collapsed or expanded", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    // 1280 wide opens expanded only when the person chose it; start from either.
    const collapsed = /collapsed/.test((await sidebar.getAttribute("class")) ?? "");
    const foot = page.getByRole("navigation", { name: "Settings and Help" });
    await page.getByRole("button", { name: collapsed ? "Expand Sidebar" : "Collapse Sidebar" }).click();
    await expect(page.getByRole("button", { name: collapsed ? "Collapse Sidebar" : "Expand Sidebar" })).toBeVisible();
    await motionEnded(sidebar);
    await expectNoCrowding(sidebar);
    await expectNoCrowding(foot, 6);
    await page.getByRole("button", { name: collapsed ? "Collapse Sidebar" : "Expand Sidebar" }).click();
    await expect(page.getByRole("button", { name: collapsed ? "Expand Sidebar" : "Collapse Sidebar" })).toBeVisible();
    await motionEnded(sidebar);
    await expectNoCrowding(sidebar);
    await expectNoCrowding(foot, 6);
  });

  test("on the Dashboard at 1280×800 the collapsed sidebar's buttons don't crowd, and the editor takes the sidebar away and brings it back as it was", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar).toBeVisible();
    if (!/collapsed/.test((await sidebar.getAttribute("class")) ?? "")) await page.getByRole("button", { name: "Collapse Sidebar" }).click();
    await expect(sidebar).toHaveClass(/collapsed/);
    await motionEnded(sidebar);
    expectStack(await toolBoxes(page));
    await expectNoCrowding(sidebar);
    await expectNoCrowding(page.getByRole("navigation", { name: "Settings and Help" }), 6);
    // The editor shows the page without the sidebar.
    await startEditing(page);
    await expect(sidebar).toHaveCount(0);
    await expect(tools(page)).toHaveCount(0);
    await cancelEditing(page);
    // Back as the person left it: collapsed, the three stacked, nothing sliding.
    await expect(sidebar).toHaveClass(/collapsed/);
    await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-motion/);
    expectStack(await toolBoxes(page));
    await expectNoCrowding(sidebar);
    await expectNoCrowding(page.getByRole("navigation", { name: "Settings and Help" }), 6);
  });

  test("hovering a button names it, and the keyboard reaches the three in order", async ({ page }) => {
    await page.goto("/#/");
    await expect(page.locator("aside.sidebar")).not.toHaveClass(/collapsed/);
    for (const [index, name] of ["Collapse Sidebar", "Settings", "Help"].entries()) {
      const tool = tools(page).nth(index);
      await tool.hover();
      // The browser shows a hovered control's title: its name, and for Collapse its shortcut's keys.
      await expect(tool).toHaveAttribute("title", index === 0 ? /^Collapse Sidebar \(.+\)$/ : name);
      await expect(tool).toHaveAccessibleName(name);
      // Lit under the pointer.
      await expect.poll(() => tool.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
    }
    await page.getByRole("button", { name: "Collapse Sidebar" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("navigation", { name: "Settings and Help" }).getByRole("link", { name: "Settings", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("navigation", { name: "Settings and Help" }).getByRole("link", { name: "Help", exact: true })).toBeFocused();
  });
});

test.describe("with reduce motion", () => {
  test.skip(({ isMobile }) => isMobile, "Phones open the sidebar as a drawer instead.");
  test.use({ viewport: { width: 1400, height: 900 }, reducedMotion: "reduce" });

  test("collapsing is instant", async ({ page }) => {
    await page.goto("/#/");
    await expect(page.locator("aside.sidebar")).not.toHaveClass(/collapsed/);
    const samples = await pressAndSample(page, "Collapse Sidebar", 120);
    // Every frame after the press reads either wide or narrow, never between.
    expect(samples.every((sample) => sample.width === 240 || sample.width === 68)).toBe(true);
    expect(samples.at(-1)!.width).toBe(68);
  });

  test("the three buttons change places at once", async ({ page }) => {
    await page.goto("/#/");
    await expect(page.locator("aside.sidebar")).not.toHaveClass(/collapsed/);
    const row = await toolBoxes(page);
    expectRow(row);
    const frames = await pressAndTrack(page, "Collapse Sidebar", 120);
    const stack = frames.at(-1)!.boxes;
    expectStack(stack);
    // Every frame after the press shows them in the row or in the stack, never between.
    const at = (boxes: Box[], place: Box[]) => boxes.every((box, index) => Math.abs(box.x - place[index].x) < 0.5 && Math.abs(box.y - place[index].y) < 0.5);
    expect(frames.every((frame) => at(frame.boxes, row) || at(frame.boxes, stack))).toBe(true);
  });
});

test.describe("with the Animations switch off", () => {
  test.skip(({ isMobile }) => isMobile, "Phones open the sidebar as a drawer instead.");
  test.use({ viewport: { width: 1400, height: 900 }, reducedMotion: "no-preference" });

  test("the sidebar and its three buttons change places at once", async ({ page }) => {
    // The person's own switch, a row of Settings' General card.
    await page.goto("/#/settings");
    const animations = page.locator("#record-panel").getByRole("switch", { name: "Animations" });
    await expect(animations).toBeChecked();
    const saved = page.waitForResponse((response) => response.url().endsWith("/api/auth/animations") && response.request().method() === "PUT" && response.ok());
    await animations.click();
    await saved;
    await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
    await page.goto("/#/");
    await expect(page.locator("#main-content h1").first()).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-motion", "off");
    await expect(page.locator("aside.sidebar")).not.toHaveClass(/collapsed/);
    const row = await toolBoxes(page);
    expectRow(row);
    const frames = await pressAndTrack(page, "Collapse Sidebar", 120);
    const stack = frames.at(-1)!.boxes;
    expectStack(stack);
    const at = (boxes: Box[], place: Box[]) => boxes.every((box, index) => Math.abs(box.x - place[index].x) < 0.5 && Math.abs(box.y - place[index].y) < 0.5);
    expect(frames.every((frame) => at(frame.boxes, row) || at(frame.boxes, stack))).toBe(true);
    // The sidebar itself is wide or narrow, never between.
    await expect(page.locator("aside.sidebar")).toHaveCSS("transition-duration", "0s");
    await expect(tools(page).first()).toHaveCSS("transition-duration", "0s");
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "no-preference" });

  test("opening the menu slides the sidebar in from the left; closing slides it out", async ({ page }) => {
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    await expect(page.getByRole("button", { name: "Open Navigation" })).toBeVisible();
    const slide = (name: string) =>
      page.evaluate(
        (name) =>
          new Promise<{ left: number }[]>((resolve) => {
            const samples: { left: number }[] = [];
            const start = performance.now();
            document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!.click();
            const frame = () => {
              samples.push({ left: document.querySelector("aside.sidebar")!.getBoundingClientRect().left });
              if (performance.now() - start < 450) requestAnimationFrame(frame);
              else resolve(samples);
            };
            requestAnimationFrame(frame);
          }),
        name,
      );

    // The drawer has no collapse button, and Settings and Help stay links with their words.
    await expect(page.getByRole("button", { name: /(Collapse|Expand) Sidebar/ })).toHaveCount(0);
    await expect(tools(page)).toHaveCount(0);

    const opening = await slide("Open Navigation");
    expect(opening.some((sample) => sample.left < -10 && sample.left > -230)).toBe(true);
    expect(opening.at(-1)!.left).toBe(0);
    await expect(sidebar).toHaveClass(/mobile-open/);
    await expect(sidebar.getByRole("link", { name: "Events" }).first()).toBeVisible();
    const foot = sidebar.getByRole("navigation", { name: "Settings and Help" });
    await expect(foot).toHaveClass(/secondary-nav/);
    await expect(foot.getByRole("link")).toHaveText(["Settings", "Help & Resources"]);
    for (const link of await foot.getByRole("link").all()) {
      await expect(link).toBeInViewport();
      // A row as wide as the drawer's links, with its icon before its words.
      const box = (await link.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(42);
      expect(box.width).toBeGreaterThan(200);
      await expect(link.locator("svg")).toBeVisible();
      await expect(link).toHaveCSS("border-top-width", "0px");
    }
    await expect(page.getByRole("button", { name: /(Collapse|Expand) Sidebar/ })).toHaveCount(0);
    await expectNoCrowding(foot);

    const closing = await slide("Close Mobile Navigation");
    expect(closing.some((sample) => sample.left < -10 && sample.left > -230)).toBe(true);
    expect(closing.at(-1)!.left).toBeLessThanOrEqual(-240);
    await expect(sidebar).not.toHaveClass(/mobile-open/);
  });
});

test.describe("in a short window", () => {
  test.skip(({ isMobile }) => isMobile, "Phones open the sidebar as a drawer instead.");

  test("WORKSPACE keeps its height, the sidebar scrolls to every link, and the icon rail hides the label", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/#/");
    const sidebar = page.locator("aside.sidebar");
    const label = sidebar.locator(".nav-label");
    await expect(sidebar.getByRole("link", { name: "Events" }).first()).toBeVisible();
    const tall = (await label.boundingBox())!.height;
    expect(tall).toBeGreaterThan(8);
    await page.setViewportSize({ width: 1280, height: 620 });
    await expect.poll(async () => (await boxOf(label)).height).toBe(tall);
    // Nothing of its words is cut off.
    expect(await label.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 1280, height: 500 });
    await expect.poll(async () => (await boxOf(label)).height).toBe(tall);
    const links = sidebar.locator(".primary-nav a");
    expect(await links.count()).toBeGreaterThan(5);
    for (const link of await links.all()) {
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeInViewport({ ratio: 1 });
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(42);
    }
    // The three buttons at the foot keep their size and can be scrolled to as well.
    await expect(tools(page)).toHaveCount(3);
    for (const tool of await tools(page).all()) {
      await tool.scrollIntoViewIfNeeded();
      await expect(tool).toBeInViewport({ ratio: 1 });
      expect((await tool.boundingBox())!.height).toBe(36);
    }

    await page.getByRole("button", { name: "Collapse Sidebar" }).click();
    await expect(sidebar).toHaveClass(/collapsed/);
    await expect(label).toBeHidden();
    await expect.poll(async () => (await label.boundingBox())?.height ?? 0).toBeLessThanOrEqual(1);
  });
});
