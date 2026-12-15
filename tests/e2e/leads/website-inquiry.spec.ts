import { expectNoCrowding } from "../no-crowding";
import { expect, test } from "../security-fixture";

// The embeddable inquiry form. It is public: no sign-in.
test("a visitor sends an inquiry and sees a thank-you", async ({ page }) => {
  const posts: Record<string, unknown>[] = [];
  await page.route("**/api/ingest/website", async (route) => {
    posts.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, json: { receiptId: "r-1", duplicate: false } });
  });
  await page.goto("/inquiry.html");
  await page.getByLabel("Your name *").fill("Jordan Example");
  await page.getByRole("button", { name: "Send inquiry" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Enter an email address or phone number.",
  );
  expect(posts).toHaveLength(0);
  await page.getByLabel("Email").fill("jordan.example@example.test");
  await page.getByLabel("Number of guests").fill("85");
  await page.getByRole("button", { name: "Send inquiry" }).click();
  await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({
    name: "Jordan Example",
    email: "jordan.example@example.test",
    guestCount: 85,
    company: "",
  });
  expect(String(posts[0].submissionId)).toHaveLength(36);
});

test("a failed send keeps the form and retries the same submission", async ({ page }) => {
  const ids: unknown[] = [];
  let attempt = 0;
  await page.route("**/api/ingest/website", async (route) => {
    ids.push(route.request().postDataJSON().submissionId);
    attempt += 1;
    await route.fulfill(
      attempt === 1
        ? { status: 429, json: { error: { code: "RATE_LIMITED", message: "x" } } }
        : { status: 202, json: { receiptId: "r-1", duplicate: false } },
    );
  });
  await page.goto("/inquiry.html");
  await page.getByLabel("Your name *").fill("Jordan Example");
  await page.getByLabel("Phone").fill("555-010-0199");
  await page.getByRole("button", { name: "Send inquiry" }).click();
  await expect(page.getByRole("alert")).toContainText("try again later");
  await page.getByRole("button", { name: "Send inquiry" }).click();
  await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
  expect(ids[0]).toBe(ids[1]);
});


// Public standalone form: it has no Admin editor. Check the requested desktop
// viewport with the challenge immediately above the submit control.
test("requires the configured check before sending", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route("**/api/ingest/website/config", (route) => route.fulfill({
    json: { enabled: true, siteKey: "1x00000000000000000000AA" },
  }));
  // Keep the challenge pending, as when a visitor has not completed it.
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js**", (route) =>
    route.fulfill({ contentType: "text/javascript", body: "window.turnstile={render:function(){return 'pending';}};" }));
  const posts: unknown[] = [];
  await page.route("**/api/ingest/website", (route) => { posts.push(route.request().postDataJSON()); return route.abort(); });
  await page.goto("/inquiry.html");
  await page.getByLabel("Your name *").fill("Jordan Example");
  await page.getByLabel("Email").fill("jordan@example.test");
  await page.getByRole("button", { name: "Send inquiry" }).click();
  await expect(page.getByRole("alert")).toHaveText("Please complete the check above.");
  expect(posts).toEqual([]);
  await expectNoCrowding(page.locator("form"));
});

test("the documented Turnstile test widget sends a token and shows thanks", async ({ page }) => {
  await page.route("**/api/ingest/website/config", (route) => route.fulfill({
    json: { enabled: true, siteKey: "1x00000000000000000000AA" },
  }));
  let submitted: Record<string, unknown> | undefined;
  await page.route("**/api/ingest/website", (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ status: 202, json: { receiptId: "r-test", duplicate: false } });
  });
  await page.goto("/inquiry.html");
  await page.getByLabel("Your name *").fill("Jordan Example");
  await page.getByLabel("Phone").fill("555-010-0199");
  await expect.poll(() => page.locator('[name="cf-turnstile-response"]').inputValue(), { timeout: 20_000 }).not.toBe("");
  await page.getByRole("button", { name: "Send inquiry" }).click();
  await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
  expect(submitted?.turnstileToken).toBeTruthy();
});
