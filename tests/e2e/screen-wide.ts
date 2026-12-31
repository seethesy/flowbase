import { expect, type Locator, type Page } from "@playwright/test";

// No sideways scroll: the page's scroll width is the window's width (less a
// scrollbar, where the browser draws one). A failure names the elements that
// stick out past the right edge (outside any scroll box). An absolutely placed
// element is cut only by a scroll box that is, or is inside, its positioning
// container, so hidden text in a table whose scroll box is not one is named.
export async function expectScreenWide(page: Page) {
  const { width, screen, wider } = await page.evaluate(() => {
    const screen = document.documentElement.clientWidth;
    const clipped = (element: Element) => {
      let free = getComputedStyle(element).position === "absolute";
      if (getComputedStyle(element).position === "fixed") return false;
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (free && style.position === "static") continue;
        if (style.overflowX !== "visible") return true;
        if (style.position === "fixed") return false;
        free = style.position === "absolute";
      }
      return false;
    };
    const wider = [...document.querySelectorAll("body *")]
      .filter((element) => element.getBoundingClientRect().right > screen + 1 && !clipped(element))
      .slice(0, 8)
      .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")} (${Math.round(element.getBoundingClientRect().right)}px)`);
    return { width: document.documentElement.scrollWidth, screen, wider };
  });
  expect(width, `wider than the screen: ${wider.join(", ")}`).toBe(screen);
}

// A table scrolls sideways inside its own scroll box, never the page: with the
// box scrolled to its end, the table's last column ends inside the box, the
// box inside the window, and the page still has no sideways scroll. Answers
// whether the box had anything to scroll.
export async function expectLastColumnInside(page: Page, table: Locator) {
  let scrolls = false;
  // Again until it holds: the table is drawn anew when the window's width changes.
  await expect(async () => {
    const edges = await table.evaluate((element) => {
      let box: Element = document.documentElement;
      for (let parent = element.parentElement; parent; parent = parent.parentElement)
        if (["auto", "scroll"].includes(getComputedStyle(parent).overflowX)) { box = parent; break; }
      const scrolls = box.scrollWidth > box.clientWidth + 1;
      box.scrollLeft = box.scrollWidth;
      const heads = element.querySelectorAll("thead th");
      const last = heads[heads.length - 1]!.getBoundingClientRect();
      const screen = document.documentElement.clientWidth;
      const frame = box === document.documentElement ? { left: 0, right: screen } : box.getBoundingClientRect();
      return { scrolls, last: { left: last.left, right: last.right }, box: { left: frame.left, right: frame.right }, screen };
    });
    expect(edges.last.right, "the last column ends inside its scroll box").toBeLessThanOrEqual(edges.box.right + 1);
    expect(edges.last.right, "the last column shows").toBeGreaterThan(edges.box.left);
    expect(edges.box.right, "the scroll box ends inside the window").toBeLessThanOrEqual(edges.screen + 1);
    scrolls = edges.scrolls;
  }).toPass({ timeout: 5_000 });
  await expectScreenWide(page);
  return scrolls;
}

// A column heading only screen readers get: in the accessibility tree by its
// name, and drawn inside its own heading cell, where it takes no room.
export async function expectHiddenHeading(table: Locator, name: string) {
  const heading = table.getByRole("columnheader", { name, exact: true });
  await expect(heading).toHaveCount(1);
  const inside = await heading.evaluate((cell) => {
    const text = cell.querySelector(".sr-only")!.getBoundingClientRect();
    const frame = cell.getBoundingClientRect();
    return text.left >= frame.left - 1 && text.right <= frame.right + 1 && text.width <= 1 && text.height <= 1;
  });
  expect(inside, `"${name}" stays in its heading cell`).toBe(true);
}
