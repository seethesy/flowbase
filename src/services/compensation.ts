import { z } from "zod";
import {
  earningsSchema, myHoursSchema, pastPaycheckSchema, payrollViewSchema, staffHoursSchema, type StaffHoursSave,
} from "../../shared/compensation";
import type { EventHoursLine } from "../../shared/event-hours";
import { approvalsSchema, type LineEdit } from "../../shared/hours-approvals";
import { hoursRowSchema, type HoursInput } from "../../shared/work-hours";
import { at, query, request, requestPage } from "./core";

// Compensation: hours, approvals, earnings, everyone's hours and payroll. A
// period is asked for by any of its days; none asks for the one today is in.
const done = z.object({}).loose();

export const hoursApi = {
  mine: (period?: string) => request(myHoursSchema, `/api/hours${query({ period })}`),
  add: (input: HoursInput) => request(hoursRowSchema, "/api/hours", "POST", input),
  change: (id: string, input: HoursInput) => request(hoursRowSchema, at("hours", id), "PATCH", input),
  remove: (id: string) => request(done, at("hours", id), "DELETE"),
  submit: (period: string, anyway = false) => request(z.object({ submitted: z.number() }), "/api/hours/submit", "POST", { period, anyway }),
  saveCard: (id: string, lines: EventHoursLine[]) => request(done, at("hours/cards", id), "PUT", { lines }),
  confirmCard: (id: string, lines: EventHoursLine[]) => request(done, at("hours/cards", id, "confirm"), "POST", { lines }),
  notWorked: (id: string) => request(done, at("hours/cards", id, "not-worked"), "POST"),
};

export const approvalsApi = {
  list: () => request(approvalsSchema, "/api/hours/approvals"),
  approve: (ids: string[]) => request(z.object({ approved: z.number() }), "/api/hours/approvals/approve", "POST", { ids }),
  change: (id: string, input: LineEdit) => request(done, at("hours/approvals", id), "PATCH", input),
  sendBack: (id: string, note: string) => request(done, at("hours/approvals", id, "send-back"), "POST", { note }),
  enter: (cardId: string, lines: EventHoursLine[]) => request(done, at("hours/approvals/cards", cardId, "confirm"), "POST", { lines }),
  notWorked: (cardId: string) => request(done, at("hours/approvals/cards", cardId, "not-worked"), "POST"),
};

export const earningsApi = {
  get: (period?: string) => request(earningsSchema, `/api/earnings${query({ period })}`),
  past: (cursor?: string) => requestPage(pastPaycheckSchema, `/api/earnings/past${query({ cursor })}`),
};

export const staffHoursApi = {
  get: (period?: string) => request(staffHoursSchema, `/api/staff-hours${query({ period })}`),
  save: (input: StaffHoursSave) => request(z.object({ saved: z.number() }), "/api/staff-hours/save", "POST", input),
  approve: (ids: string[]) => request(z.object({ approved: z.number() }), "/api/staff-hours/approve", "POST", { ids }),
};

export const payrollApi = {
  get: (period?: string) => request(payrollViewSchema, `/api/payroll${query({ period })}`),
  approve: (period: string, leaveOut = false) => request(payrollViewSchema, "/api/payroll/approve", "POST", { period, leaveOut }),
  reopen: (period: string, reason: string) => request(payrollViewSchema, "/api/payroll/reopen", "POST", { period, reason }),
};
