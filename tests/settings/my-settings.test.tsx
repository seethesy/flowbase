import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { can as roleCan, type Action } from "../../shared/policy";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { myProfileLink, myTemplatesLink } from "../../shared/settings-tabs";
import { googleConnectResultPath, googleConnectResults } from "../../shared/google-calendar";

// Settings is each person's own page, its tabs in the address; Company settings
// is one page per tab, opened by the people who see that tab, and Developer
// likewise.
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
vi.mock("../../src/features/settings/tabs/company", () => ({ CompanyProfileTab: stub("Company"), DefaultsTab: stub("Defaults"), TextMessagesTab: stub("Text Messages") }));
vi.mock("../../src/features/settings/tabs/my-settings", () => ({ MySettingsPage: stub("My settings") }));
vi.mock("../../src/features/settings/tabs/my-profile", () => ({ MyProfile: stub("My profile") }));
vi.mock("../../src/features/settings/tabs/my-templates", () => ({ MyTemplates: stub("My templates") }));
vi.mock("../../src/features/settings/tabs/staff", () => ({ StaffTab: stub("Staff"), useAddPeople: () => ({ buttons: null, form: null }) }));
vi.mock("../../src/features/settings/tabs/records", () => ({
  EventsSettingsTab: stub("Events"), ImportsTab: stub("Imports"), InventorySettingsTab: stub("Inventory"), ListsTab: stub("Lists"),
}));
vi.mock("../../src/features/settings/tabs/compensation", () => ({ CompensationTab: stub("Compensation") }));
vi.mock("../../src/features/settings/tabs/history", () => ({ HistoryTab: stub("History") }));
vi.mock("../../src/features/settings/tabs/templates", () => ({ TemplatesTab: stub("Templates") }));
vi.mock("../../src/features/settings/tabs/navigation", () => ({ NavigationTab: stub("Navigation") }));
vi.mock("../../src/features/settings/tabs/connections", () => ({ ConnectionsTab: stub("Connections") }));
vi.mock("../../src/features/settings/tabs/roles-access", () => ({ RolesAccessTab: stub("Roles and access") }));
vi.mock("../../src/features/settings/tabs/app-analytics", () => ({ AppAnalyticsTab: stub("App Analytics") }));
const { SettingsPage } = await import("../../src/features/settings/settings");
const { CompanySettingsPage } = await import("../../src/features/settings/company-settings");
const { DeveloperPage } = await import("../../src/features/settings/developer-page");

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
      <Route path="/developer" element={<DeveloperPage />} />
      <Route path="/developer/:view" element={<DeveloperPage />} />
    </Routes>
    <Address />
  </MemoryRouter>);
};
const address = () => screen.getByTestId("address").textContent;
afterEach(() => setPolicyMatrix(null));

describe("Settings", () => {
  const tabs = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
  const openTab = () => screen.getByRole("tab", { selected: true }).textContent;

  // My Templates is for those who may keep templates of their own.
  it.each([
    ["admin", ["Settings", "Profile", "My Templates"]],
    ["salesperson", ["Settings", "Profile", "My Templates"]],
    ["marketing", ["Settings", "Profile", "My Templates"]],
    ["kitchen_staff", ["Settings", "Profile"]],
    ["part_time_staff", ["Settings", "Profile"]],
  ] as const)("is a person's own page for %s, with Settings open and their other tabs beside it", (as, others) => {
    open("/settings", as);
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.getByText("How Ace CRM works for you.")).toBeTruthy();
    expect(screen.getByText("My settings page")).toBeTruthy();
    expect(tabs()).toEqual(others);
    expect(openTab()).toBe("Settings");
  });

  it("opens My Templates from its address, only for someone who has it", async () => {
    const { unmount } = open(myTemplatesLink, "salesperson");
    expect(openTab()).toBe("My Templates");
    expect(await screen.findByText("My templates page")).toBeTruthy();
    unmount();
    open(myTemplatesLink, "part_time_staff");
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
    ["/settings?view=templates", "/company-settings/company?tab=templates", "Templates page"],
    ["/company-settings/templates", "/company-settings/company?tab=templates", "Templates page"],
    ["/settings?view=events&tab=automatic-tasks", "/company-settings/setup?tab=events&section=automatic-tasks", "Events page"],
    ["/settings?view=records&card=locations", "/company-settings/setup?tab=inventory", "Inventory page"],
    ["/company-settings/lists", "/company-settings/setup?tab=lists", "Lists page"],
    ["/company-settings/compensation", "/company-settings/setup?tab=compensation", "Compensation page"],
  ])("the old address %s opens %s", (from, to, page) => {
    open(from, "admin");
    expect(address()).toBe(to);
    expect(screen.getByText(page)).toBeTruthy();
  });

  it("opens the first tab a person has when the address names none", () => {
    const { unmount } = open("/company-settings", "admin");
    expect(address()).toBe("/company-settings/company");
    expect(screen.getByRole("heading", { name: "Company" })).toBeTruthy();
    unmount();
    open("/company-settings/nothing-here", "sales_manager");
    expect(address()).toBe("/company-settings/company");
    expect(screen.getByText("Templates page")).toBeTruthy();
  });

  it.each([
    "/settings?view=templates&template=81400000-0000-4000-8000-0000000000aa",
    "/company-settings/templates?template=81400000-0000-4000-8000-0000000000aa",
  ])("the old place of a person's own template, %s, opens it under My Templates", async (path) => {
    open(path, "salesperson");
    expect(address()).toBe("/settings?template=81400000-0000-4000-8000-0000000000aa&tab=templates");
    expect(await screen.findByText("My templates page")).toBeTruthy();
  });

  // A salesperson may change the influencers' company templates by default.
  it.each(["admin", "sales_manager", "salesperson", "marketing"] as const)("Templates stays for %s, who keeps company templates", (as) => {
    open("/company-settings/templates", as);
    expect(address()).toBe("/company-settings/company?tab=templates");
    expect(screen.getByText("Templates page")).toBeTruthy();
  });

  it("Templates opens My Templates for someone who keeps only their own", async () => {
    setPolicyMatrix({ ...defaultMatrix, salesperson: { ...defaultMatrix.salesperson, marketing_photos: "read" } });
    open("/company-settings/templates", "salesperson");
    expect(address()).toBe("/settings?tab=templates");
    expect(await screen.findByText("My templates page")).toBeTruthy();
  });

  it("Templates is closed to someone with no templates at all", () => {
    open("/company-settings/templates", "part_time_staff");
    expect(screen.getByText("You don't have access to this part of Company Settings.")).toBeTruthy();
  });

  it("sends a person with no tab to their own settings", () => {
    open("/company-settings", "part_time_staff");
    expect(address()).toBe("/settings");
  });

  it.each(["staff", "history", "setup", "setup?tab=lists", "company?tab=defaults"])("shows a Sales Manager no access on %s", (path) => {
    open(`/company-settings/${path}`, "sales_manager");
    expect(screen.getByText("You don't have access to this part of Company Settings.")).toBeTruthy();
    expect(screen.queryByText(/ page$/)).toBeNull();
  });

  const subTabs = () => screen.queryAllByRole("tab").map((tab) => tab.textContent);
  const openTab = () => screen.getByRole("tab", { selected: true }).textContent;

  it("shows an Admin Company's and Setup's sub-tabs, each at its own address", () => {
    const { unmount } = open("/company-settings/company", "admin");
    expect(subTabs()).toEqual(["Company", "Defaults", "Text Messages", "Templates"]);
    expect(openTab()).toBe("Company");
    fireEvent.click(screen.getByRole("tab", { name: "Text Messages" }));
    expect(address()).toBe("/company-settings/company?tab=sms");
    expect(screen.getByText("Text Messages page")).toBeTruthy();
    unmount();
    const setup = open("/company-settings/setup", "admin");
    expect(subTabs()).toEqual(["Lists", "Events", "Inventory", "Compensation"]);
    expect(screen.getByRole("heading", { name: "Setup" })).toBeTruthy();
    expect(screen.getByText("Lists page")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    expect(address()).toBe("/company-settings/setup?tab=events");
    setup.unmount();
    for (const view of ["staff", "history"]) {
      const page = open(`/company-settings/${view}`, "admin");
      expect(subTabs(), view).toEqual([]);
      page.unmount();
    }
  });

  it("leaves another sub-tab's section and keeps the other parameters", () => {
    open("/company-settings/setup?tab=events&section=automatic-tasks&from=help", "admin");
    expect(openTab()).toBe("Events");
    fireEvent.click(screen.getByRole("tab", { name: "Inventory" }));
    expect(address()).toBe("/company-settings/setup?tab=inventory&from=help");
  });

  it("draws no row of sub-tabs for one page alone", () => {
    const { unmount } = open("/company-settings/company", "sales_manager");
    expect(screen.getByText("Templates page")).toBeTruthy();
    expect(subTabs()).toEqual([]);
    unmount();
    // Staff Pay without the settings: Compensation is the only page of Setup.
    setPolicyMatrix({ ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, staff_pay: "read" } });
    open("/company-settings/setup", "sales_manager");
    expect(screen.getByText("Compensation page")).toBeTruthy();
    expect(subTabs()).toEqual([]);
  });
});

describe("Developer", () => {
  const old = [
    ["/company-settings/connections", "/developer/connections", "Connections page"],
    ["/company-settings/connections?tab=status", "/developer/connections?tab=status", "Connections page"],
    ["/settings?view=connections&tab=usage", "/developer/connections?tab=usage", "Connections page"],
    ["/company-settings/analytics", "/developer/analytics", "App Analytics page"],
    ["/settings?view=analytics", "/developer/analytics", "App Analytics page"],
    ["/company-settings/staff?tab=roles", "/developer/roles", "Roles and access page"],
    ["/settings?view=staff&tab=roles", "/developer/roles", "Roles and access page"],
    ["/company-settings/imports", "/developer/imports", "Imports page"],
    ["/settings?view=records&card=imports", "/developer/imports", "Imports page"],
    ["/company-settings/navigation", "/developer/navigation", "Navigation page"],
    ["/company-settings/staff?tab=navigation", "/developer/navigation", "Navigation page"],
  ] as const;

  it.each(old)("the old address %s opens %s for a Software Engineer", (from, to, page) => {
    open(from, "software_engineer");
    expect(address()).toBe(to);
    expect(screen.getByText(page)).toBeTruthy();
  });

  it.each(old)("the old address %s shows an Admin and a Sales Manager no access", (from, to, page) => {
    for (const as of ["admin", "sales_manager"] as const) {
      const { unmount } = open(from, as);
      expect(address()).toBe(to);
      expect(screen.getByText("You don't have access to Developer.")).toBeTruthy();
      expect(screen.queryByText(page)).toBeNull();
      unmount();
    }
  });

  it("opens its first tab when the address names none, and shows anyone else no access", () => {
    const { unmount } = open("/developer", "software_engineer");
    expect(address()).toBe("/developer/roles");
    unmount();
    open("/developer/nothing-here", "software_engineer").unmount();
    open("/developer", "technical");
    expect(address()).toBe("/developer");
    expect(screen.getByText("You don't have access to Developer.")).toBeTruthy();
  });
});
