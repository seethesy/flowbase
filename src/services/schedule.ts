import {
  scheduleWeekSchema,
  sheetEventSchema,
  shiftRowSchema,
  staffingSheetSchema,
  type SheetEventCreate,
  type SheetEventUpdate,
  type SheetRoleUpdate,
} from "../../shared/schedule";
import {
  personAvailabilitySchema,
  unavailableSchema,
  type UnavailableInput,
  type UnavailableUpdate,
  type UsualDay,
} from "../../shared/availability";
import { z } from "zod";
import { query, request, requestOrNone } from "./core";
import { usageStep } from "../app/usage";

// Staffing › Schedule: My shifts, the staffing sheet, the
// week Grid and availability. Sheet edits answer with the
// event's row.
const role = (id: string, action = "") => `/api/schedule/sheet/roles/${encodeURIComponent(id)}${action && `/${action}`}`;
const sheetEvent = (id: string, action = "") => `/api/schedule/sheet/events/${encodeURIComponent(id)}${action && `/${action}`}`;
const unavailable = (id: string, action = "") => `/api/schedule/unavailable/${encodeURIComponent(id)}${action && `/${action}`}`;
export const scheduleApi = {
  myShifts: (past = false) => request(shiftRowSchema.array(), `/api/schedule/my-shifts${query({ past: past ? "1" : undefined })}`),
  sheet: (past = false) => request(staffingSheetSchema, `/api/schedule/sheet${query({ past: past ? "1" : undefined })}`),
  addEvent: (input: SheetEventCreate) => request(sheetEventSchema, "/api/schedule/sheet/events", "POST", input),
  updateEvent: (id: string, input: SheetEventUpdate) => request(sheetEventSchema, sheetEvent(id), "PATCH", input),
  addRole: (eventId: string, position: string) => request(sheetEventSchema, sheetEvent(eventId, "roles"), "POST", { position }),
  updateRole: (id: string, input: SheetRoleUpdate) =>
    request(sheetEventSchema, role(id), "PATCH", input).then((event) => {
      if (input.assigneeId || input.person) usageStep("staff.assigned", { kind: "event", id: event.id });
      return event;
    }),
  removeRole: (id: string) => request(sheetEventSchema, role(id, "archive"), "POST"),
  week: (from?: string) => request(scheduleWeekSchema, `/api/schedule/week${query({ from })}`),
  // One person's availability; no user: the caller's own.
  availability: (user?: string) => request(personAvailabilitySchema, `/api/schedule/availability${query({ user })}`),
  setUsualWeek: (userId: string, days: UsualDay[]) =>
    request(personAvailabilitySchema, `/api/schedule/availability/${encodeURIComponent(userId)}/week`, "PUT", { days }),
  addUnavailable: (input: UnavailableInput) => request(unavailableSchema, "/api/schedule/unavailable", "POST", input),
  updateUnavailable: (id: string, input: UnavailableUpdate) => request(unavailableSchema, unavailable(id), "PATCH", input),
  removeUnavailable: (id: string) => requestOrNone(z.unknown(), unavailable(id, "archive"), "POST"),
};
