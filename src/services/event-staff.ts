import { eventSchema } from "../../shared/core-records";
import {
  eventRosterSchema,
  type ProductionLeadsInput,
  type ShiftInput,
} from "../../shared/event-staff";
import type { EventRoleCreate, SheetRoleUpdate } from "../../shared/schedule";
import { at, request } from "./core";
import { usageStep } from "../app/usage";

// Staff roster and Production Leads. Every roster call answers with the
// whole roster.
const shift = (eventId: string, shiftId: string, action = "") =>
  `${at("events", eventId, "shifts")}/${encodeURIComponent(shiftId)}${action && `/${action}`}`;
const role = (eventId: string, roleId: string, action = "") =>
  `${at("events", eventId, "staffing")}/roles/${encodeURIComponent(roleId)}${action && `/${action}`}`;
export const eventStaffApi = {
  roster: (eventId: string) =>
    request(eventRosterSchema, at("events", eventId, "roster")),
  addShift: (eventId: string, input: ShiftInput) =>
    request(eventRosterSchema, at("events", eventId, "shifts"), "POST", input).then((roster) => {
      usageStep("staff.assigned", { kind: "event", id: eventId });
      return roster;
    }),
  updateShift: (eventId: string, shiftId: string, input: ShiftInput) =>
    request(eventRosterSchema, shift(eventId, shiftId), "PUT", input),
  archiveShift: (eventId: string, shiftId: string, notifyRemovedStaff = false) =>
    request(eventRosterSchema, shift(eventId, shiftId, "archive"), "POST", { notifyRemovedStaff }),
  // The Staffing card: the Schedule's roles and Notes for the event.
  addRole: (eventId: string, input: EventRoleCreate) =>
    request(eventRosterSchema, `${at("events", eventId, "staffing")}/roles`, "POST", input),
  updateRole: (eventId: string, roleId: string, input: SheetRoleUpdate) =>
    request(eventRosterSchema, role(eventId, roleId), "PATCH", input),
  removeRole: (eventId: string, roleId: string) =>
    request(eventRosterSchema, role(eventId, roleId, "archive"), "POST", {}),
  // Undo of a removed role.
  restoreRole: (eventId: string, roleId: string) =>
    request(eventRosterSchema, role(eventId, roleId, "restore"), "POST", {}),
  setNotes: (eventId: string, notes: string) =>
    request(eventRosterSchema, `${at("events", eventId, "staffing")}/notes`, "PUT", { notes }),
  setProductionLeads: (eventId: string, input: ProductionLeadsInput) =>
    request(
      eventSchema,
      at("events", eventId, "production-leads"),
      "PUT",
      input,
    ),
};
