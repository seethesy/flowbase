import { Hono } from "hono";
import { id } from "../../../shared/schema-primitives";
import {
  bulkSkillSchema,
  positionSkillsInputSchema,
  skillCategoryInputSchema,
  skillInputSchema,
  skillOrderSchema,
  skillUpdateSchema,
} from "../../../shared/skills";
import { requirePermission } from "../../auth";
import { idParam, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import {
  addSkill,
  addSkillCategory,
  bulkStaffSkill,
  deleteArchivedSkills,
  deleteSkill,
  deleteSkillCategory,
  getSkillCatalog,
  orderSkillCategories,
  orderSkills,
  renameSkillCategory,
  setPositionSkills,
  setSkillArchived,
  setSkillCategoryArchived,
  updateSkill,
} from "../../records/staff/skills";

const skillOrderInCategorySchema = skillOrderSchema.extend({ categoryId: id }).strict();

// Staff skills, mounted at /api/skills. Everyone who can see
// the directory reads the list; the record functions check who may change it
// (settings.manage for the list, staff.skills.write for people's skills).
export function skillRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/", requirePermission("staff.read"), async (c) =>
    c.json(await record(c, (db) => getSkillCatalog(db))));

  routes.post("/categories", requirePermission("staff.read"), async (c) => {
    const input = await parseBody(c, skillCategoryInputSchema);
    return c.json(await record(c, (db, actor) => addSkillCategory(db, actor, input)), 201);
  });
  routes.post("/categories/order", requirePermission("staff.read"), async (c) => {
    const input = await parseBody(c, skillOrderSchema);
    return c.json(await record(c, (db, actor) => orderSkillCategories(db, actor, input.ids)));
  });
  routes.patch("/categories/:id", requirePermission("staff.read"), async (c) => {
    const categoryId = idParam(c, "Skill category");
    const input = await parseBody(c, skillCategoryInputSchema);
    return c.json(await record(c, (db, actor) => renameSkillCategory(db, actor, categoryId, input)));
  });
  for (const [path, archived] of [["archive", true], ["restore", false]] as const)
    routes.post(`/categories/:id/${path}`, requirePermission("staff.read"), async (c) => {
      const categoryId = idParam(c, "Skill category");
      return c.json(await record(c, (db, actor) => setSkillCategoryArchived(db, actor, categoryId, archived)));
    });

  // Delete for good: archived ones only.
  routes.delete("/categories/:id", requirePermission("staff.read"), async (c) => {
    const categoryId = idParam(c, "Skill category");
    await record(c, (db, actor) => deleteSkillCategory(db, actor, categoryId));
    return c.json(null);
  });
  routes.delete("/archived", requirePermission("staff.read"), async (c) =>
    c.json(await record(c, (db, actor) => deleteArchivedSkills(db, actor))));
  routes.delete("/:id", requirePermission("staff.read"), async (c) => {
    const skillId = idParam(c, "Skill");
    await record(c, (db, actor) => deleteSkill(db, actor, skillId));
    return c.json(null);
  });

  routes.post("/bulk", requirePermission("staff.read"), async (c) => {
    const input = await parseBody(c, bulkSkillSchema);
    return c.json(await record(c, (db, actor) => bulkStaffSkill(db, actor, input)));
  });
  routes.post("/order", requirePermission("staff.read"), async (c) => {
    const input = await parseBody(c, skillOrderInCategorySchema);
    return c.json(await record(c, (db, actor) => orderSkills(db, actor, input.categoryId, input.ids)));
  });
  routes.put("/positions/:id", requirePermission("staff.read"), async (c) => {
    const positionId = idParam(c, "Position");
    const input = await parseBody(c, positionSkillsInputSchema);
    return c.json(await record(c, (db, actor) => setPositionSkills(db, actor, positionId, input.skillIds)));
  });
  routes.post("/", requirePermission("staff.read"), async (c) => {
    const input = await parseBody(c, skillInputSchema);
    return c.json(await record(c, (db, actor) => addSkill(db, actor, input)), 201);
  });
  routes.patch("/:id", requirePermission("staff.read"), async (c) => {
    const skillId = idParam(c, "Skill");
    const input = await parseBody(c, skillUpdateSchema);
    return c.json(await record(c, (db, actor) => updateSkill(db, actor, skillId, input)));
  });
  for (const [path, archived] of [["archive", true], ["restore", false]] as const)
    routes.post(`/:id/${path}`, requirePermission("staff.read"), async (c) => {
      const skillId = idParam(c, "Skill");
      return c.json(await record(c, (db, actor) => setSkillArchived(db, actor, skillId, archived)));
    });
  return routes;
}
