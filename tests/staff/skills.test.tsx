import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  categoryFilterValue,
  filterSkillIds,
  groupSkills,
  matchesSkillFilter,
  skillFilterValue,
  type SkillCatalog,
} from "../../shared/skills";
import { PersonPicker } from "../../src/features/staff/person-picker";
import { SkillChips } from "../../src/features/staff/skills";
import { skillsApi } from "../../src/services/skills";

// Staff skills: the skill filter, chips, and the staffing
// person picker's Skill filter. Invented names only.
const bar = "c1000000-0000-4000-8000-000000000001";
const ops = "c1000000-0000-4000-8000-000000000002";
const bartending = "d1000000-0000-4000-8000-000000000001";
const barback = "d1000000-0000-4000-8000-000000000002";
const stocking = "d1000000-0000-4000-8000-000000000003";
const catalog: SkillCatalog = {
  categories: [
    { id: ops, name: "Operations", sortOrder: 1, archived: false },
    { id: bar, name: "Bar", sortOrder: 0, archived: false },
  ],
  skills: [
    { id: stocking, categoryId: ops, name: "Stocking", sortOrder: 0, archived: false, people: 1 },
    { id: barback, categoryId: bar, name: "Barback", sortOrder: 1, archived: false, people: 0 },
    { id: bartending, categoryId: bar, name: "Bartending", sortOrder: 0, archived: false, people: 1 },
  ],
  positionSkills: { Bartender: [bartending] },
};

describe("the skill filter", () => {
  it("a category picks every skill in it; a skill picks itself", () => {
    expect([...filterSkillIds([categoryFilterValue(bar)], catalog.skills)].sort()).toEqual([bartending, barback].sort());
    expect([...filterSkillIds([skillFilterValue(stocking)], catalog.skills)]).toEqual([stocking]);
  });
  it("matches anyone with any chosen skill, and everyone without a filter", () => {
    const wanted = filterSkillIds([categoryFilterValue(bar)], catalog.skills);
    expect(matchesSkillFilter([bartending], wanted, true)).toBe(true);
    expect(matchesSkillFilter([stocking], wanted, true)).toBe(false);
    expect(matchesSkillFilter([], new Set(), false)).toBe(true);
  });
  it("groups skills under categories in the Admin's order", () => {
    expect(groupSkills(catalog.categories, catalog.skills).map(({ category, skills }) => [category.name, skills.map((skill) => skill.name)]))
      .toEqual([["Bar", ["Bartending", "Barback"]], ["Operations", ["Stocking"]]]);
  });
  it("shows up to three chips, then +N, with archived ones greyed", () => {
    const skill = (name: string, archived = false) => ({ id: crypto.randomUUID(), name, categoryId: bar, category: "Bar", archived, note: "" });
    const { container } = render(<SkillChips skills={[skill("A"), skill("B", true), skill("C"), skill("D")]} />);
    expect([...container.querySelectorAll(".skill-chip")].map((chip) => chip.textContent)).toEqual(["A", "B", "C", "+1"]);
    expect(container.querySelector(".skill-chip.is-archived")).toHaveTextContent("B");
  });
});

const dana = { id: "a1000000-0000-4000-8000-000000000001", name: "Dana Fox", skills: [bartending] };
const adam = { id: "a1000000-0000-4000-8000-000000000002", name: "Adam Hale", skills: [stocking] };
const kai = { id: "a1000000-0000-4000-8000-000000000003", name: "Kai Brooks", skills: [] };
const renderPicker = (props: { position?: string; currentId?: string; value?: string } = {}) =>
  render(<PersonPicker value={props.value ?? ""} people={[dana, adam, kai]} date="2026-12-18" position={props.position}
    currentId={props.currentId} placeholder="No one yet" placeholderId="staffing-sheet.role.no-one" onPick={vi.fn()} />);
const openPicker = () => {
  fireEvent.click(screen.getByRole("combobox", { name: "Person" }));
  return screen.getByRole("dialog", { name: "Person" });
};
const names = (dialog: HTMLElement) => within(dialog).queryAllByRole("option").map((option) => option.textContent);

describe("the person picker's Skill filter", () => {
  afterEach(() => vi.restoreAllMocks());

  it("picking Bartending lists only people with it, with the skill as a chip", async () => {
    vi.spyOn(skillsApi, "catalog").mockResolvedValue(catalog);
    renderPicker();
    const dialog = openPicker();
    expect(names(dialog)).toEqual(["Adam Hale", "Dana Fox", "Kai Brooks"]);
    fireEvent.click(await within(dialog).findByRole("combobox", { name: "Filter by skill" }));
    fireEvent.click(await screen.findByRole("option", { name: "Bartending" }));
    expect(names(dialog)).toEqual(["Dana FoxBartending"]);
    expect(within(dialog).getByRole("group", { name: "Skill filter" })).toHaveTextContent("Bartending");
  });

  it("a Bartender role opens with its suggested skill on; Clear shows everyone again", async () => {
    vi.spyOn(skillsApi, "catalog").mockResolvedValue(catalog);
    renderPicker({ position: "Bartender" });
    const dialog = openPicker();
    await within(dialog).findByRole("button", { name: "Clear skill filter" });
    expect(names(dialog)).toEqual(["Dana FoxBartending"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear skill filter" }));
    expect(names(dialog)).toEqual(["Adam Hale", "Dana Fox", "Kai Brooks"]);
  });

  it("never hides the person already on the role", async () => {
    vi.spyOn(skillsApi, "catalog").mockResolvedValue(catalog);
    renderPicker({ position: "Bartender", currentId: kai.id, value: kai.name });
    const dialog = openPicker();
    await within(dialog).findByRole("button", { name: "Clear skill filter" });
    expect(names(dialog)).toEqual(["Dana FoxBartending", "Kai Brooks"]);
  });
});
