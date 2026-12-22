import { Hono } from "hono";
import { proposalRequestInputSchema, staffCreateSchema, staffUpdateSchema } from "../../../shared/staff";
import { requestProposalBio } from "../../records/staff/proposal-bio";
import { completedTasksOf } from "../../records/staff/completed-tasks";
import { setStaffSkills } from "../../records/staff/skills";
import { staffSkillsInputSchema } from "../../../shared/skills";
import { requirePermission } from "../../auth";
import {
  idParam,
  parseBody,
  recordRunner,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  createStaffMember,
  getStaffMember,
  listStaff,
  updateStaffMember,
} from "../../records/staff/staff";

// Staff directory, mounted at /api/staff. The record module limits which
// fields a non-Admin may change (their own phone number and SMS consent).
export function staffRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/", requirePermission("staff.read"), async (c) =>
    c.json(await record(c, (db, actor) => listStaff(db, actor))),
  );
  // A staff member without a Flowbase account: Admin only.
  routes.post("/", requirePermission("users.manage"), async (c) => {
    const input = await parseBody(c, staffCreateSchema);
    return c.json(await record(c, (db, actor) => createStaffMember(db, actor, input)), 201);
  });
  routes.get("/:id", requirePermission("staff.read"), async (c) => {
    const id = idParam(c, "Staff member");
    return c.json(await record(c, (db, actor) => getStaffMember(db, actor, id)));
  });
  // The tasks they finished: their own, or anyone's with tasks.completed.read.
  routes.get("/:id/completed-tasks", requirePermission("staff.read"), async (c) => {
    const id = idParam(c, "Staff member");
    return c.json(await record(c, (db, actor) => completedTasksOf(db, actor, id)));
  });
  // A person's own proposal title and bio, for Admin approval.
  routes.post("/:id/proposal-request", requirePermission("staff.update_self"), async (c) => {
    const id = idParam(c, "Staff member");
    const input = await parseBody(c, proposalRequestInputSchema);
    return c.json(await record(c, (db, actor) => requestProposalBio(db, actor, id, input)));
  });
  // The person's whole set of skills (staff.skills.write).
  routes.put("/:id/skills", requirePermission("staff.read"), async (c) => {
    const id = idParam(c, "Staff member");
    const input = await parseBody(c, staffSkillsInputSchema);
    return c.json(await record(c, (db, actor) => setStaffSkills(db, actor, id, input)));
  });
  routes.patch("/:id", requirePermission("staff.update_self"), async (c) => {
    const id = idParam(c, "Staff member");
    const input = await parseBody(c, staffUpdateSchema);
    return c.json(
      await record(c, (db, actor) => updateStaffMember(db, actor, id, input)),
    );
  });
  return routes;
}
