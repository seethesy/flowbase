import { expect, type Locator } from "@playwright/test";

// A pop-up (a dropdown list, the Salespeople list, an ⓘ hint) seen the way a
// person sees it: wholly inside the window, drawn above everything (a dialog
// included) and not cut off by a scrolling box around it. Playwright's
// toBeVisible passes for a list hidden under a dialog, so expectOnTop asks the
// browser what is drawn at the pop-up's centre and near each corner. A hint
// takes no pointer events, so they are turned on while it is checked.
export async function expectOnTop(popup: Locator) {
  await expect(popup).toBeVisible();
  const problems = await popup.evaluate((element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    const out: string[] = [];
    if (box.left < 0 || box.top < 0 || box.right > window.innerWidth || box.bottom > window.innerHeight)
      out.push(`outside the window: ${JSON.stringify(box)}`);
    const before = element.style.pointerEvents;
    element.style.pointerEvents = "auto";
    // Clear of rounded corners, which take no hits.
    const inset = 6;
    const points: [string, number, number][] = [
      ["centre", box.left + box.width / 2, box.top + box.height / 2],
      ["top left", box.left + inset, box.top + inset],
      ["top right", box.right - inset, box.top + inset],
      ["bottom left", box.left + inset, box.bottom - inset],
      ["bottom right", box.right - inset, box.bottom - inset],
    ];
    for (const [name, x, y] of points) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || !element.contains(hit)) out.push(`${name} shows ${hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : "nothing"}`);
    }
    element.style.pointerEvents = before;
    return out;
  });
  expect(problems, "the pop-up is covered, clipped or outside the window").toEqual([]);
}

// The pop-up opens against its control: under it (or above it when there is
// no room below), within `gap` px, and starting at its left edge.
export async function expectNextTo(popup: Locator, control: Locator, gap = 12) {
  const list = (await popup.boundingBox())!;
  const box = (await control.boundingBox())!;
  const under = list.y - (box.y + box.height);
  const over = box.y - (list.y + list.height);
  expect(Math.min(Math.abs(under), Math.abs(over)), "distance from its control").toBeLessThanOrEqual(gap);
  expect(Math.abs(list.x - box.x), "left edge against its control").toBeLessThanOrEqual(gap);
}
