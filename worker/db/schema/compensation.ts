// Pay rates, the pay schedule, worked hours and payroll (Compensation). None of
// these tables has a foreign key to users or events: the many test files that
// truncate those two would otherwise have to name every table here. Reads join
// them, and worker/records/settings/purge-rules.ts says what a purge does.
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { payTypes } from "../../../shared/staff-pay";
import { rateColors, rateScopes } from "../../../shared/pay-rates";
import { hoursStatuses, type HoursChange } from "../../../shared/work-hours";
import { eventHoursStatuses, type EventHoursLine } from "../../../shared/event-hours";
import type { PaycheckDetail } from "../../../shared/pay-run";
import { baseColumns, moneyCents, oneOf, timestamptz } from "../conventions";

// How a position of the staff position list is paid: the color that marks its
// rate and whether whoever holds it approves an event's hours. No row: the
// position's own default color, and it approves nothing. former_names: what the
// position was called before, so a schedule that still says so finds it.
export const positionPay = pgTable(
  "position_pay",
  {
    ...baseColumns(),
    positionId: uuid("position_id").notNull(),
    color: text("color", { enum: rateColors }),
    approvesHours: boolean("approves_hours").notNull().default(false),
    formerNames: jsonb("former_names").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (table) => [
    uniqueIndex("position_pay_position_idx").on(table.positionId),
    oneOf("position_pay_color_check", table.color, rateColors),
  ],
).enableRLS();

// The company's hourly rate for a position, one row per stretch of days it
// counted: from effective_from until the day before effective_to (null: still).
export const positionRates = pgTable(
  "position_rates",
  {
    ...baseColumns(),
    positionId: uuid("position_id").notNull(),
    rateCents: moneyCents("rate_cents").notNull(),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    effectiveTo: date("effective_to", { mode: "string" }),
  },
  (table) => [
    index("position_rates_position_idx").on(table.positionId, table.effectiveFrom),
    uniqueIndex("position_rates_open_idx").on(table.positionId)
      .where(sql`${table.effectiveTo} is null and ${table.archivedAt} is null`),
    check("position_rates_range_check", sql`${table.effectiveTo} is null or ${table.effectiveTo} > ${table.effectiveFrom}`),
  ],
).enableRLS();

// A person's own rates, in the same stretches. position_id null: All Positions,
// unless unplaced_label says the position nobody has picked yet, when the row
// counts for nothing. user_id null: a rate kept by a name that matches no one
// in the directory.
export const staffRates = pgTable(
  "staff_rates",
  {
    ...baseColumns(),
    userId: uuid("user_id"),
    staffName: text("staff_name").notNull().default(""),
    positionId: uuid("position_id"),
    unplacedLabel: text("unplaced_label"),
    payType: text("pay_type", { enum: payTypes }).notNull(),
    rateCents: moneyCents("rate_cents"),
    effectiveFrom: date("effective_from", { mode: "string" }).notNull(),
    effectiveTo: date("effective_to", { mode: "string" }),
  },
  (table) => [
    index("staff_rates_user_idx").on(table.userId),
    uniqueIndex("staff_rates_open_idx")
      .on(sql`coalesce(${table.userId}::text, lower(${table.staffName}))`, sql`coalesce(${table.positionId}::text, '')`)
      .where(sql`${table.effectiveTo} is null and ${table.archivedAt} is null and ${table.unplacedLabel} is null`),
    oneOf("staff_rates_pay_type_check", table.payType, payTypes),
    check("staff_rates_range_check", sql`${table.effectiveTo} is null or ${table.effectiveTo} > ${table.effectiveFrom}`),
    check("staff_rates_salary_check", sql`${table.payType} <> 'salary' or ${table.positionId} is null`),
  ],
).enableRLS();

// The pay schedule, one row per version: two-week periods counted from
// first_day, for every day from applies_from on (null: every day before the
// next version too, the first one). A replaced version is archived.
export const paySchedules = pgTable(
  "pay_schedules",
  {
    ...baseColumns(),
    appliesFrom: date("applies_from", { mode: "string" }),
    firstDay: date("first_day", { mode: "string" }).notNull(),
    dueDays: integer("due_days").notNull(),
    paycheckDays: integer("paycheck_days").notNull(),
  },
  (table) => [
    uniqueIndex("pay_schedules_applies_idx").on(sql`coalesce(${table.appliesFrom}, '0001-01-01'::date)`)
      .where(sql`${table.archivedAt} is null`),
    check("pay_schedules_days_check",
      sql`${table.dueDays} between 0 and 7 and ${table.paycheckDays} between 0 and 21 and ${table.paycheckDays} >= ${table.dueDays}`),
  ],
).enableRLS();

// A pay period whose payroll was approved, with the dates and the totals as
// they were. Reopening one keeps the row with who did it and why; approving the
// period again makes a new row.
export const payrolls = pgTable(
  "payrolls",
  {
    ...baseColumns(),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    paycheckDate: date("paycheck_date", { mode: "string" }).notNull(),
    // Hundredths of an hour.
    hours: integer("hours").notNull(),
    totalCents: moneyCents("total_cents").notNull(),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamptz("approved_at").notNull(),
    reopenedBy: uuid("reopened_by"),
    reopenedAt: timestamptz("reopened_at"),
    reopenReason: text("reopen_reason").notNull().default(""),
  },
  (table) => [
    uniqueIndex("payrolls_start_idx").on(table.startDate).where(sql`${table.reopenedAt} is null and ${table.archivedAt} is null`),
    check("payrolls_range_check", sql`${table.endDate} >= ${table.startDate}`),
  ],
).enableRLS();

// What one person was paid in an approved period: their lines, exceptions and
// total copied as they were, so a later rate, name or position can't reach them.
export const paychecks = pgTable(
  "paychecks",
  {
    ...baseColumns(),
    payrollId: uuid("payroll_id").notNull().references(() => payrolls.id),
    userId: uuid("user_id"),
    staffName: text("staff_name").notNull(),
    // Hundredths of an hour.
    hours: integer("hours").notNull(),
    totalCents: moneyCents("total_cents").notNull(),
    detail: jsonb("detail").$type<PaycheckDetail>().notNull(),
  },
  (table) => [
    index("paychecks_payroll_idx").on(table.payrollId),
    index("paychecks_user_idx").on(table.userId, table.createdAt),
  ],
).enableRLS();

// Time someone worked: two instants on the day it started, at a position, for an
// event or none. user_id null: a person who is only a name on a schedule. The
// rate is worked out until the row is approved, when the one it had is saved
// (rate_*); payroll_id is the approved payroll that paid it.
export const hoursEntries = pgTable(
  "hours_entries",
  {
    ...baseColumns(),
    userId: uuid("user_id"),
    personName: text("person_name").notNull().default(""),
    workDate: date("work_date", { mode: "string" }).notNull(),
    startsAt: timestamptz("starts_at").notNull(),
    endsAt: timestamptz("ends_at").notNull(),
    positionId: uuid("position_id"),
    position: text("position").notNull(),
    eventId: uuid("event_id"),
    status: text("status", { enum: hoursStatuses }).notNull(),
    // Why the row was sent back.
    note: text("note").notNull().default(""),
    submittedAt: timestamptz("submitted_at"),
    approvedBy: uuid("approved_by"),
    approvedAt: timestamptz("approved_at"),
    rateType: text("rate_type", { enum: payTypes }),
    rateCents: moneyCents("rate_cents"),
    rateScope: text("rate_scope", { enum: rateScopes }),
    // The last change someone else made to the row, shown under its status.
    lastChange: jsonb("last_change").$type<HoursChange>(),
    payrollId: uuid("payroll_id").references(() => payrolls.id),
  },
  (table) => [
    index("hours_entries_user_idx").on(table.userId, table.workDate),
    index("hours_entries_date_idx").on(table.workDate),
    index("hours_entries_event_idx").on(table.eventId),
    index("hours_entries_payroll_idx").on(table.payrollId),
    index("hours_entries_waiting_idx").on(table.workDate).where(sql`${table.status} = 'submitted' and ${table.archivedAt} is null`),
    oneOf("hours_entries_status_check", table.status, hoursStatuses),
    oneOf("hours_entries_rate_type_check", table.rateType, payTypes),
    oneOf("hours_entries_rate_scope_check", table.rateScope, rateScopes),
    check("hours_entries_range_check", sql`${table.endsAt} > ${table.startsAt}`),
    check("hours_entries_person_check", sql`${table.userId} is not null or ${table.personName} <> ''`),
  ],
).enableRLS();

// One person's hours for an event they were assigned on, waiting for them to
// confirm. lines null: nobody has touched the card, so its lines follow the
// schedule; else the lines as they were last saved.
export const eventHours = pgTable(
  "event_hours",
  {
    ...baseColumns(),
    eventId: uuid("event_id").notNull(),
    userId: uuid("user_id"),
    personName: text("person_name").notNull().default(""),
    status: text("status", { enum: eventHoursStatuses }).notNull(),
    lines: jsonb("lines").$type<EventHoursLine[]>(),
    decidedBy: uuid("decided_by"),
    decidedAt: timestamptz("decided_at"),
  },
  (table) => [
    uniqueIndex("event_hours_person_idx")
      .on(table.eventId, sql`coalesce(${table.userId}::text, lower(${table.personName}))`)
      .where(sql`${table.archivedAt} is null`),
    index("event_hours_user_idx").on(table.userId, table.status),
    index("event_hours_open_idx").on(table.status),
    oneOf("event_hours_status_check", table.status, eventHoursStatuses),
    check("event_hours_person_check", sql`${table.userId} is not null or ${table.personName} <> ''`),
  ],
).enableRLS();
