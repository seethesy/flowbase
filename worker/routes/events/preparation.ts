import { Hono } from "hono";
import { kitchenAddSchema, kitchenLineUpdateSchema, kitchenTimesInputSchema } from "../../../shared/kitchen-menu";
import { regenerateInputSchema, refreshableOutputSchema, refreshOutputInputSchema } from "../../../shared/planning";
import {
  pullGroupInputSchema,
  pullGroupMoveSchema,
  pullGroupUpdateSchema,
  pullPullersInputSchema,
  pullLineInputSchema,
  pullLineMoveSchema,
  pullLineStatusInputSchema,
  pullLineUpdateSchema,
  pullScheduleInputSchema,
  pullSubitemInputSchema,
} from "../../../shared/pull-list";
import { rentalRequestUpdateSchema } from "../../../shared/rental-requests";
import { truckAssignmentInputSchema, truckInputSchema, truckLineInputSchema, truckStatusSchema } from "../../../shared/trucks";
import { closeoutInputSchema } from "../../../shared/closeout";
import { requirePermission } from "../../auth";
import { idParam, parseBody, recordRunner, type AppEnv, type RunWithDb } from "../../hono";
import { touches } from "../../realtime";
import {
  addKitchenLine,
  getKitchenMenu,
  previewKitchenRegeneration,
  regenerateKitchenMenu,
  removeKitchenLine,
  restoreKitchenLine,
  setLeavesKitchen,
  updateKitchenLine,
} from "../../records/kitchen/kitchen-menu";
import { closeOutEvent, getCloseout } from "../../records/events/closeout";
import { getPlanningProgress, retryPreparationStep } from "../../records/events/planning";
import { previewPlanningRefresh, regeneratePlanningOutput } from "../../records/events/planning-refresh";
import { listRentalRequests, updateRentalRequest } from "../../records/inventory/rental-requests";
import { assignTruck, createTruck, getTruckLog, movePullLineToTruck, removeTruckAssignment, setTruckStatus } from "../../records/events/trucks";
import {
  addPullLine,
  affectsSupplies,
  getPullList,
  previewPullRegeneration,
  regeneratePullList,
  removePullLine,
  setPullPullers,
  setPullLineStatus,
  setPullSchedule,
  setPullSubitem,
  updatePullLine,
} from "../../records/events/pull-list";
import { addPullGroup, movePullGroup, movePullLine, removePullGroup, renamePullGroup } from "../../records/events/pull-list-sections";

// Preparation steps, the pull list and the kitchen menu, mounted at
// /api/events. Anyone who can open the event reads; the records check who may edit.
export function preparationRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const read = requirePermission("events.read");

  // Post-event closeout and returns.
  routes.get("/:id/closeout", read, async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getCloseout(db, actor, id)));
  });
  routes.post("/:id/closeout", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, closeoutInputSchema);
    return c.json(await record(c, (db, actor) => closeOutEvent(db, actor, id, input)), 201);
  });
  routes.get("/:id/trucks", read, async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getTruckLog(db, actor, id)));
  });
  routes.post("/:id/trucks", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, truckInputSchema);
    return c.json(await record(c, async (db, actor) => {
      await createTruck(db, actor, id, input.name);
      return getTruckLog(db, actor, id);
    }), 201);
  });
  routes.patch("/:id/trucks/:truckId/status", read, async (c) => {
    const id = idParam(c, "Event"), truckId = idParam(c, "Truck", "truckId");
    const input = await parseBody(c, truckStatusSchema);
    return c.json(await record(c, async (db, actor) => {
      await setTruckStatus(db, actor, id, truckId, input);
      return getTruckLog(db, actor, id);
    }));
  });
  routes.post("/:id/trucks/assignments", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, truckAssignmentInputSchema);
    return c.json(await record(c, (db, actor) => assignTruck(db, actor, id, input)), 201);
  });
  routes.post("/:id/trucks/assignments/:assignmentId/archive", read, async (c) => {
    const id = idParam(c, "Event"), assignmentId = idParam(c, "Truck assignment", "assignmentId");
    return c.json(await record(c, (db, actor) => removeTruckAssignment(db, actor, id, assignmentId)));
  });
  routes.put("/:id/trucks/lines/:lineId", read, async (c) => {
    const id = idParam(c, "Event"), lineId = idParam(c, "Pull-list line", "lineId");
    const input = await parseBody(c, truckLineInputSchema);
    return c.json(await record(c, (db, actor) => movePullLineToTruck(db, actor, id, lineId, input.truckId)));
  });

  routes.get("/:id/rental-requests", read, async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => listRentalRequests(db, actor, id)));
  });
  routes.put("/:id/rental-requests/:vendorId", read, async (c) => {
    const id = idParam(c, "Event");
    const vendorId = idParam(c, "Vendor", "vendorId");
    const input = await parseBody(c, rentalRequestUpdateSchema);
    return c.json(await record(c, (db, actor) => updateRentalRequest(db, actor, id, vendorId, input)));
  });

  routes.get("/:id/planning", read, async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getPlanningProgress(db, actor, id)));
  });
  // The steps start on their own when the event reaches Confirmed; the
  // Admin retries one that failed (from the event's History).
  routes.post("/:id/planning/steps/:step/retry", read, async (c) => {
    const id = idParam(c, "Event");
    const step = c.req.param("step");
    return c.json(await record(c, (db, actor) => retryPreparationStep(db, actor, id, step)));
  });
  routes.post("/:id/planning/outputs/:kind/preview", read, async (c) => {
    const id = idParam(c, "Event");
    const kind = refreshableOutputSchema.parse(c.req.param("kind"));
    return c.json(await record(c, (db, actor) => previewPlanningRefresh(db, actor, id, kind)));
  });
  routes.post("/:id/planning/outputs/:kind/regenerate", read, async (c) => {
    const id = idParam(c, "Event");
    const kind = refreshableOutputSchema.parse(c.req.param("kind"));
    const input = await parseBody(c, refreshOutputInputSchema);
    return c.json(await record(c, (db, actor) => regeneratePlanningOutput(db, actor, id, kind, input.expectedStaleAt)));
  });

  // Pull list. Adding a line, checking one off and removing one's own
  // unchecked line need only the event; everything else is the Admin's (the
  // records return 403).
  routes.get("/:id/pull-list", read, async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getPullList(db, actor, id)));
  });
  routes.post("/:id/pull-list/lines", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, pullLineInputSchema);
    return c.json(await record(c, (db, actor) => addPullLine(db, actor, id, input)), 201);
  });
  routes.patch("/:id/pull-list/lines/:lineId", read, async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Pull list line", "lineId");
    const input = await parseBody(c, pullLineUpdateSchema);
    // The line's own area (worker/realtime.ts); a quantity or list
    // change also changes the event's supply requirements.
    if (affectsSupplies(input)) touches(c, "inventory");
    return c.json(await record(c, (db, actor) => updatePullLine(db, actor, id, lineId, input)));
  });
  // The Subitem for an "Each event picks" line (Admin).
  routes.put("/:id/pull-list/lines/:lineId/subitem", read, async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Pull list line", "lineId");
    const input = await parseBody(c, pullSubitemInputSchema);
    return c.json(await record(c, (db, actor) => setPullSubitem(db, actor, id, lineId, input)));
  });
  routes.post("/:id/pull-list/lines/:lineId/status", read, async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Pull list line", "lineId");
    const input = await parseBody(c, pullLineStatusInputSchema);
    return c.json(
      await record(c, (db, actor) => setPullLineStatus(db, actor, id, lineId, input.status)),
    );
  });
  routes.post("/:id/pull-list/lines/:lineId/archive", read, async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Pull list line", "lineId");
    return c.json(await record(c, (db, actor) => removePullLine(db, actor, id, lineId)));
  });
  // A line's place on its list: its section and the line it goes before.
  routes.post("/:id/pull-list/lines/:lineId/move", read, async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Pull list line", "lineId");
    const input = await parseBody(c, pullLineMoveSchema);
    return c.json(await record(c, (db, actor) => movePullLine(db, actor, id, lineId, input)));
  });
  // The sections of its lists.
  routes.post("/:id/pull-list/groups", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, pullGroupInputSchema);
    return c.json(await record(c, (db, actor) => addPullGroup(db, actor, id, input)), 201);
  });
  routes.patch("/:id/pull-list/groups/:groupId", read, async (c) => {
    const id = idParam(c, "Event");
    const groupId = idParam(c, "Pull list section", "groupId");
    const input = await parseBody(c, pullGroupUpdateSchema);
    return c.json(await record(c, (db, actor) => renamePullGroup(db, actor, id, groupId, input.name)));
  });
  routes.post("/:id/pull-list/groups/:groupId/move", read, async (c) => {
    const id = idParam(c, "Event");
    const groupId = idParam(c, "Pull list section", "groupId");
    const input = await parseBody(c, pullGroupMoveSchema);
    return c.json(await record(c, (db, actor) => movePullGroup(db, actor, id, groupId, input.before)));
  });
  routes.delete("/:id/pull-list/groups/:groupId", read, async (c) => {
    const id = idParam(c, "Event");
    const groupId = idParam(c, "Pull list section", "groupId");
    return c.json(await record(c, (db, actor) => removePullGroup(db, actor, id, groupId)));
  });
  routes.put("/:id/pull-list/schedule", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, pullScheduleInputSchema);
    return c.json(await record(c, (db, actor) => setPullSchedule(db, actor, id, input)));
  });
  // One list's pullers (Admin).
  routes.put("/:id/pull-list/pullers", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, pullPullersInputSchema);
    return c.json(await record(c, (db, actor) => setPullPullers(db, actor, id, input)));
  });
  routes.post("/:id/pull-list/regenerate/preview", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, regenerateInputSchema);
    return c.json(
      await record(c, (db, actor) => previewPullRegeneration(db, actor, id, input)),
    );
  });
  routes.post("/:id/pull-list/regenerate", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, regenerateInputSchema);
    return c.json(
      await record(c, (db, actor) => regeneratePullList(db, actor, id, input)),
    );
  });

  // Kitchen menu
  routes.get("/:id/kitchen-menu", read, async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getKitchenMenu(db, actor, id)));
  });
  routes.post("/:id/kitchen-menu/lines", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, kitchenAddSchema);
    return c.json(await record(c, (db, actor) => addKitchenLine(db, actor, id, input)), 201);
  });
  routes.patch("/:id/kitchen-menu/lines/:lineId", read, async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Menu line", "lineId");
    const input = await parseBody(c, kitchenLineUpdateSchema);
    return c.json(await record(c, (db, actor) => updateKitchenLine(db, actor, id, lineId, input)));
  });
  routes.post("/:id/kitchen-menu/lines/:lineId/archive", read, async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Menu line", "lineId");
    return c.json(await record(c, (db, actor) => removeKitchenLine(db, actor, id, lineId)));
  });
  routes.post("/:id/kitchen-menu/lines/:lineId/restore", read, async (c) => {
    const id = idParam(c, "Event");
    const lineId = idParam(c, "Menu line", "lineId");
    return c.json(await record(c, (db, actor) => restoreKitchenLine(db, actor, id, lineId)));
  });
  routes.put("/:id/kitchen-menu/times", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, kitchenTimesInputSchema);
    return c.json(
      await record(c, (db, actor) => setLeavesKitchen(db, actor, id, input.leavesKitchenTime)),
    );
  });
  routes.post("/:id/kitchen-menu/regenerate/preview", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, regenerateInputSchema);
    return c.json(
      await record(c, (db, actor) => previewKitchenRegeneration(db, actor, id, input)),
    );
  });
  routes.post("/:id/kitchen-menu/regenerate", read, async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, regenerateInputSchema);
    return c.json(
      await record(c, (db, actor) => regenerateKitchenMenu(db, actor, id, input)),
    );
  });
  return routes;
}
