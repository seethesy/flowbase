import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { can as roleCan, type Action } from "../../shared/policy";
import { myProfileLink } from "../../shared/settings-tabs";
import { googleConnectResultPath, googleConnectResults } from "../../shared/google-calendar";

// Settings is each person's own page, its tabs in the address; Company settings
// is one page per tab, opened by the people who see that tab.
let role: Role = "admin";
vi.mock("../../src/app/permissions", () => ({
  usePermissions: () => {
    const actor = { userId: "81400000-0000-4000-8000-000000000001", role };
    return { actor, can: (action: Action) => roleCan(actor, action) };
  },
}));
vi.mock("../../src/app/auth", () => ({ useAuth: () => ({ user: { id: "81400000-0000-4000-8000-000000000001", name: "Test User", role } }) }));
vi.mock("../../src/components/shared", async (original) => ({
  ...(await original<typeof import("../../src/components/shared")>()),
  PageHeader: ({ title, subtitle }: { title: ReactNode; subtitle: ReactNode }) => <header><h1>{title}</h1><p>{subtitle}</p></header>,
}));
const stub = (name: string) => () => <p>{name} page</p>;
vi.mock("../../src/features/settings/tabs/company", () => ({ CompanyTab: stub("Company") }));
vi.mock("../../src/features/settings/tabs/my-settings", () => ({ MySettingsPage: stub("My settings") }));
vi.mock("../../src/features/settings/tabs/my-profile", () => ({ MyProfile: stub("My profile") }));
vi.mock("../../src/features/settings/tabs/staff", () => ({ StaffTab: stub("Staff") }));
vi.mock("../../src/features/settings/tabs/records", () => ({
  EventsSettingsTab: stub("Events"), ImportsTab: stub("Imports"), InventorySettingsTab: stub("Inventory"), ListsTab: stub("Lists"),
}));
vi.mock("../../src/features/settings/tabs/history", () => ({ HistoryTab: stub("History") }));
vi.mock("../../src/features/settings/tabs/templates", () => ({ TemplatesTab: stub("Templates") }));
vi.mock("../../src/features/settings/tabs/navigation", () => ({ NavigationTab: stub("Navigation") }));
vi.mock("../../src/features/settings/tabs/connections", () => ({ ConnectionsTab: stub("Connections") }));
vi.mock("../../src/features/settings/tabs/app-analytics", () => ({ AppAnalyticsTab: stub("App analytics") }));
const { SettingsPage } = await import("../../src/features/settings/settings");
const { CompanySettingsPage } = await import("../../src/features/settings/company-settings");

function Address() {
  const location = useLocation();
  return <output data-testid="address">{location.pathname + location.search}</output>;
}
const open = (path: string, as: Role) => {
  role = as;
  return render(<MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/company-settings" element={<CompanySettingsPage />} />
      <Route path="/company-settings/:view" element={<CompanySettingsPage />} />
    </Routes>
    <Address />
  </MemoryRouter>);
};
const address = () => screen.getByTestId("address").textContent;

describe("Settings", () => {
  const tabs = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
  const openTab = () => screen.getByRole("tab", { selected: true }).textContent;

  it.each(["admin", "salesperson", "part_time_staff"] as const)("is a person's own page for %s, with Settings open and Profile beside it", (as) => {
    open("/settings", as);
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.getByText("How Flowbase works for you.")).toBeTruthy();
    expect(screen.getByText("My settings page")).toBeTruthy();
    expect(tabs()).toEqual(["Settings", "Profile"]);
    expect(openTab()).toBe("Settings");
  });

  it("opens the tab its address names, under the person's name on Profile", async () => {
    open(myProfileLink, "staff");
    expect(openTab()).toBe("Profile");
    expect(screen.getByRole("heading", { name: "Test User" })).toBeTruthy();
    expect(await screen.findByText("My profile page")).toBeTruthy();
    expect(screen.queryByText("My settings page")).toBeNull();
  });

  it("keeps the open tab in the address, and opens Settings for a tab there isn't", async () => {
    open("/settings?tab=nothing-here", "staff");
    expect(openTab()).toBe("Settings");
    fireEvent.click(screen.getByRole("tab", { name: "Profile" }));
    expect(address()).toBe("/settings?tab=profile");
    expect(await screen.findByText("My profile page")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
    expect(address()).toBe("/settings");
    expect(screen.getByText("My settings page")).toBeTruthy();
  });

  it.each(["/settings?view=notifications", "/settings?view=company&tab=notifications"])("opens for the old address %s", (path) => {
    open(path, "admin");
    expect(address()).toBe("/settings");
    expect(screen.getByText("My settings page")).toBeTruthy();
  });

  it("Google's callback returns here with the outcome", () => {
    expect(googleConnectResults.map(googleConnectResultPath)).toEqual([
      "/#/settings?google=connected", "/#/settings?google=cancelled", "/#/settings?google=failed",
    ]);
  });
});

describe("Company settings", () => {
  it.each([
    ["/settings?view=templates", "/company-settings/templates", "Templates page"],
    ["/settings?view=events&tab=automatic-tasks", "/company-settings/events?tab=automatic-tasks", "Events page"],
    ["/settings?view=records&card=locations", "/company-settings/inventory", "Inventory page"],
    ["/settings?view=analytics", "/company-settings/analytics", "App analytics page"],
  ])("the old address %s opens %s", (from, to, page) => {
    open(from, "admin");
    expect(address()).toBe(to);
    expect(screen.getByText(page)).toBeTruthy();
  });

  it("opens the first tab a person has when the address names none", () => {
    const { unmount } = open("/company-settings", "admin");
    expect(address()).toBe("/company-settings/company");
    expect(screen.getByRole("heading", { name: "Business settings" })).toBeTruthy();
    unmount();
    open("/company-settings/nothing-here", "sales_manager");
    expect(address()).toBe("/company-settings/templates");
  });

  it("sends a person with no tab to their own settings", () => {
    open("/company-settings", "part_time_staff");
    expect(address()).toBe("/settings");
  });

  it("shows no access on a tab the person doesn't have", () => {
    open("/company-settings/staff", "sales_manager");
    expect(screen.getByText("You don't have access to this part of Company settings.")).toBeTruthy();
    expect(screen.queryByText("Staff page")).toBeNull();
  });
});
