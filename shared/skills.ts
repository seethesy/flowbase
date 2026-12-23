import { z } from "zod";
import { id, text } from "./schema-primitives";

// Staff skills: what someone can do (bartending, forklift, food
// handler…), apart from Positions, which are what someone is booked as. Skills
// sit in categories; Admins manage both on Company settings › Lists › Skills and add
// skills to anyone (staff.skills.write). Archived skills stay on the people who
// have them, greyed, and can't be added to more people.

export const skillCategorySchema = z.object({
  id,
  name: z.string(),
  sortOrder: z.number().int(),
  archived: z.boolean(),
});
export type SkillCategory = z.infer<typeof skillCategorySchema>;

export const skillSchema = z.object({
  id,
  categoryId: id,
  name: z.string(),
  sortOrder: z.number().int(),
  archived: z.boolean(),
  // How many listed staff have it.
  people: z.number().int(),
});
export type Skill = z.infer<typeof skillSchema>;

// GET /api/skills: every category and skill (archived ones too, for the
// greyed chips), and each position's suggested skills by its label.
export const skillCatalogSchema = z.object({
  categories: z.array(skillCategorySchema),
  skills: z.array(skillSchema),
  positionSkills: z.record(z.string(), z.array(id)),
});
export type SkillCatalog = z.infer<typeof skillCatalogSchema>;

// DELETE /api/skills/archived: how many skills and categories went, and the
// names of the skills kept because people still have them.
export const deletedSkillsSchema = z.object({ deleted: z.number().int(), kept: z.array(z.string()) });
export type DeletedSkills = z.infer<typeof deletedSkillsSchema>;

// One of a person's skills, as the staff directory and the staff page show it.
export const staffSkillSchema = z.object({
  id,
  name: z.string(),
  categoryId: id,
  category: z.string(),
  archived: z.boolean(),
  note: z.string(),
});
export type StaffSkill = z.infer<typeof staffSkillSchema>;

const name = text(100).min(1, "Enter a name.");
export const skillCategoryInputSchema = z.object({ name }).strict();
export const skillInputSchema = z.object({ name, categoryId: id }).strict();
export const skillUpdateSchema = z.object({ name: name.optional(), categoryId: id.optional() }).strict();
export const skillOrderSchema = z.object({
  ids: z.array(id).max(500).refine((ids) => new Set(ids).size === ids.length, "List each one once."),
}).strict();
export const SKILL_NOTE_MAX = 200;
// PUT /api/staff/<id>/skills: the person's whole set of skills, each with an
// optional note ("certified until 2027-06").
export const staffSkillsInputSchema = z.object({
  skills: z
    .array(z.object({ skillId: id, note: text(SKILL_NOTE_MAX).default("") }).strict())
    .max(200)
    .refine((rows) => new Set(rows.map((row) => row.skillId)).size === rows.length, "List each skill once."),
}).strict();
export type StaffSkillsInput = z.input<typeof staffSkillsInputSchema>;
// POST /api/skills/bulk: add or remove one skill for the selected people.
export const bulkSkillSchema = z.object({
  action: z.enum(["add", "remove"]),
  skillId: id,
  userIds: z.array(id).min(1, "Select people first.").max(500),
}).strict();
export type BulkSkillInput = z.infer<typeof bulkSkillSchema>;
// PUT /api/skills/positions/<list value id>: a position's suggested skills.
export const positionSkillsInputSchema = z.object({
  skillIds: z.array(id).max(50).refine((ids) => new Set(ids).size === ids.length, "List each skill once."),
}).strict();

// A skill filter's values: "category:<id>" picks every skill in the category,
// "skill:<id>" one skill. A person matches when they have any of them.
export const categoryFilterValue = (categoryId: string) => `category:${categoryId}`;
export const skillFilterValue = (skillId: string) => `skill:${skillId}`;
export function filterSkillIds(filter: readonly string[], skills: readonly Pick<Skill, "id" | "categoryId">[]): Set<string> {
  const ids = new Set<string>();
  for (const value of filter) {
    if (value.startsWith("skill:")) ids.add(value.slice(6));
    else if (value.startsWith("category:")) {
      const categoryId = value.slice(9);
      for (const skill of skills) if (skill.categoryId === categoryId) ids.add(skill.id);
    }
  }
  return ids;
}
// Whether someone with these skill ids passes the filter (no filter: everyone).
export const matchesSkillFilter = (personSkillIds: readonly string[], wanted: ReadonlySet<string>, filtering: boolean) =>
  !filtering || personSkillIds.some((skillId) => wanted.has(skillId));

// Skills grouped under their categories, in the Admin's order; categories with
// nothing to show are left out.
export function groupSkills<S extends { categoryId: string; sortOrder?: number; name: string }>(
  categories: readonly SkillCategory[],
  skills: readonly S[],
): { category: SkillCategory; skills: S[] }[] {
  const order = (a: { sortOrder?: number; name: string }, b: { sortOrder?: number; name: string }) =>
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name);
  return [...categories]
    .sort(order)
    .map((category) => ({ category, skills: skills.filter((skill) => skill.categoryId === category.id).sort(order) }))
    .filter((group) => group.skills.length > 0);
}

// The seeded list (migration 0178): categories in order, each with its skills.
export const defaultSkills: readonly { category: string; skills: readonly string[] }[] = [
  { category: "Bar", skills: ["Bartending", "Barback", "Mixology"] },
  { category: "Kitchen", skills: ["Food handler certified", "Prep cook", "Grill"] },
  { category: "Service", skills: ["Serving", "Banquet setup", "Coffee service"] },
  { category: "Operations", skills: ["Stocking", "Driving", "Forklift", "Event setup"] },
];
