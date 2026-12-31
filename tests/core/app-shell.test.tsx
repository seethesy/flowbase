import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { TestAuth } from "../auth-provider";
import { AppShell, Breadcrumbs } from "../../src/components/layout/AppShell";
import { juniper } from "../e2e/fixtures";
import { TrailBackLink } from "../../src/app/navigation-trail";

// Sidebar headings, tabs and the three buttons at its foot, and the header.
beforeEach(() => window.localStorage.clear());

function mount(path = "/", role: Role = "admin") {
  return render(
    <TestAuth role={role}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<p>Home content</p>} />
            <Route path="/sales/pipeline" element={<p>Pipeline screen</p>} />
            <Route path="/leads/:id" element={<p>Lead screen</p>} />
            <Route path="/leads" element={<p>Leads screen</p>} />
            <Route path="/sales/network" element={<p>Network screen</p>} />
            <Route path="/events/overview" element={<p>Events overview screen</p>} />
            <Route path="/events/beos" element={<p>BEOs screen</p>} />
            <Route path="/settings" element={<p>Settings screen</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </TestAuth>,
  );
}
const mainNav = () => screen.getByRole("navigation", { name: "Main" });

it("shows the headings, then Collapse, Settings and Help as named icon buttons, and no demo note", () => {
  window.localStorage.setItem("flowbase.sidebar.collapsed", "false");
  mount();
  expect(within(mainNav()).getAllByRole("link").map((link) => link.textContent)).toEqual([
    "Dashboard", "Sales", "Events", "Staffing", "Compensation", "Inventory", "Kitchen", "Marketing", "Messages", "Documents", "Analytics", "Company Settings",
  ]);
  const foot = screen.getByRole("navigation", { name: "Settings and Help" });
  // Three buttons in this order, each an icon with no words, named for hover
  // (Collapse with its shortcut's keys) and a screen reader.
  const tools = [...foot.querySelectorAll(".sidebar-tool")];
  expect(tools.map((tool) => [tool.tagName, tool.getAttribute("aria-label"), tool.getAttribute("title"), tool.textContent])).toEqual([
    ["BUTTON", "Collapse Sidebar", "Collapse Sidebar (Ctrl+B)", ""], ["A", "Settings", "Settings", ""], ["A", "Help", "Help", ""],
  ]);
  // The shortcut presses this button.
  expect(tools[0]).toHaveAttribute("data-shortcut", "sidebar");
  for (const tool of tools) expect(tool.querySelector("svg")).not.toBeNull();
  expect(within(foot).getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
  expect(within(foot).getByRole("link", { name: "Help" })).toHaveAttribute("href", "/help");
  expect(screen.queryByText(/A LITTLE LOOK AROUND/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/DEMO · v0\.1/)).not.toBeInTheDocument();
  // The one control that collapses it: no strip along the sidebar's edge.
  expect(screen.getAllByRole("button", { name: /(Collapse|Expand) Sidebar/ })).toHaveLength(1);
  expect(document.querySelector(".sidebar-edge")).toBeNull();
});

it("keeps Settings and Help & resources as links with their words in the phone drawer, with no collapse button", () => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: media === "(max-width: 767px)", media, addEventListener: () => undefined, removeEventListener: () => undefined,
  }));
  try {
    mount();
    const foot = screen.getByRole("navigation", { name: "Settings and Help" });
    expect(foot).toHaveClass("secondary-nav");
    expect(within(foot).getAllByRole("link").map((link) => link.textContent)).toEqual(["Settings", "Help & Resources"]);
    expect(within(foot).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/settings", "/help"]);
    expect(foot.querySelector(".sidebar-tool")).toBeNull();
    expect(screen.queryByRole("button", { name: /(Collapse|Expand) Sidebar/ })).not.toBeInTheDocument();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("opens a heading's first tab and shows its sub-pages as tabs", async () => {
  const user = userEvent.setup();
  mount();
  await user.click(within(mainNav()).getByRole("link", { name: "Sales" }));
  expect(screen.getByText("Pipeline screen")).toBeInTheDocument();
  const tabs = screen.getByRole("navigation", { name: "Sales Pages" });
  expect(within(tabs).getAllByRole("link").map((link) => link.textContent)).toEqual(["Pipeline", "Leads", "Proposals", "Invoices", "Time Tracking"]);
  expect(within(tabs).getByRole("link", { name: "Pipeline" })).toHaveAttribute("aria-current", "page");
  await user.click(within(tabs).getByRole("link", { name: "Leads" }));
  expect(screen.getByText("Leads screen")).toBeInTheDocument();
  // The heading stays highlighted on every tab.
  expect(within(mainNav()).getByRole("link", { name: "Sales" })).toHaveClass("active");
});

it("marks Leads on a lead's page", () => {
  mount("/leads/0d0c3a4e-1111-4222-8333-944455556666");
  const tabs = screen.getByRole("navigation", { name: "Sales Pages" });
  expect(within(tabs).getAllByRole("link").filter((link) => link.hasAttribute("aria-current")).map((link) => link.textContent)).toEqual(["Leads"]);
});

it("marks the heading and no tab on a page without one", () => {
  mount("/sales/network");
  expect(within(mainNav()).getByRole("link", { name: "Sales" })).toHaveClass("active");
  const tabs = screen.getByRole("navigation", { name: "Sales Pages" });
  expect(within(tabs).getAllByRole("link").filter((link) => link.hasAttribute("aria-current"))).toEqual([]);
});

it("opens Events on its Overview, with its BEOs tab", async () => {
  const user = userEvent.setup();
  mount();
  await user.click(within(mainNav()).getByRole("link", { name: "Events" }));
  expect(screen.getByText("Events overview screen")).toBeInTheDocument();
  const tabs = screen.getByRole("navigation", { name: "Events Pages" });
  expect(within(tabs).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Production", "BEOs"]);
  await user.click(within(tabs).getByRole("link", { name: "BEOs" }));
  expect(screen.getByText("BEOs screen")).toBeInTheDocument();
  expect(within(mainNav()).getByRole("link", { name: "Events" })).toHaveClass("active");
});

it("hides tabs the role can't open, and the tab bar when one is left", () => {
  mount("/sales/network", "staff");
  // Time Tracking is staff's only Sales tab: the heading opens it.
  expect(screen.queryByRole("navigation", { name: "Sales Pages" })).not.toBeInTheDocument();
  expect(within(mainNav()).getByRole("link", { name: "Sales" })).toHaveAttribute("href", "/sales/time-tracking");
});

it("collapses and expands from its button, by mouse and keyboard, and remembers it", async () => {
  const user = userEvent.setup();
  window.localStorage.setItem("flowbase.sidebar.collapsed", "false");
  const view = mount();
  const aside = view.container.querySelector("aside.sidebar")!;
  expect(aside).not.toHaveClass("collapsed");
  await user.click(screen.getByRole("button", { name: "Collapse Sidebar" }));
  expect(aside).toHaveClass("collapsed");
  expect(window.localStorage.getItem("flowbase.sidebar.collapsed")).toBe("true");
  view.unmount();
  mount();
  // Collapsed, the button is named for what it does next, and the three keep their order.
  const expand = screen.getByRole("button", { name: "Expand Sidebar" });
  expect(expand).toHaveAttribute("title", "Expand Sidebar (Ctrl+B)");
  expect(screen.queryByRole("button", { name: "Collapse Sidebar" })).not.toBeInTheDocument();
  expect([...document.querySelectorAll(".sidebar-tool")].map((tool) => tool.getAttribute("aria-label"))).toEqual(["Expand Sidebar", "Settings", "Help"]);
  expect(document.querySelector("aside.sidebar")).toHaveClass("collapsed");
  expand.focus();
  await user.keyboard("{Enter}");
  expect(document.querySelector("aside.sidebar")).not.toHaveClass("collapsed");
  // The same button keeps the focus, so Space collapses it again.
  expect(screen.getByRole("button", { name: "Collapse Sidebar" })).toHaveFocus();
  await user.keyboard(" ");
  expect(document.querySelector("aside.sidebar")).toHaveClass("collapsed");
});

it("marks Settings as the page while a person's own settings are open", () => {
  mount("/settings");
  const foot = screen.getByRole("navigation", { name: "Settings and Help" });
  expect(within(foot).getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
  expect(within(foot).getByRole("link", { name: "Help" })).not.toHaveAttribute("aria-current");
});

it("has no / key hint or DEMO badge in the header", () => {
  mount();
  const header = document.querySelector("header.top-header")!;
  expect(header.querySelector("kbd")).toBeNull();
  expect(within(header as HTMLElement).queryByText("DEMO")).not.toBeInTheDocument();
});

it("closes the profile menu on an outside click, Escape and navigation", async () => {
  const user = userEvent.setup();
  mount();
  const open = () => user.click(screen.getByRole("button", { name: "Open Profile Menu" }));
  await open();
  // Name and role, Profile (a tab of Settings) and Sign Out, nothing else.
  const menu = document.querySelector<HTMLElement>(".profile-dropdown")!;
  expect([...menu.children].map((child) => child.textContent)).toEqual(["Test User", "Admin", "Profile", "Sign Out"]);
  expect(within(menu).getByRole("link", { name: "Profile" })).toHaveAttribute("href", "/settings?tab=profile");
  await user.click(screen.getByText("Home content"));
  expect(screen.queryByRole("link", { name: "Profile" })).not.toBeInTheDocument();
  await open();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("link", { name: "Profile" })).not.toBeInTheDocument();
  await open();
  // Navigating closes it too: follow the sidebar's profile link by keyboard, so
  // there is no outside click.
  screen.getByRole("link", { name: /Test User/ }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByText("Settings screen")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("link", { name: "Profile" })).not.toBeInTheDocument());
});

// The breadcrumb says where the page lives, however it was reached;
// the back link, not the breadcrumb, names the page someone came from.
function Open({ to, children }: { to: string; children: string }) {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(to)}>{children}</button>;
}
it("keeps the breadcrumb on where the page lives after clicking through, and the back link on the page before", async () => {
  const user = userEvent.setup();
  const event = "0d0c3a4e-2222-4222-8333-944455556666";
  const client = "0d0c3a4e-1111-4222-8333-944455556666";
  render(
    <TestAuth role="admin">
      <MemoryRouter initialEntries={["/sales/network"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/sales/network" element={<><h1>Network</h1><Open to={`/events/${event}`}>Open the gala</Open></>} />
            <Route path="/events/:id" element={<><TrailBackLink to="/events/overview">← All Events</TrailBackLink><h1>Synthetic gala</h1><Open to={`/clients/${client}`}>Open the client</Open></>} />
            <Route path="/clients/:id" element={<><TrailBackLink to="/sales/network">← All Clients</TrailBackLink><h1>Synthetic client</h1></>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </TestAuth>,
  );
  const crumbs = () => screen.getByRole("navigation", { name: "Breadcrumb" });
  await user.click(screen.getByRole("button", { name: "Open the gala" }));
  expect(within(crumbs()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Workspace", "Events"]);
  expect(screen.getByRole("link", { name: "← Network" })).toHaveAttribute("href", "/sales/network");
  await user.click(screen.getByRole("button", { name: "Open the client" }));
  // The same crumbs as a direct visit: no visited page in them.
  expect(within(crumbs()).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Workspace", "/"], ["Sales", "/sales/pipeline"], ["Network", "/sales/network"],
  ]);
  expect(crumbs()).not.toHaveTextContent("Synthetic gala");
  expect(within(crumbs()).getByText("Client")).toHaveAttribute("aria-current", "page");
  // The back link names the event and returns to it.
  await user.click(screen.getByRole("link", { name: "← Synthetic gala" }));
  expect(screen.getByRole("heading", { name: "Synthetic gala" })).toBeInTheDocument();
});

it("shows a record's name in its crumb, cut to 40 characters with the whole name on hover", async () => {
  const long = "Synthetic Juniper and Northwind catering company of Arlington";
  vi.mocked(fetch).mockImplementation(async () => Response.json({ ...juniper(), name: long }));
  render(<MemoryRouter initialEntries={[`/clients/${juniper().id}`]}><Breadcrumbs /></MemoryRouter>);
  const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
  // The record's kind until its name loads.
  expect(within(crumbs).getByText("Client")).toHaveAttribute("aria-current", "page");
  const name = await within(crumbs).findByText("Synthetic Juniper and Northwind catering…");
  expect(name).toHaveAttribute("title", long);
});

it("links every breadcrumb segment but the last", () => {
  mount("/sales/network");
  const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
  expect(within(crumbs).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Workspace", "/"],
    ["Sales", "/sales/pipeline"],
  ]);
  expect(within(crumbs).getByText("Network")).toHaveAttribute("aria-current", "page");
});

// The logo, then the app name; no CoreOps workspace box.
it("shows the business logo beside the app name and no workspace box", () => {
  const view = mount();
  const home = view.container.querySelector("a.logo")!;
  const logo = within(home as HTMLElement).getByRole("img", { name: "Events by DMV Cater" });
  expect(logo).toHaveAttribute("src", "/brand/logo-64.png");
  expect(logo.getAttribute("srcset")).toContain("/brand/logo-128.png 2x");
  expect(home.querySelector(".logo-text")).toBeInTheDocument();
  expect(screen.queryByText("CoreOps")).not.toBeInTheDocument();
  expect(screen.queryByText("Catering workspace")).not.toBeInTheDocument();
  expect(view.container.querySelector(".workspace-switch")).toBeNull();
});
