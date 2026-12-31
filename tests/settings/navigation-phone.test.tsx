import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CopyProvider } from "../../src/app/copy";
import { arrangedGroups, groupPlaces, type NavGroup, type NavTab } from "../../src/app/navigation";
import { NavigationByRole } from "../../src/app/navigation-by-role";
import { NavigationSettings } from "../../src/app/navigation-settings";
import { queryClient } from "../../src/app/queryClient";
import { PHONE_QUERY } from "../../src/components/shared/use-phone";
import { TestAuth } from "../auth-provider";

// The navigation's two settings screens on a phone: each long list folds to a
// name and a number of pages.
const onPhone = () => vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: media === PHONE_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
beforeEach(() => { localStorage.clear(); queryClient.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

const settings = () => {
  vi.mocked(fetch).mockImplementation(async () => Response.json({ overrides: {} }));
  render(<QueryClientProvider client={queryClient}><TestAuth>
    <CopyProvider canEdit canEditLayout userId="38000000-0000-4000-8000-000000000001"><NavigationSettings /></CopyProvider>
  </TestAuth></QueryClientProvider>);
};

it("folds each sidebar heading to its name and number of pages, and keeps one open for next time", async () => {
  onPhone();
  settings();
  const tree = within(await screen.findByRole("list", { name: "Sidebar Headings" }));
  const folds = tree.getAllByRole("button", { name: / \d+ pages?$/ });
  expect(folds.length).toBeGreaterThan(5);
  expect(folds.map((fold) => fold.getAttribute("aria-expanded"))).toEqual(folds.map(() => "false"));
  expect(screen.queryByRole("list", { name: /^Tabs Under / })).toBeNull();
  expect(screen.queryByRole("complementary", { name: "Sidebar Preview" })).toBeNull();
  const [first] = folds;
  await userEvent.click(first);
  const [, count] = /(\d+) pages?$/.exec(first.textContent ?? "")!;
  const [tabs] = screen.getAllByRole("list", { name: /^Tabs Under / });
  expect([...tabs.children].filter((child) => child.matches("li"))).toHaveLength(Number(count));
  expect(Object.keys(localStorage).filter((key) => key.includes("settings.navigation.heading."))).toHaveLength(1);
});

it("shows every heading's tabs and the preview at once on a wider screen", async () => {
  settings();
  expect((await screen.findAllByRole("list", { name: /^Tabs Under / })).length).toBeGreaterThan(3);
  expect(screen.getByRole("complementary", { name: "Sidebar Preview" })).toBeVisible();
  expect(screen.queryByRole("button", { name: / \d+ pages?$/ })).toBeNull();
});

it("folds Navigation By Role to each role's name and the number of pages it sees", async () => {
  const groups = arrangedGroups().filter((group) => !group.fixed);
  const pages = groups.reduce((count, group) => count + groupPlaces(group).length, 0);
  const name = (group: NavGroup, tab: NavTab | undefined, role: string) => `${role}: ${group.name}${tab ? ` › ${tab.name}` : ""}`;
  const unseen = groupPlaces(groups[0])[0];
  render(<TestAuth><NavigationByRole groups={groups} cell={(group, tab, role) => <input type="checkbox" aria-label={name(group, tab, role)} />}
    sees={(_group, tab, role) => role === "admin" || tab?.to !== unseen.to} /></TestAuth>);
  const admin = screen.getByRole("button", { name: `Admin ${pages} pages` });
  expect(screen.getByRole("button", { name: `Kitchen Lead ${pages - 1} pages` })).toBeVisible();
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  await userEvent.click(admin);
  expect(screen.getByRole("checkbox", { name: name(groups[0], undefined, "admin") })).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: name(groups[0], undefined, "kitchen_lead") })).toBeNull();
});
