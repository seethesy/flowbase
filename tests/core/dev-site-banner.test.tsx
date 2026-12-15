import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// The dev site shows the bar; production does not.
const serve = (devSite: boolean) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ url: "https://test.supabase.co", publishableKey: "key", devSite }))));

// Fresh modules per test: the sign-in config is read once per page load.
const load = async () => ({
  ...(await import("../../src/components/DevSiteBanner")),
  ...(await import("../../src/app/queryClient")),
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("DevSiteBanner", () => {
  it("shows on the dev site", async () => {
    serve(true);
    const { DevSiteBanner } = await load();
    render(<DevSiteBanner />);
    expect(await screen.findByText("Dev site, test data only")).toBeTruthy();
  });

  it("shows nothing on production", async () => {
    serve(false);
    const { DevSiteBanner, queryClient } = await load();
    const { container } = render(<DevSiteBanner />);
    await vi.waitFor(() => expect(queryClient.getQueryState(["auth-config"])?.status).toBe("success"));
    expect(container.textContent).toBe("");
  });
});
