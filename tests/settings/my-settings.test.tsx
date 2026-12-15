import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { Action } from "../../shared/policy";
import { MY_SETTINGS_VIEW, mySettingsLink, settingsView } from "../../shared/settings-tabs";
import { googleConnectResultPath, googleConnectResults } from "../../shared/google-calendar";

// Every person, the Admin included, has a My settings tab; the
// Admin's former Company › Notifications sub-tab opens it.
let allowed = new Set<Action>();
vi.mock("../../src/app/permissions", () => ({
  usePermissions: () => ({
    actor: { userId: "81400000-0000-4000-8000-000000000001", role: "admin" },
    can: (action: Action) => allowed.has(action),
  }),
}));
vi.mock("../../src/app/roles-permissions", () => ({ useCanEditPermissions: () => allowed.has("settings.manage") }));
vi.mock("../../src/components/shared", async (original) => ({
  ...(await original<typeof import("../../src/components/shared")>()),
  PageHeader: ({ title, subtitle }: { title: ReactNode; subtitle: ReactNode }) => <header><h1>{title}</h1><p>{subtitle}</p></header>,
}));
const stub = (name: string) => () => <p>{name} page</p>;
vi.mock("../../src/features/settings/tabs/company", () => ({ CompanyTab: stub("Company") }));
vi.mock("../../src/features/settings/tabs/my-settings", () => ({ MySettingsPage: stub("My settings") }));
vi.mock("../../src/features/settings/tabs/staff", () => ({ StaffTab: stub("Staff") }));
vi.mock("../../src/features/settings/tabs/records", () => ({
  EventsSettingsTab: stub("Events"), ImportsTab: stub("Imports"), InventorySettingsTab: stub("Inventory"), ListsTab: stub("Lists"),
}));
vi.mock("../../src/features/settings/tabs/history", () => ({ HistoryTab: stub("History") }));
vi.mock("../../src/features/settings/tabs/templates", () => ({
  TemplatesTab: stub("Templates"),
  showsTemplatesTab: (can: (action: Action) => boolean) => can("settings.manage") || can("proposals.write") || can("clients.read"),
}));
vi.mock("../../src/features/settings/tabs/email-templates", () => ({ emailTemplateAudiences: () => [] }));
vi.mock("../../src/features/settings/tabs/navigation", () => ({ NavigationTab: stub("Navigation") }));
vi.mock("../../src/features/settings/tabs/connections", () => ({ ConnectionsTab: stub("Connections") }));
const { SettingsPage } = await import("../../src/features/settings/settings");

function Address() {
  const location = useLocation();
  return <output data-testid="address">{location.pathname + location.search}</output>;
}
const open = (path: string, actions: Action[]) => {
  allowed = new Set(actions);
  return render(<MemoryRouter initialEntries={[path]}><SettingsPage /><Address /></MemoryRouter>);
};
const tabs = () => screen.getAllByRole("tab").map((tab) => tab.textContent);

describe("My settings tab", () => {
  it("an Admin has My settings right after Company", () => {
    open("/settings", ["settings.manage", "users.manage", "events.read"]);
    expect(tabs().slice(0, 3)).toEqual(["Company", "My settings", "Staff"]);
    expect(screen.getByRole("tab", { name: "Company" }).getAttribute("aria-selected")).toBe("true");
  });

  it("an Admin opening My settings reads it as theirs", () => {
    open(mySettingsLink, ["settings.manage", "events.read"]);
    expect(screen.getByRole("tab", { name: "My settings" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("heading", { name: "My settings" })).toBeTruthy();
    expect(screen.getByText("How Flowbase works for you.")).toBeTruthy();
    expect(screen.getByText("My settings page")).toBeTruthy();
  });

  it("the former Company › Notifications address opens My settings", () => {
    open("/settings?view=company&tab=notifications", ["settings.manage", "events.read"]);
    expect(screen.getByRole("tab", { name: "My settings" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("address").textContent).toBe(mySettingsLink);
  });

  it("a salesperson's Settings has My settings as its first tab", () => {
    open("/settings", ["events.read", "leads.read"]);
    expect(tabs()[0]).toBe("My settings");
    expect(tabs()).not.toContain("Company");
    expect(screen.getByRole("heading", { name: "My settings" })).toBeTruthy();
    expect(screen.getByText("How Flowbase works for you.")).toBeTruthy();
  });

  it("maps old addresses to the tab that holds them now", () => {
    expect(settingsView("company", null, "notifications")).toBe(MY_SETTINGS_VIEW);
    expect(settingsView("company", null, "defaults")).toBe("company");
    expect(settingsView("company")).toBe("company");
    expect(settingsView("records")).toBe("lists");
  });

  it("Google's callback returns to My settings with the outcome", () => {
    expect(googleConnectResults.map(googleConnectResultPath)).toEqual([
      "/#/settings?view=notifications&google=connected",
      "/#/settings?view=notifications&google=cancelled",
      "/#/settings?view=notifications&google=failed",
    ]);
  });
});
