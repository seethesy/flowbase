import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it } from "vitest";
import type { Role } from "../../shared/access";
import { TestAuth } from "../auth-provider";
import { AppShell } from "../../src/components/layout/AppShell";

// Sidebar headings, tabs and collapse edge, and the header.
beforeEach(() => window.localStorage.clear());

function mount(path = "/", role: Role = "admin") {
  return render(
    <TestAuth role={role}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<p>Home content</p>} />
            <Route path="/sales/overview" element={<p>Sales overview screen</p>} />
            <Route path="/leads" element={<p>Leads screen</p>} />
            <Route path="/sales/network" element={<p>Network screen</p>} />
            <Route path="/events/overview" element={<p>Events overview screen</p>} />
            <Route path="/beos" element={<p>BEOs screen</p>} />
            <Route path="/profile" element={<p>Profile screen</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </TestAuth>,
  );
}
const mainNav = () => screen.getByRole("navigation", { name: "Main" });

it("shows the headings, Settings and Help, and no demo note or bottom collapse button", () => {
  mount();
  expect(within(mainNav()).getAllByRole("link").map((link) => link.textContent)).toEqual([
    "Dashboard", "Leads", "Sales", "Events", "Staffing", "Inventory", "Kitchen", "Marketing", "Messages", "Documents",
  ]);
  const secondary = screen.getByRole("navigation", { name: "Settings and help" });
  expect(within(secondary).getAllByRole("link").map((link) => link.textContent)).toEqual(["Settings", "Help & resources"]);
  expect(screen.queryByText(/A LITTLE LOOK AROUND/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/DEMO · v0\.1/)).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /(Collapse|Expand) sidebar/ })).toHaveLength(1);
});

it("opens a heading's first tab and shows its sub-pages as tabs", async () => {
  const user = userEvent.setup();
  mount();
  // The heading opens on its Overview.
  await user.click(within(mainNav()).getByRole("link", { name: "Sales" }));
  expect(screen.getByText("Sales overview screen")).toBeInTheDocument();
  const tabs = screen.getByRole("navigation", { name: "Sales pages" });
  expect(within(tabs).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Pipeline", "Past Events", "Invoices", "Network", "Analytics", "Pricing", "Time Tracking"]);
  expect(within(tabs).getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  // Clients and Venues are Sales › Network.
  await user.click(within(tabs).getByRole("link", { name: "Network" }));
  expect(screen.getByText("Network screen")).toBeInTheDocument();
  // The heading stays highlighted on every tab.
  expect(within(mainNav()).getByRole("link", { name: "Sales" })).toHaveClass("active");
});

it("opens Events on its Overview and BEO under Leads", async () => {
  const user = userEvent.setup();
  mount();
  await user.click(within(mainNav()).getByRole("link", { name: "Events" }));
  expect(screen.getByText("Events overview screen")).toBeInTheDocument();
  const tabs = screen.getByRole("navigation", { name: "Events pages" });
  expect(within(tabs).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Production", "BEOs"]);
  await user.click(within(mainNav()).getByRole("link", { name: "Leads" }));
  await user.click(within(screen.getByRole("navigation", { name: "Leads pages" })).getByRole("link", { name: "BEOs" }));
  expect(screen.getByText("BEOs screen")).toBeInTheDocument();
  expect(within(mainNav()).getByRole("link", { name: "Leads" })).toHaveClass("active");
  expect(within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", { name: "Leads" })).toBeInTheDocument();
});

it("hides tabs the role can't open", () => {
  mount("/sales/network", "staff");
  const tabs = screen.getByRole("navigation", { name: "Sales pages" });
  expect(within(tabs).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Past Events", "Network", "Time Tracking"]);
  expect(within(mainNav()).getByRole("link", { name: "Sales" })).toHaveAttribute("href", "/sales/overview");
});

it("collapses and expands from the edge bar and remembers it", async () => {
  const user = userEvent.setup();
  window.localStorage.setItem("flowbase.sidebar.collapsed", "false");
  const view = mount();
  const aside = view.container.querySelector("aside.sidebar")!;
  expect(aside).not.toHaveClass("collapsed");
  await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
  expect(aside).toHaveClass("collapsed");
  expect(window.localStorage.getItem("flowbase.sidebar.collapsed")).toBe("true");
  view.unmount();
  mount();
  const edge = screen.getByRole("button", { name: "Expand sidebar" });
  expect(document.querySelector("aside.sidebar")).toHaveClass("collapsed");
  edge.focus();
  await user.keyboard("{Enter}");
  expect(document.querySelector("aside.sidebar")).not.toHaveClass("collapsed");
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
  const open = () => user.click(screen.getByRole("button", { name: "Open profile menu" }));
  await open();
  expect(screen.getByRole("link", { name: "Employee profile" })).toBeInTheDocument();
  await user.click(screen.getByText("Home content"));
  expect(screen.queryByRole("link", { name: "Employee profile" })).not.toBeInTheDocument();
  await open();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("link", { name: "Employee profile" })).not.toBeInTheDocument();
  await open();
  // Navigating closes it too: follow the sidebar's profile link by keyboard, so
  // there is no outside click.
  screen.getByRole("link", { name: /Test User/ }).focus();
  await user.keyboard("{Enter}");
  expect(screen.getByText("Profile screen")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("link", { name: "Employee profile" })).not.toBeInTheDocument());
});

it("links every breadcrumb segment but the last", () => {
  mount("/sales/network");
  const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
  expect(within(crumbs).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Workspace", "/"],
    ["Sales", "/sales/overview"],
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
