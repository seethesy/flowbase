import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "../../shared/access";
import { fallbackSettings } from "../../shared/settings";
import { ListSettings } from "../../src/features/settings/lists/list-settings";
import { opensFor } from "../../src/features/settings/lists/used-in";
import { skillsApi } from "../../src/services/skills";

// Company settings › Setup › Lists: the picker and its Used In row. Invented names only.
const viewer = vi.hoisted(() => ({ role: "admin" }));
vi.mock("../../src/app/permissions", () => ({
  usePermissions: () => ({ actor: { userId: "u1", role: viewer.role }, can: () => true }),
}));
vi.mock("../../src/services/settings", () => ({ settingsApi: {}, useBusinessSettings: () => fallbackSettings }));

const mount = async (address = "/company-settings/setup?tab=lists") => {
  render(<MemoryRouter initialEntries={[address]}><ListSettings /></MemoryRouter>);
  // The skills load.
  await act(async () => {});
};
const field = () => screen.getByRole("button", { name: /^List / });
const open = () => {
  fireEvent.click(field());
  return screen.getByRole("dialog", { name: "Search Lists" });
};
const search = () => screen.getByRole("combobox", { name: "Search Lists" });
const highlighted = () => document.getElementById(search().getAttribute("aria-activedescendant") ?? "")?.getAttribute("aria-label");

describe("the Lists picker", () => {
  beforeEach(() => {
    viewer.role = "admin";
    vi.spyOn(skillsApi, "catalog").mockResolvedValue({ categories: [], skills: [] });
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows the chosen list with its section, and every list with its number of values", async () => {
    await mount("/company-settings/setup?tab=lists&list=event_type");
    expect(field()).toHaveTextContent("Event Types · Sales and Events");
    const panel = open();
    expect(within(panel).getAllByRole("group").map((group) => group.querySelector("p")?.textContent))
      .toEqual(["Staffing", "Sales and Events", "Kitchen", "Inventory", "Marketing"]);
    expect(within(panel).getAllByRole("option")).toHaveLength(19);
    expect(within(panel).getByRole("option", { name: "Event Types, 4 values" })).toHaveAttribute("aria-selected", "true");
    expect(within(panel).getByRole("option", { name: "Service Types, 1 value" })).toHaveAttribute("aria-selected", "false");
  });

  it("narrows to matching lists, and says when none match", async () => {
    await mount();
    const panel = open();
    fireEvent.change(search(), { target: { value: "allerg" } });
    expect(within(panel).getAllByRole("option").map((option) => option.getAttribute("aria-label"))).toEqual(["Allergens, 9 values"]);
    expect(within(panel).getAllByRole("group")).toHaveLength(1);
    fireEvent.change(search(), { target: { value: "zzz" } });
    expect(within(panel).queryAllByRole("option")).toEqual([]);
    expect(within(panel).getByText("No list matches")).toBeInTheDocument();
  });

  it("is chosen from by keyboard alone", async () => {
    await mount();
    open();
    expect(highlighted()).toMatch(/^Staff Positions/);
    fireEvent.keyDown(search(), { key: "ArrowRight" });
    fireEvent.keyDown(search(), { key: "ArrowDown" });
    expect(highlighted()).toMatch(/^Dress Code Presets/);
    fireEvent.keyDown(search(), { key: "ArrowUp" });
    expect(highlighted()).toMatch(/^Skills/);
    fireEvent.change(search(), { target: { value: "trucks" } });
    expect(highlighted()).toBe("Vehicles, 3 values");
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(field()).toHaveTextContent("Vehicles · Inventory");
    expect(screen.getByRole("list", { name: "Vehicles" })).toBeInTheDocument();
    open();
    fireEvent.keyDown(search(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(field()).toHaveTextContent("Vehicles");
  });
});

describe("Used In", () => {
  beforeEach(() => void vi.spyOn(skillsApi, "catalog").mockResolvedValue({ categories: [], skills: [] }));
  afterEach(() => { viewer.role = "admin"; vi.restoreAllMocks(); });
  const places = () => within(screen.getByRole("list", { name: "Used in" })).getAllByRole("listitem");

  it("links each place, and says when a list is used nowhere", async () => {
    await mount("/company-settings/setup?tab=lists&list=event_type");
    expect(places().map((place) => [place.textContent, within(place).getByRole("link").getAttribute("href")])).toEqual([
      ["Lead Form", "/leads"], ["Event Page", "/events/overview"], ["Proposals", "/proposals"],
      ["Suggested Tasks", "/company-settings/setup?tab=events&section=automatic-tasks"], ["Sales Reports", "/sales/analytics"],
    ]);
    fireEvent.click(field());
    fireEvent.click(screen.getByRole("option", { name: /^Vehicles/ }));
    expect(screen.getByText("Not used anywhere yet. Safe to leave empty.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Used in" })).toBeNull();
  });

  it("shows a place the viewer can't open as a plain chip", async () => {
    viewer.role = "staff";
    await mount("/company-settings/setup?tab=lists&list=event_type");
    const staff: Actor = { userId: "u1", role: "staff" };
    expect(opensFor("/company-settings/setup?tab=events&section=automatic-tasks", staff)).toBe(false);
    const suggested = places().find((place) => place.textContent === "Suggested Tasks")!;
    expect(within(suggested).queryByRole("link")).toBeNull();
    // A place their role opens stays a link.
    expect(opensFor("/tasks", staff)).toBe(true);
  });
});
