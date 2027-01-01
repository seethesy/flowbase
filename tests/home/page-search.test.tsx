import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "../../shared/access";
import { emptyNavHidden, setNavHidden } from "../../shared/nav-visibility";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { setNavLayout } from "../../src/app/navigation";
import { matchPages, searchablePages } from "../../src/app/page-search";

const api = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock("../../src/services/search", () => ({ searchApi: api }));
vi.mock("../../src/app/permissions", () => ({
  usePermissions: () => ({ actor: { userId: "98500000-0000-4000-8000-000000000001", role: "admin" }, can: () => true }),
}));
import { GlobalSearch } from "../../src/features/home/search";

const actor = (role: Actor["role"]): Actor => ({ userId: "98500000-0000-4000-8000-000000000001", role });
const admin = actor("admin");
const find = (query: string, who: Actor = admin, names: Record<string, string> = {}) =>
  matchPages(searchablePages(who, names), query).map((page) => `${page.name} · ${page.place}`);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setNavLayout(null);
  setNavHidden(emptyNavHidden());
  setPolicyMatrix(null);
});

describe("finding a page by its name", () => {
  it("finds tabs, views of Network and the pages at the foot of the sidebar", () => {
    expect(find("pricing")).toEqual(["Pricing · Sales"]);
    expect(find("past events")).toEqual(["Past Events · Sales"]);
    expect(find("clients")).toEqual(["Clients · Sales", "Clients & Venues · Analytics"]);
    expect(find("venues")).toEqual(["Venues · Sales", "Clients & Venues · Analytics"]);
    // Developer's pages, only for who opens them.
    expect(find("imports")).toEqual([]);
    expect(find("imports", actor("software_engineer"))).toEqual(["Imports · Developer"]);
    expect(find("connections")).toEqual([]);
    expect(find("connections", actor("software_engineer"))).toEqual(["Connections · Developer"]);
    expect(find("roles")).toEqual([]);
    expect(find("roles", actor("software_engineer"))).toEqual(["Roles & Access · Developer"]);
    expect(find("help")).toEqual(["Help & Resources · Workspace"]);
    expect(find("profile")).toEqual(["Profile · Settings"]);
    expect(find("contracts")[0]).toMatch(/^Contracts · /);
  });

  it("finds each page of a Company Settings tab that holds several, for who may open it", () => {
    expect(find("text messages")).toEqual(["Text Messages · Company Settings › Company"]);
    expect(find("lists")).toContain("Lists · Company Settings › Setup");
    expect(matchPages(searchablePages(admin, {}), "text messages")[0].to).toBe("/company-settings/company?tab=sms");
    expect(find("picklists", admin, { "settings.setup.tab.lists": "Picklists" })).toEqual(["Picklists · Company Settings › Setup"]);
    // A salesperson opens only the company's templates there.
    expect(find("text messages", actor("salesperson"))).toEqual([]);
    expect(find("templates", actor("salesperson"))).toContain("Templates · Company Settings › Company");
  });

  it("finds Company Settings › Staff by the buttons that add a person, for who may use them", () => {
    expect(find("invite")).toEqual(["Invite User · Company Settings › Staff"]);
    expect(find("invite staff")).toEqual(["Invite User · Company Settings › Staff"]);
    expect(find("create staff")[0]).toBe("Create Staff · Company Settings › Staff");
    expect(matchPages(searchablePages(admin, {}), "invite")[0].to).toBe("/company-settings/staff");
    expect(find("onboard", admin, { "settings.staff.invite-user": "Onboard someone" })).toEqual(["Onboard someone · Company Settings › Staff"]);
    for (const role of ["sales_manager", "technical", "staff"] as const) expect(find("invite", actor(role)), role).toEqual([]);
  });

  it("matches words that start with what was typed, from two letters", () => {
    expect(find("p")).toEqual([]);
    expect(find("pr")).toEqual(expect.arrayContaining(["Pricing · Sales", "Production · Events"]));
    expect(find("track")).toEqual(["Time Tracking · Sales"]);
    // Not in the middle of a word.
    expect(find("ricing")).not.toContain("Production · Events");
  });

  it("forgives one typo, but not in a short word", () => {
    expect(find("pricng")).toEqual(["Pricing · Sales"]);
    expect(find("prciing")).toEqual(["Pricing · Sales"]);
    expect(find("contrcts")[0]).toMatch(/^Contracts · /);
    expect(find("past")).toEqual(["Past Events · Sales"]);
    expect(find("xyz")).toEqual([]);
  });

  it("finds a heading's Overview by the heading, alone or with its name", () => {
    expect(find("sales overview")[0]).toBe("Overview · Sales");
    expect(find("kitchen")).toEqual(["Overview · Kitchen"]);
  });

  it("puts the exact name first", () => {
    expect(find("events")[0]).toMatch(/^Events · /);
    expect(find("events")).toContain("Past Events · Sales");
  });
});

describe("what each person is offered", () => {
  it("leaves out a page the role can't open", () => {
    setPolicyMatrix({ ...defaultMatrix, staff: { ...defaultMatrix.staff, proposals: "none" } });
    expect(find("pricing", actor("staff"))).toEqual([]);
    expect(find("connections", actor("staff"))).toEqual([]);
    expect(find("settings", actor("staff"))).toEqual(["Settings · Workspace"]);
  });

  it("offers My Templates to those who keep templates of their own", () => {
    expect(find("my templates")).toEqual(["My Templates · Settings"]);
    expect(find("my templates", actor("salesperson"))).toEqual(["My Templates · Settings"]);
    expect(find("my templates", actor("part_time_staff"))).toEqual([]);
  });

  it("leaves out a page the Admin hid from the role", () => {
    const seller = actor("salesperson");
    expect(find("pricing", seller)).toEqual(["Pricing · Sales"]);
    setNavHidden({ ...emptyNavHidden(), salesperson: ["sales.pricing", "sales.network"] });
    expect(find("pricing", seller)).toEqual([]);
    expect(find("clients", seller)).toEqual([]);
    expect(find("pricing")).toEqual(["Pricing · Sales"]);
  });

  it("finds a renamed tab by its new name, and an Admin's own tab", () => {
    expect(find("rate card", admin, { "nav.pricing": "Rate card" })).toEqual(["Rate card · Sales"]);
    expect(find("pricing", admin, { "nav.pricing": "Rate card" })).toEqual([]);
    expect(find("companies", admin, { "sales.network.tab.clients": "Companies" })).toEqual(["Companies · Sales"]);
    setNavLayout({ version: 1, groups: [{ id: "events", tabs: [{ id: "run-sheets", custom: true, name: "Run sheets" }] }] });
    expect(find("run sheets")).toEqual(["Run sheets · Events"]);
  });
});

describe("the search panel", () => {
  const record = { type: "client", id: "98500000-0000-4000-8000-000000000002", title: "Pricing Partners LLC", subtitle: "Organization", path: "/clients/c-1", score: 1 };
  const type = (text: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });
  beforeEach(() => {
    vi.useFakeTimers();
    api.search.mockReset().mockResolvedValue([record]);
  });

  it("shows pages at once and the records below them when they arrive", async () => {
    render(<GlobalSearch onOpen={() => undefined} />);
    type("pricing");
    expect(screen.getByRole("region", { name: "Pages" }).textContent).toContain("Pricing · Sales");
    expect(api.search).not.toHaveBeenCalled();
    await settle();
    expect(screen.getAllByRole("button").filter((button) => button.className === "search-result").map((button) => button.textContent))
      .toEqual(["Pricing · Sales", "Pricing Partners LLCClient · Organization"]);
  });

  it("moves between the box, the pages and the records with the arrow keys", async () => {
    render(<GlobalSearch onOpen={() => undefined} />);
    type("pricing");
    await settle();
    const box = screen.getByRole("textbox");
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    box.focus();
    press("ArrowDown");
    expect(document.activeElement?.textContent).toBe("Pricing · Sales");
    press("ArrowDown");
    expect(document.activeElement?.textContent).toContain("Pricing Partners LLC");
    press("ArrowDown");
    expect(document.activeElement?.textContent).toContain("Pricing Partners LLC");
    press("ArrowUp");
    press("ArrowUp");
    expect(document.activeElement).toBe(box);
  });

  it("opens the first result on Enter in the box", () => {
    const opened = vi.fn();
    render(<GlobalSearch onOpen={opened} />);
    type("pricing");
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(opened).toHaveBeenCalledWith("/sales/pricing");
  });

  it("says so when no page and no record matches", async () => {
    api.search.mockResolvedValue([]);
    render(<GlobalSearch onOpen={() => undefined} />);
    type("zzzz");
    await settle();
    expect(screen.getByText("No matching pages or records")).toBeTruthy();
  });
});
