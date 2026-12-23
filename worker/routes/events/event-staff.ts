import { Hono } from "hono";
import {
  productionLeadsInputSchema,
  removalOptionsSchema,
  shiftInputSchema,
  slotInputSchema,
  slotUpdateSchema,
} from "../../../shared/event-staff";
import { requirePermission } from "../../auth";
import {
  idParam,
  parseBody,
  recordRunner,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  addSlots,
  archiveShift,
  archiveSlot,
  createShift,
  getRoster,
  updateShift,
  updateSlot,
} from "../../records/events/event-staff";
import { setProductionLeads } from "../../records/events/events";
import { eventRoleCreateSchema, eventStaffingNotesSchema, sheetRoleUpdateSchema } from "../../../shared/schedule";
import { addEventRole, removeEventRole, restoreEventRole, setEventStaffingNotes, updateEventRole } from "../../records/staff/schedule";

// Staff roster and Production Leads, mounted at /api/events. Every
// roster call answers with the whole roster. Events the user can't see answer 404.
export function eventStaffRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const eventId = (c: AppContext) => idParam(c, "Event");

  routes.get("/:id/roster", requirePermission("events.read"), async (c) => {
    const id = eventId(c);
    return c.json(await record(c, (db, actor) => getRoster(db, actor, id)));
  });
  routes.put(
    "/:id/production-leads",
    requirePermission("events.production_leads"),
    async (c) => {
      const id = eventId(c);
      const input = await parseBody(c, productionLeadsInputSchema);
      return c.json(
        await record(c, (db, actor) => setProductionLeads(db, actor, id, input)),
      );
    },
  );
  routes.post("/:id/shifts", requirePermission("events.write"), async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, shiftInputSchema);
    return c.json(
      await record(c, (db, actor) => createShift(db, actor, id, input)),
      201,
    );
  });
  routes.put(
    "/:id/shifts/:shiftId",
    requirePermission("events.write"),
    async (c) => {
      const id = eventId(c);
      const shiftId = idParam(c, "Shift", "shiftId");
      const input = await parseBody(c, shiftInputSchema);
      return c.json(
        await record(c, (db, actor) =>
          updateShift(db, actor, id, shiftId, input),
        ),
      );
    },
  );
  routes.post(
    "/:id/shifts/:shiftId/archive",
    requirePermission("events.write"),
    async (c) => {
      const id = eventId(c);
      const shiftId = idParam(c, "Shift", "shiftId");
      const options = await parseBody(c, removalOptionsSchema);
      return c.json(
        await record(c, (db, actor) => archiveShift(db, actor, id, shiftId, options.notifyRemovedStaff)),
      );
    },
  );
  routes.post("/:id/slots", requirePermission("events.write"), async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, slotInputSchema);
    return c.json(
      await record(c, (db, actor) => addSlots(db, actor, id, input)),
      201,
    );
  });
  routes.patch(
    "/:id/slots/:slotId",
    requirePermission("events.write"),
    async (c) => {
      const id = eventId(c);
      const slotId = idParam(c, "Staffing slot", "slotId");
      const input = await parseBody(c, slotUpdateSchema);
      return c.json(
        await record(c, (db, actor) =>
          updateSlot(db, actor, id, slotId, input),
        ),
      );
    },
  );
  routes.post(
    "/:id/slots/:slotId/archive",
    requirePermission("events.write"),
    async (c) => {
      const id = eventId(c);
      const slotId = idParam(c, "Staffing slot", "slotId");
      const options = await parseBody(c, removalOptionsSchema);
      return c.json(await record(c, (db, actor) =>
        archiveSlot(db, actor, id, slotId, options.notifyRemovedStaff)));
    },
  );
  // The Staffing card: the Schedule's roles and Notes for this event.
  routes.post("/:id/staffing/roles", requirePermission("events.write"), async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, eventRoleCreateSchema);
    return c.json(await record(c, (db, actor) => addEventRole(db, actor, id, input)), 201);
  });
  routes.patch("/:id/staffing/roles/:roleId", requirePermission("events.write"), async (c) => {
    const id = eventId(c);
    const roleId = idParam(c, "Role", "roleId");
    const input = await parseBody(c, sheetRoleUpdateSchema);
    return c.json(await record(c, (db, actor) => updateEventRole(db, actor, id, roleId, input)));
  });
  routes.post("/:id/staffing/roles/:roleId/archive", requirePermission("events.write"), async (c) => {
    const id = eventId(c);
    const roleId = idParam(c, "Role", "roleId");
    return c.json(await record(c, (db, actor) => removeEventRole(db, actor, id, roleId)));
  });
  routes.post("/:id/staffing/roles/:roleId/restore", requirePermission("events.write"), async (c) => {
    const id = eventId(c);
    const roleId = idParam(c, "Role", "roleId");
    return c.json(await record(c, (db, actor) => restoreEventRole(db, actor, id, roleId)));
  });
  routes.put("/:id/staffing/notes", requirePermission("events.write"), async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, eventStaffingNotesSchema);
    return c.json(await record(c, (db, actor) => setEventStaffingNotes(db, actor, id, input.notes)));
  });
  return routes;
}
