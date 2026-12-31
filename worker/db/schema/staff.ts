// Activity sessions and staff pay.
import { sql } from "drizzle-orm";
import { check, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { payTypes, rateUnitValues } from "../../../shared/staff-pay";
import { timeOffKinds, timeOffStatuses } from "../../../shared/schedule";
import type { UsualDay } from "../../../shared/availability";
import { users } from "./access";
import { baseColumns, moneyCents, oneOf, timestamptz } from "../conventions";

const activityRecordTypes = ["lead", "client", "proposal", "event", "beo", "task"] as const;
// Automatic activity time tracking: one row per stretch of active time on
// one screen. The browser picks client_session_id and resends an open session with a
// later end, so (user_id, client_session_id) is unique. user_id has no foreign key
// until the users table exists.
export const activitySessions = pgTable(
  "activity_sessions",
  {
    ...baseColumns(),
    userId: uuid("user_id").notNull(),
    clientSessionId: uuid("client_session_id").notNull(),
    startedAt: timestamptz("started_at").notNull(),
    endedAt: timestamptz("ended_at").notNull(),
    recordType: text("record_type", { enum: activityRecordTypes }),
    recordId: uuid("record_id"),
    activity: text("activity").notNull(),
  },
  (table) => [
    uniqueIndex("activity_sessions_client_session_idx").on(
      table.userId,
      table.clientSessionId,
    ),
    index("activity_sessions_started_idx").on(table.startedAt),
    index("activity_sessions_record_idx").on(table.recordType, table.recordId),
    oneOf("activity_sessions_record_type_check", table.recordType, activityRecordTypes),
  ],
).enableRLS();
// Each person's pay as it was kept before pay had rates of its own
// (staff_rates in compensation.ts, which took a copy of every row). No longer
// read; a rename and a purge still reach it, and a later release drops it.
export const staffPay = pgTable(
  "staff_pay",
  {
    ...baseColumns(),
    staffFullName: text("staff_full_name").notNull(),
    payType: text("pay_type", { enum: payTypes }),
    rateCents: moneyCents("rate_cents"),
    rateUnit: text("rate_unit", { enum: rateUnitValues }),
    secondRateCents: moneyCents("second_rate_cents"),
    secondRateLabel: text("second_rate_label").notNull().default(""),
  },
  (table) => [
    uniqueIndex("staff_pay_name_idx")
      .on(sql`lower(${table.staffFullName})`)
      .where(sql`${table.archivedAt} is null`),
    oneOf("staff_pay_pay_type_check", table.payType, payTypes),
    oneOf("staff_pay_rate_unit_check", table.rateUnit, rateUnitValues),
  ],
).enableRLS();
// Pay for one event or one project that differs from the person's normal rate.
// Exactly one of event_id and project is set. It is paid in the period of the
// event's day, or of pay_date for a project; payroll_id is the approved payroll
// that paid it. user_id null: a name that matches no one in the directory.
// Audit-logged.
export const staffPayExceptions = pgTable(
  "staff_pay_exceptions",
  {
    ...baseColumns(),
    staffFullName: text("staff_full_name").notNull(),
    // No foreign key: tests and tools truncate events without this table.
    eventId: uuid("event_id"),
    project: text("project"),
    amountCents: moneyCents("amount_cents").notNull(),
    note: text("note").notNull().default(""),
    userId: uuid("user_id"),
    payDate: date("pay_date", { mode: "string" }),
    payrollId: uuid("payroll_id"),
  },
  (table) => [
    index("staff_pay_exceptions_name_idx").on(sql`lower(${table.staffFullName})`),
    index("staff_pay_exceptions_user_idx").on(table.userId),
    check(
      "staff_pay_exceptions_target_check",
      sql`(${table.eventId} is null) <> (${table.project} is null)`,
    ),
  ],
).enableRLS();

// Unavailable entries: days, or part of each day, a
// person can't work. Dates are New York days, from and to inclusive; start and
// end times (HH:mm, New York) make it part of the day, either may be left out
// ("until 4PM"), neither is all day. An entry counts at once. Time off requests
// (kind "request") are gone: migration 0161 turned the waiting and approved ones
// into entries; declined and withdrawn ones stay and count for nothing.
// created_by is who entered it; changed_by/changed_at who last changed it.
export const staffTimeOff = pgTable(
  "staff_time_off",
  {
    ...baseColumns(),
    userId: uuid("user_id").notNull().references(() => users.id),
    kind: text("kind", { enum: timeOffKinds }).notNull(),
    fromDate: date("from_date", { mode: "string" }).notNull(),
    toDate: date("to_date", { mode: "string" }).notNull(),
    startTime: text("start_time"),
    endTime: text("end_time"),
    note: text("note").notNull().default(""),
    status: text("status", { enum: timeOffStatuses }).notNull(),
    approvalId: uuid("approval_id"),
    changedBy: uuid("changed_by"),
    changedAt: timestamptz("changed_at"),
  },
  (table) => [
    index("staff_time_off_user_idx").on(table.userId, table.fromDate),
    oneOf("staff_time_off_kind_check", table.kind, timeOffKinds),
    oneOf("staff_time_off_status_check", table.status, timeOffStatuses),
    check("staff_time_off_range_check", sql`${table.toDate} >= ${table.fromDate}`),
    check("staff_time_off_hours_check",
      sql`${table.startTime} is null or ${table.endTime} is null or ${table.endTime} > ${table.startTime}`),
  ],
).enableRLS();

// A person's usual week: seven days, Monday first, each available
// all day, between two times, or not. No row: available every day.
export const staffUsualWeeks = pgTable(
  "staff_usual_weeks",
  {
    ...baseColumns(),
    userId: uuid("user_id").notNull().references(() => users.id),
    days: jsonb("days").$type<UsualDay[]>().notNull(),
    changedBy: uuid("changed_by"),
    changedAt: timestamptz("changed_at"),
  },
  (table) => [uniqueIndex("staff_usual_weeks_user_idx").on(table.userId)],
).enableRLS();

// Staff skills: categories, the skills in them, and who has which.
// Names are unique among live rows (categories overall, skills overall), case
// ignored. Archived skills stay on people who have them.
export const skillCategories = pgTable(
  "skill_categories",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    uniqueIndex("skill_categories_name_idx").on(sql`lower(${table.name})`).where(sql`${table.archivedAt} is null`),
  ],
).enableRLS();
export const skills = pgTable(
  "skills",
  {
    ...baseColumns(),
    categoryId: uuid("category_id").notNull().references(() => skillCategories.id),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    uniqueIndex("skills_name_idx").on(sql`lower(${table.name})`).where(sql`${table.archivedAt} is null`),
    index("skills_category_idx").on(table.categoryId, table.sortOrder),
  ],
).enableRLS();
// One live row per person and skill; removing a skill archives its row.
// user_id has no foreign key, like activity_sessions: the many test files that
// truncate users would otherwise have to name this table too. Reads join users.
export const staffSkills = pgTable(
  "staff_skills",
  {
    ...baseColumns(),
    userId: uuid("user_id").notNull(),
    skillId: uuid("skill_id").notNull().references(() => skills.id),
    note: text("note").notNull().default(""),
  },
  (table) => [
    uniqueIndex("staff_skills_user_skill_idx").on(table.userId, table.skillId).where(sql`${table.archivedAt} is null`),
    index("staff_skills_skill_idx").on(table.skillId),
  ],
).enableRLS();
// The skills once suggested for a position: emptied, and no longer read or
// written; a later release drops the table.
export const positionSkills = pgTable(
  "position_skills",
  {
    ...baseColumns(),
    positionId: uuid("position_id").notNull(),
    skillId: uuid("skill_id").notNull(),
  },
  (table) => [
    uniqueIndex("position_skills_pair_idx").on(table.positionId, table.skillId).where(sql`${table.archivedAt} is null`),
  ],
).enableRLS();
