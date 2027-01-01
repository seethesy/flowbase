import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CopyProvider } from "../../src/app/copy";
import { NavigationSettings } from "../../src/app/navigation-settings";
import { queryClient } from "../../src/app/queryClient";
import { PHONE_QUERY } from "../../src/components/shared/use-phone";
import { TestAuth } from "../auth-provider";

// Company Settings › Navigation: on a phone each heading folds to its name and a
// number of pages, and every page, with a tab or without, has who sees it.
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

it("lists a heading's pages without a tab, and hides one from a role or from everyone", async () => {
  settings();
  const pages = within(await screen.findByRole("list", { name: "Pages of Sales Without a Tab" }));
  const network = within(pages.getByText("Network").closest("li")!);
  expect(network.getByText("No tab")).toBeVisible();
  await userEvent.click(network.getByRole("button", { name: "Visible to: Sales › Network" }));
  const roles = within(network.getByRole("group", { name: "Visible to Sales › Network" }));
  await userEvent.click(roles.getByRole("checkbox", { name: /^Part Time Staff/ }));
  expect(roles.getByRole("checkbox", { name: /^Part Time Staff/ })).not.toBeChecked();
  expect(network.getByText(/^Visible to Admin/)).not.toHaveTextContent("Part Time Staff");
  expect(screen.getByRole("button", { name: "Save Navigation" })).toBeEnabled();

  await userEvent.click(network.getByRole("button", { name: "Hide Sales › Network" }));
  expect(network.getByText("Hidden for everyone")).toBeVisible();
  await userEvent.click(network.getByRole("button", { name: "Show Sales › Network" }));
  expect(network.queryByText("Hidden for everyone")).toBeNull();
  expect(roles.getByRole("checkbox", { name: /^Part Time Staff/ })).toBeChecked();
});
