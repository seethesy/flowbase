import { dayState, type DayState } from "../../../shared/availability";
import type { SchedulePerson, ScheduleWeek, WeekRole } from "../../../shared/schedule";

// One day of the Grid as a phone lists it.

export type DayPerson = { person: Pick<SchedulePerson, "id" | "name">; state: DayState; roles: WeekRole[] };
export type DayPlan = {
  // Shifts with no user, a typed person's among them.
  open: WeekRole[];
  // People with a shift the Role Filter leaves, in the week Grid's order.
  scheduled: DayPerson[];
  // People with no shift at all that day.
  notScheduled: DayPerson[];
};

// `roles` are the week's shifts that the Role Filter leaves. A person whose
// only shifts that day are of another role is in neither list.
export function dayPlan(week: ScheduleWeek, roles: readonly WeekRole[], day: string): DayPlan {
  const listed = roles.filter((role) => role.date === day);
  const busy = new Set(week.roles.filter((role) => role.date === day).map((role) => role.assigneeId));
  const staff = new Set(week.staff.map((person) => person.id));
  // Someone no longer on the staff list still has their shift.
  const gone = new Map(listed.flatMap((role) => (role.assigneeId && !staff.has(role.assigneeId) ? [[role.assigneeId, { id: role.assigneeId, name: role.name }] as const] : [])));
  const people = [...week.staff, ...gone.values()].map((person): DayPerson => ({
    person,
    state: dayState(week.unavailable, week.usualWeeks, person.id, day),
    roles: listed.filter((role) => role.assigneeId === person.id),
  }));
  return {
    open: listed.filter((role) => !role.assigneeId),
    scheduled: people.filter((each) => each.roles.length > 0),
    notScheduled: people.filter((each) => !busy.has(each.person.id)),
  };
}

// A sideways swipe as a move of days: one on for a swipe to the left, one back
// for one to the right, none for a short move or one that is mostly up or down.
const SWIPE_PX = 48;
export function swipeDays(by: { x: number; y: number }): -1 | 0 | 1 {
  if (Math.abs(by.x) < SWIPE_PX || Math.abs(by.x) < Math.abs(by.y) * 1.5) return 0;
  return by.x < 0 ? 1 : -1;
}
