import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Every secondary button is the outline button, menus that act (Documents,
// More) and links included; form dropdowns and filter pills keep their look.
test.use({ viewport: { width: 1280, height: 800 } });

const proposalId = "f0000000-0000-4000-8000-000000000976";
const menu = (page: Page, name: string) => page.locator("#main-content").getByRole("combobox", { name, exact: true }).first();

const lookOf = (element: Locator) => element.evaluate((node) => {
  const style = getComputedStyle(node);
  return {
    border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`, radius: style.borderTopLeftRadius,
    height: Math.round(node.getBoundingClientRect().height), text: `${style.fontSize} ${style.fontWeight} ${style.color}`, fill: style.backgroundColor,
    outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
  };
});
type Look = Awaited<ReturnType<typeof lookOf>>;

// An outline button drawn beside the menu, to compare with.
async function outlineBeside(element: Locator): Promise<Locator> {
  await element.evaluate((node) => {
    const button = document.createElement("button");
    button.className = "btn btn-outline";
    button.id = "outline-reference";
    button.type = "button";
    button.textContent = "Reference";
    node.parentElement!.append(button);
  });
  return element.page().locator("#outline-reference");
}

async function expectSameLook(element: Locator, reference: Locator) {
  const page = element.page();
  const pair = async (): Promise<[Look, Look]> => [await lookOf(element), await lookOf(reference)];
  await page.mouse.move(0, 0);
  await expect(async () => { const [a, b] = await pair(); expect(a).toEqual(b); }).toPass();
  // Hover, once the color change has run.
  await reference.hover();
  await page.waitForFunction((node) => node!.getAnimations().length === 0, await reference.elementHandle());
  const hovered = await lookOf(reference);
  await element.hover();
  await expect.poll(() => lookOf(element)).toEqual(hovered);
  await page.mouse.move(0, 0);
  // The keyboard's focus ring. A key press first, so focus counts as the keyboard's.
  await page.keyboard.press("Shift");
  await reference.focus();
  const focused = await lookOf(reference);
  expect(focused.outline).not.toContain("none");
  await element.focus();
  await expect.poll(() => lookOf(element)).toEqual(focused);
}

for (const theme of ["light", "dark"] as const)
  test(`Documents and More look, hover and focus as the outline button does, in ${theme}`, async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    const beo = await browserDb(async (db) => {
      await db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", stage: "p_creation" });
      const [made] = await db.insert(s.beos).values({ eventId: fallGala().id }).returning();
      return made;
    });
    const eventPath = `/#/events/${fallGala().id}`;
    for (const [path, names] of [
      [eventPath, ["More"]],
      [`/#/proposals/${proposalId}`, ["Documents", "More"]],
      [`${eventPath}/beo/${beo.id}`, ["Documents", "More"]],
    ] as const)
      await test.step(path, async () => {
        await page.goto(path);
        await expect(menu(page, names[0])).toBeVisible();
        await page.evaluate((dark) => { if (dark) document.documentElement.dataset.theme = "dark"; }, theme === "dark");
        for (const name of names) {
          // A menu that acts keeps its arrow.
          await expect(menu(page, name).locator("svg")).toHaveCount(1);
          const reference = await outlineBeside(menu(page, name));
          await expectSameLook(menu(page, name), reference);
          await reference.evaluate((node) => node.remove());
        }
      });
    // The Staff directory's Export CSV, a plain button, is the same one.
    const more = await lookOf(menu(page, "More"));
    await page.goto("/#/staff");
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
    await page.evaluate((dark) => { if (dark) document.documentElement.dataset.theme = "dark"; }, theme === "dark");
    const csv = await lookOf(page.getByRole("button", { name: "Export CSV" }));
    for (const key of ["border", "radius", "height"] as const) expect(csv[key]).toBe(more[key]);
  });

test("filter pills and form dropdowns keep their own look, and the main button its height and corners", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/staff");
  const filter = await lookOf(page.locator("button.fb-select--filter").first());
  expect(filter).toMatchObject({ radius: "999px", height: 39 });
  expect(filter.text).toMatch(/^11px 400 /);
  const field = await lookOf(page.getByRole("combobox", { name: "Rows Per Page" }));
  expect(field).toMatchObject({ radius: "10px", height: 38 });
  expect(filter.border).toBe(field.border);

  await page.goto(`/#/events/${fallGala().id}`);
  const main = await lookOf(page.locator(".record-page-heading").getByRole("button", { name: "Edit", exact: true }));
  const more = await lookOf(menu(page, "More"));
  for (const key of ["radius", "height"] as const) expect(main[key]).toBe(more[key]);
  expect(main.text.split(" ").slice(0, 2)).toEqual(more.text.split(" ").slice(0, 2));
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
});
