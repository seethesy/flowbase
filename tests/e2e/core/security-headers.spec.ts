import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect } from "../auth-fixture";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

test("the app runs with enforced CSP and the editor docked", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  await startEditing(page);
  await expectNoCrowding(page.getByRole("toolbar", { name: "Page Editor" }));
});

test("another origin embeds the inquiry but cannot frame the app", async ({ browser, baseURL }) => {
  // The embedding page comes from a real local server on another port: Chromium's
  // Local Network Access blocks a public (or route-fulfilled) page from framing
  // the loopback app at all, which would hide what our headers do.
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(`<iframe title="Inquiry" src="${baseURL}/inquiry.html"></iframe><iframe title="App" src="${baseURL}/"></iframe>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  // A separate context intentionally triggers a framing violation. All ordinary
  // app contexts keep the shared no-CSP-violation assertion enabled.
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const violations: string[] = [];
    page.on("console", (message) => {
      if (/frame-ancestors|X-Frame-Options/i.test(message.text())) violations.push(message.text());
    });
    await page.goto(`http://127.0.0.1:${port}/`);
    await expect(page.frameLocator('iframe[title="Inquiry"]').getByRole("button", { name: "Send inquiry" })).toBeVisible();
    await expect.poll(() => violations.length).toBeGreaterThan(0);
    await expect(page.frameLocator('iframe[title="App"]').locator("#root")).toHaveCount(0);
  } finally {
    await context.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
