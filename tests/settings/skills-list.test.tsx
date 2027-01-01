import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SkillCatalog } from "../../shared/skills";
import { SkillsList } from "../../src/features/settings/lists/skills-list";
import { openCategoriesKey } from "../../src/features/settings/lists/open-categories";
import { queryClient } from "../../src/app/queryClient";
import { skillsApi } from "../../src/services/skills";

// Company settings › Setup › Lists › Skills. Invented names only.
const viewer = vi.hoisted(() => ({ userId: "u1" }));
vi.mock("../../src/app/permissions", () => ({ usePermissions: () => ({ actor: { userId: viewer.userId, role: "admin" }, can: () => true }) }));

const uuid = (group: number, index: number) => `${group}1000000-0000-4000-8000-00000000000${index}`;
const category = (index: number, name: string, archived = false) => ({ id: uuid(1, index), name, sortOrder: index, archived });
const skill = (index: number, name: string, of: number, archived = false) =>
  ({ id: uuid(2, index), categoryId: uuid(1, of), name, sortOrder: index, archived });
const catalog: SkillCatalog = {
  categories: [category(1, "Bar"), category(2, "Kitchen"), category(3, "Service"), category(4, "Old", true)],
  skills: [skill(1, "Bartending", 1), skill(2, "Barback", 1), skill(3, "Grill", 2), skill(4, "Serving", 3), skill(5, "Juggling", 3, true)],
};
const mount = async () => {
  const view = render(<SkillsList />);
  await screen.findByRole("region", { name: "Bar" });
  return view;
};
const toggle = (name: string) => within(screen.getByRole("region", { name })).getByRole("button", { name: new RegExp(`^${name} · `) });
const openOnes = () => ["Bar", "Kitchen", "Service"].filter((name) => toggle(name).getAttribute("aria-expanded") === "true");

describe("the skill categories", () => {
  beforeEach(() => {
    viewer.userId = "u1";
    window.localStorage.clear();
    queryClient.clear();
    vi.spyOn(skillsApi, "catalog").mockResolvedValue(catalog);
  });
  afterEach(() => vi.restoreAllMocks());

  it("sum up the live list and name each category's skills, with no number of people", async () => {
    await mount();
    expect(screen.getByText("3 categories, 4 skills")).toBeInTheDocument();
    expect(toggle("Bar")).toHaveTextContent("Bar · 2 skills");
    expect(toggle("Kitchen")).toHaveTextContent("Kitchen · 1 skill");
    expect(document.body.textContent).not.toMatch(/\d+ (people|person)/);
  });

  it("open on the first two, and remember what this person opens and closes on this device", async () => {
    const view = await mount();
    expect(openOnes()).toEqual(["Bar", "Kitchen"]);
    expect(screen.queryByText("Serving")).toBeNull();
    fireEvent.click(toggle("Service"));
    fireEvent.click(toggle("Bar"));
    expect(openOnes()).toEqual(["Kitchen", "Service"]);
    expect(screen.getByText("Serving")).toBeInTheDocument();
    view.unmount();
    const again = await mount();
    expect(openOnes()).toEqual(["Kitchen", "Service"]);
    again.unmount();
    // Someone else on the same device starts with the first two.
    viewer.userId = "u2";
    await mount();
    expect(openOnes()).toEqual(["Bar", "Kitchen"]);
  });

  it("Expand All opens every category and then reads Collapse All", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Expand All" }));
    expect(openOnes()).toEqual(["Bar", "Kitchen", "Service"]);
    fireEvent.click(screen.getByRole("button", { name: "Collapse All" }));
    expect(openOnes()).toEqual([]);
    expect(screen.getByRole("button", { name: "Expand All" })).toBeInTheDocument();
  });

  it("still open when what is stored can't be read", async () => {
    window.localStorage.setItem(openCategoriesKey("u1"), "{");
    await mount();
    expect(openOnes()).toEqual(["Bar", "Kitchen"]);
  });

  it("add a skill in the category it is typed in, and open a new category", async () => {
    const add = vi.spyOn(skillsApi, "add").mockResolvedValue(skill(6, "Plating", 2));
    const addCategory = vi.spyOn(skillsApi, "addCategory").mockResolvedValue(category(5, "Languages"));
    await mount();
    const kitchen = within(screen.getByRole("region", { name: "Kitchen" }));
    const field = kitchen.getByRole("textbox", { name: "New Skill in Kitchen" });
    expect(field).toHaveAttribute("placeholder", "New Skill in Kitchen");
    fireEvent.change(field, { target: { value: " Plating " } });
    await act(async () => { fireEvent.click(kitchen.getByRole("button", { name: "Add to Kitchen" })); });
    expect(add).toHaveBeenCalledWith("Plating", uuid(1, 2));
    fireEvent.change(screen.getByRole("textbox", { name: "New Category" }), { target: { value: "Languages" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add Category" })); });
    expect(addCategory).toHaveBeenCalledWith("Languages");
    expect(JSON.parse(window.localStorage.getItem(openCategoriesKey("u1"))!)).toContain(uuid(1, 5));
  });

  it("are ordered by their handles, a skill within its own category", async () => {
    const order = vi.spyOn(skillsApi, "order").mockResolvedValue(catalog);
    const orderCategories = vi.spyOn(skillsApi, "orderCategories").mockResolvedValue(catalog);
    await mount();
    const press = (name: string) => act(async () => {
      fireEvent.keyDown(screen.getByRole("button", { name: `Reorder ${name}. Drag, or press the arrow keys.` }), { key: "ArrowDown" });
    });
    await press("Bartending");
    expect(order).toHaveBeenCalledWith(uuid(1, 1), [uuid(2, 2), uuid(2, 1)]);
    await press("Kitchen");
    expect(orderCategories).toHaveBeenCalledWith([uuid(1, 1), uuid(1, 3), uuid(1, 2)]);
    // The two that were open still are.
    expect(openOnes()).toEqual(["Bar", "Kitchen"]);
  });

  it("move a skill to another category as it is renamed", async () => {
    const update = vi.spyOn(skillsApi, "update").mockResolvedValue(skill(3, "Grill", 1));
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Rename Grill" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Category of Grill" }));
    fireEvent.click(screen.getByRole("option", { name: "Bar" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    expect(update).toHaveBeenCalledWith(uuid(2, 3), { name: "Grill", categoryId: uuid(1, 1) });
  });

  it("Delete All names the skills it kept", async () => {
    vi.spyOn(skillsApi, "removeArchived").mockResolvedValue({ deleted: 1, kept: ["Juggling"] });
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Delete All" }));
    const asked = await screen.findByRole("alertdialog");
    await act(async () => { fireEvent.click(within(asked).getByRole("button", { name: "Delete All" })); });
    expect(await screen.findByText(/Kept because people still have them/)).toHaveTextContent("Kept because people still have them: Juggling.");
  });
});
