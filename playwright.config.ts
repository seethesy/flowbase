import { defineConfig, devices } from "@playwright/test";
import { browserBaseUrl, databaseUrlFor, e2eWorkers, serverPort, serverUrl } from "./tests/e2e/worker-stack";
// One test at a time unless E2E_WORKERS says otherwise; then each test has a
// database copy and a server of its own (tests/e2e/worker-stack.ts).
const workers = e2eWorkers();
// `npm run verify:e2e` sets this in a cloud container whose own
// Chromium is not the build this Playwright version downloads (downloads are
// blocked there). CI and a Mac leave it unset and use Playwright's Chromium.
const chromiumPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const chromiumLaunch = chromiumPath ? { launchOptions: { executablePath: chromiumPath } } : {};
export default defineConfig({
  testDir: "./tests/e2e",
  // One disposable database and one Worker per test that runs at a time,
  // deterministic per-test fixture resets.
  fullyParallel: false,
  workers,
  globalSetup: "./tests/e2e/global-setup.ts",
  // One retry in CI. A test that passes only on its retry is listed as
  // flaky in the shard's job summary (timing-reporter.ts).
  retries: process.env.CI ? 1 : 0,
  // Report up to 10 failing tests per shard in one run, so a PR sees
  // everything it broke at once; a systemic failure (every test failing) still
  // stops well inside the job timeout. The same cap holds for the full run on main.
  maxFailures: process.env.CI ? 10 : undefined,
  // CI also writes each shard's record (e2e-timings/, uploaded per shard).
  reporter: process.env.CI
    ? [["github"], ["./tests/e2e/timing-reporter.ts", { summaryFile: process.env.GITHUB_STEP_SUMMARY }]]
    : "list",
  use: {
    baseURL: browserBaseUrl(),
    trace: "retain-on-failure",
    // A click or a page load waits a minute at most, then fails and names what
    // it waited for. Without a limit of its own it waits out the test's limit,
    // which is minutes for a test that visits many screens.
    actionTimeout: 60_000,
    navigationTimeout: 60_000,
    // The service worker is exercised only by offline.spec.ts.
    serviceWorkers: "block",
  },
  // With more than one, each server keeps its local state and its inspector
  // to itself.
  webServer: Array.from({ length: workers }, (_, index) => ({
    command:
      `npm run dev:worker -- --config tests/e2e/wrangler.jsonc --local --port ${serverPort(index)}`
      + (workers > 1 ? ` --inspector-port ${9229 + index} --persist-to .wrangler/e2e-${index}` : ""),
    url: serverUrl(index),
    reuseExistingServer: false,
    env: {
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
        databaseUrlFor(index),
    },
  })),
  projects: [
    {
      name: "desktop",
      testIgnore: /offline\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], ...chromiumLaunch },
    },
    // Not run in CI (it would double the e2e time). Run it locally with
    // `npx playwright test --project=mobile`.
    {
      name: "mobile",
      testIgnore: /offline\.spec\.ts/,
      use: { ...devices["iPhone 13"], defaultBrowserType: "chromium", ...chromiumLaunch },
    },
    // Safari is the target for offline BEOs (ADR-18).
    {
      name: "webkit-offline",
      testMatch: /offline\.spec\.ts/,
      use: { ...devices["Desktop Safari"], serviceWorkers: "allow" },
    },
  ],
});
