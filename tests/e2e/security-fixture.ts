import { test as base, expect, type Page } from "@playwright/test";
export { expect, chromium } from "@playwright/test";
export type { Page } from "@playwright/test";
import { browserBaseUrl } from "./worker-stack";

// Covers the initial page, popups and pages opened by a spec.
export const test = base.extend<{ csp: void; playEntrance: boolean; entrance: void }>({
  // Each test that runs at a time has a server of its own (worker-stack.ts).
  baseURL: [async ({ browserName }, use) => {
    void browserName;
    await use(browserBaseUrl());
  }, { scope: "test" }],
  // The first-load entrance plays on every load: every spec switches it off
  // before any script runs, so none waits on it, except the specs of the
  // entrance itself (`test.use({ playEntrance: true })`).
  playEntrance: [false, { option: true }],
  entrance: [async ({ context, playEntrance }, use) => {
    if (!playEntrance) await context.addInitScript(() => { (window as unknown as Record<string, unknown>).__flowbaseNoEntrance = true; });
    await use();
  }, { auto: true }],
  csp: [async ({ context }, use) => {
    const failures: string[] = [];
    const watch = (page: Page) => page.on("console", (message) => {
      if (/content.security.policy|violat.*(?:CSP|directive)|refused to (?:load|execute|connect|frame|apply)/i.test(message.text()))
        failures.push(message.text());
    });
    context.pages().forEach(watch);
    context.on("page", watch);
    await use();
    expect(failures, "No Content-Security-Policy violations").toEqual([]);
  }, { auto: true }],
});
