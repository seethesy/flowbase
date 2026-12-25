import type { Page, Request, Route } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { caughtUp, requestEnded } from "../settled";
import { juniper } from "../fixtures";
import { seedRecords } from "../database";
import type { Client } from "../../../shared/core-records";
import { editRecord, recordHeader } from "../record-page";

// A draft, a late response or a finished save for one record must never
// land on another. Runs on the real stack with both clients seeded; responses are
// held and released by hand to force the races.
const alpha = juniper();
const beta: Client = {
  ...juniper(),
  id: "c0000000-0000-4000-8000-0000000000b2",
  name: "Glasshouse Group",
  contacts: [],
};

// Holds the matching requests until release() is called, then lets the mock API
// answer them.
async function hold(page: Page, pattern: RegExp, method = "GET") {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(pattern, async (route: Route) => {
    if (route.request().method() !== method) return route.fallback();
    await released;
    await route.fallback();
  });
  return release;
}
const exactly = (id: string) => new RegExp(`/api/clients/${id}$`);
const goTo = (page: Page, hash: string) =>
  page.evaluate((target) => (window.location.hash = target), hash);
function recordPuts(page: Page) {
  const puts: { url: string; body: { name?: string } }[] = [];
  page.on("request", (request: Request) => {
    if (request.method() === "PUT" && request.url().includes("/api/clients/"))
      puts.push({ url: request.url(), body: request.postDataJSON() });
  });
  return puts;
}
// The client page's one Edit, in its header: the name is edited in the title.
const editFacts = (page: Page) => editRecord(page, "clients.detail");
const nameInput = (page: Page) => recordHeader(page, "clients.detail").getByRole("textbox", { name: "Client Name" });
const saveChanges = (page: Page) => recordHeader(page, "clients.detail").getByRole("button", { name: "Save Changes", exact: true }).click();
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, level: 1 });

test("a delayed record never offers the previous record's data to edit", async ({
  page,
}) => {
  await seedRecords({ clients: [alpha, beta] });
  const puts = recordPuts(page);
  await page.goto(`/#/clients/${alpha.id}`);
  await expect(heading(page, alpha.name)).toBeVisible();

  const releaseBeta = await hold(page, exactly(beta.id));
  await goTo(page, `#/clients/${beta.id}`);
  // While Beta loads, Alpha's page and its Edit action are gone.
  await expect(heading(page, alpha.name)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);

  releaseBeta();
  await expect(heading(page, beta.name)).toBeVisible();
  // The page edits in place.
  await editFacts(page);
  await expect(nameInput(page)).toHaveValue(beta.name);
  await saveChanges(page);
  await expect(recordHeader(page, "clients.detail").getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  expect(puts).toHaveLength(1);
  expect(puts[0].url).toMatch(exactly(beta.id));
  expect(puts[0].body.name).toBe(beta.name);
});

test("navigating away closes an open draft without saving it", async ({
  page,
}) => {
  await seedRecords({ clients: [alpha, beta] });
  const puts = recordPuts(page);
  await page.goto(`/#/clients/${alpha.id}`);
  await editFacts(page);
  await nameInput(page).fill("Alpha draft");

  // A hash typed into the address bar is a browser move the router can't hold
  // (no history index), so no question: the draft is left behind.
  await goTo(page, `#/clients/${beta.id}`);
  await expect(heading(page, beta.name)).toBeVisible();
  await expect(nameInput(page)).toHaveCount(0);
  await editFacts(page);
  await expect(nameInput(page)).toHaveValue(beta.name);
  expect(puts).toEqual([]);
});

test("a save that finishes after navigating away doesn't replace the record on screen", async ({
  page,
}) => {
  await seedRecords({ clients: [alpha, beta] });
  const puts = recordPuts(page);
  await page.goto(`/#/clients/${alpha.id}`);
  await editFacts(page);
  await nameInput(page).fill("Juniper Events");
  const releaseSave = await hold(page, exactly(alpha.id), "PUT");
  const saveEnded = requestEnded(page, (request) => request.method() === "PUT" && exactly(alpha.id).test(request.url()));
  await saveChanges(page);

  // The save is still in flight while the address changes.
  await goTo(page, `#/clients/${beta.id}`);
  await expect(heading(page, beta.name)).toBeVisible();
  releaseSave();
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0].url).toMatch(exactly(alpha.id));
  // Once the finished save has reached the page, Beta is intact.
  await saveEnded;
  await caughtUp(page);
  await expect(heading(page, beta.name)).toBeVisible();
  await expect(heading(page, "Juniper Events")).toHaveCount(0);

  await page.goBack();
  await expect(heading(page, "Juniper Events")).toBeVisible();
});

test("an older response arriving last doesn't win, and back/forward keep the right record", async ({
  page,
}) => {
  await seedRecords({ clients: [alpha, beta] });
  await page.goto("/#/sales/network");
  const releaseAlpha = await hold(page, exactly(alpha.id));
  const forAlpha = (request: Request) => request.method() === "GET" && exactly(alpha.id).test(request.url());
  const alphaEnded = requestEnded(page, forAlpha);
  // Alpha is on its way before the address moves on to Beta.
  const alphaAsked = page.waitForRequest(forAlpha);
  await goTo(page, `#/clients/${alpha.id}`);
  await alphaAsked;
  await goTo(page, `#/clients/${beta.id}`);
  await expect(heading(page, beta.name)).toBeVisible();
  releaseAlpha();
  await alphaEnded;
  await caughtUp(page);
  await expect(heading(page, beta.name)).toBeVisible();
  await expect(heading(page, alpha.name)).toHaveCount(0);

  await page.unroute(exactly(alpha.id));
  await page.goBack();
  await expect(heading(page, alpha.name)).toBeVisible();
  await page.goForward();
  await expect(heading(page, beta.name)).toBeVisible();
});
