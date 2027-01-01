import { expect, it } from "vitest";
import { inquirySources } from "../../shared/client-emails";
import { socialChannels } from "../../shared/marketing";
import { payScheduleSchema } from "../../shared/pay-periods";
import { payExceptionSchema } from "../../shared/staff-pay";
import { hoursSnapshotSchema } from "../../shared/work-hours";
import { positionPayUpdateSchema } from "../../shared/pay-rates";
import { recentChangeAction, recentChangeFieldLabel, recentChangeFields, recentChangeLines, type RecentChange } from "../../shared/recent-changes";
import { businessDefaultsSchema, companyProfileSchema, defaultBusinessDefaults, defaultCompanyProfile, listValueSchema } from "../../shared/settings";
import { skillCategorySchema, skillSchema } from "../../shared/skills";
import { staffMemberSchema } from "../../shared/staff";

// Recent changes names every recorded field the way its screen does.

const isGroup = (value: unknown): value is object => typeof value === "object" && value !== null && !Array.isArray(value);
// The fields of a stored setting; a group of fields as "group.field", unless the
// group has a name of its own.
const settingFields = (shape: object, defaults: object) => Object.keys(shape).flatMap((field) => {
  const value = (defaults as Record<string, unknown>)[field];
  return field in recentChangeFields.setting || !isGroup(value) ? [field] : Object.keys(value).map((inner) => `${field}.${inner}`);
});
// Not in the audit log: which record it is, and what is saved elsewhere.
const notRecorded = new Set(["id"]);
const recorded: Record<RecentChange["entityType"], string[]> = {
  setting: [
    ...settingFields(companyProfileSchema.shape, defaultCompanyProfile),
    ...settingFields(businessDefaultsSchema.shape, defaultBusinessDefaults),
    ...socialChannels.map((channel) => channel.key), "custom",
    "key", "enabled", "inquiryReceived", "proposalDelivery", ...inquirySources.map((source) => `source.${source.key}`),
  ],
  list_value: [...Object.keys(listValueSchema.shape), "deletedPermanently"],
  skill: [...Object.keys(skillSchema.shape), "deletedPermanently"],
  skill_category: [...Object.keys(skillCategorySchema.shape), "deletedPermanently"],
  user: [...Object.keys(staffMemberSchema.shape), "accountChange", "deletedPermanently"],
  attachment: ["file"],
  position_pay: ["position", ...Object.keys(positionPayUpdateSchema.shape)],
  staff_rate: ["staffName", "payType", "position", "rateCents"],
  pay_schedule: [...Object.keys(payScheduleSchema.shape), "countsFrom"],
  payroll: ["payrollChange", "hours", "totalCents", "reason"],
  hours_entry: ["person", ...Object.keys(hoursSnapshotSchema.shape), "status", "note"],
  event_hours: ["person", "event", "status", "lines"],
  staff_pay_exception: Object.keys(payExceptionSchema.shape),
};

it("has a plain name for every field an entry can hold, or leaves it out on purpose", () => {
  const unnamed = Object.entries(recorded).flatMap(([entity, fields]) =>
    fields.filter((field) => !notRecorded.has(field) && !(field in recentChangeFields[entity as RecentChange["entityType"]])).map((field) => `${entity}.${field}`));
  expect(unnamed, "give each a name in shared/recent-changes.ts").toEqual([]);
});

const changed = (changes: RecentChange["changes"], entityType: RecentChange["entityType"] = "setting", action: RecentChange["action"] = "changed") =>
  recentChangeLines({ entityType, action, changes });

it("writes a change with the field's name and its values in words", () => {
  expect(changed({ role: { before: "Staff", after: "Sales Manager" }, hasCar: { before: false, after: true } }, "user"))
    .toEqual(["Role: Staff → Sales Manager", "Has a Car: No → Yes"]);
  expect(changed({ role: { before: null, after: "Staff" }, address: { before: null, after: "" }, accountChange: { before: null, after: "invited" } }, "user", "invited"))
    .toEqual(["Role: Staff"]);
  expect(changed({
    invoiceEmail: { before: { subject: "Invoice", body: "Hello" }, after: { subject: "Your invoice", body: "Hello" } },
    defaultTaskManagers: { before: { mode: "all_admins", userIds: [] }, after: { mode: "people", userIds: ["Dana Reyes"] } },
    paymentReminderDays: { before: [7], after: [7, 1] },
    logo: { before: null, after: "image (400 characters)" },
  })).toEqual(["Invoice Email Subject: Invoice → Your invoice", "Default Task Managers: All Admins → Dana Reyes", "Payment Reminder (Days): 7 → 7, 1", "Logo changed"]);
  // An older entry's field that no screen has any more still reads as words.
  expect(recentChangeFieldLabel("setting", "oldBufferPercent")).toBe("Old Buffer Percent");
});

it("writes a change to pay with the old and the new amount, also when a rate is taken away", () => {
  expect(changed({ rateCents: { before: 2000, after: 2250 }, color: { before: "green", after: "teal" }, approvesHours: { before: false, after: true } }, "position_pay"))
    .toEqual(["Rate: $20.00 → $22.50", "Color: Green → Teal", "Approves Hours: No → Yes"]);
  expect(changed({ rateCents: { before: 3200, after: null } }, "staff_rate", "deleted")).toEqual(["Rate: $32.00 → —"]);
  expect(changed({ payType: { before: null, after: "per_event" }, position: { before: null, after: "Bartender" }, rateCents: { before: null, after: 15000 } }, "staff_rate", "added"))
    .toEqual(["Pay Type: Per Event", "Position: Bartender", "Rate: $150.00"]);
  expect(changed({ firstDay: { before: "2026-11-02", after: "2026-11-09" }, dueDays: { before: 2, after: 0 } }, "pay_schedule"))
    .toEqual(["First Day of a Pay Period: Nov 2, 2026 → Nov 9, 2026", "Hours Due (Days After It Ends): 2 → 0"]);
  expect(changed({ payrollChange: { before: null, after: "approved" }, hours: { before: null, after: 4550 }, totalCents: { before: null, after: 123450 } }, "payroll", "approved"))
    .toEqual(["Hours: 45.50", "Total Before Taxes: $1,234.50"]);
});

it("writes a change to someone's hours, its approval and its return in the words of the Hours page", () => {
  expect(changed({ end: { before: "17:30", after: "17:00" }, status: { before: "submitted", after: "approved" } }, "hours_entry"))
    .toEqual(["Out: 5:30 PM → 5:00 PM", "Status: Submitted → Approved"]);
  expect(changed({ status: { before: "submitted", after: "sent_back" }, note: { before: "", after: "Check Out." } }, "hours_entry"))
    .toEqual(["Status: Submitted → Sent Back", "Note: — → Check Out."]);
  expect(changed({ status: { before: "open", after: "not_worked" } }, "event_hours")).toEqual(["Status: To Confirm → Didn't Work"]);
  expect(changed({ date: { before: null, after: "2026-11-14" }, eventTitle: { before: null, after: "Harbor Gala" }, amountCents: { before: null, after: 30000 }, paid: { before: null, after: false } }, "staff_pay_exception", "added"))
    .toEqual(["Date: Nov 14, 2026", "Event: Harbor Gala", "Amount: $300.00"]);
});

it("says what happened in a word", () => {
  const action = (entityType: string, of: "create" | "update" | "archive" | "restore", changes: RecentChange["changes"] = {}) =>
    recentChangeAction({ entityType, action: of, changes });
  expect(action("user", "update", { accountChange: { before: null, after: "deactivated" } })).toBe("deactivated");
  expect(action("user", "archive")).toBe("deleted");
  expect(action("list_value", "archive")).toBe("archived");
  expect(action("setting", "create")).toBe("changed");
  expect(action("pay_schedule", "create")).toBe("changed");
  expect(action("staff_rate", "create")).toBe("added");
  expect(action("staff_rate", "archive")).toBe("deleted");
  expect(action("hours_entry", "archive")).toBe("deleted");
  expect(action("payroll", "update", { payrollChange: { before: "approved", after: "reopened" } })).toBe("reopened");
  expect(action("user", "update", { deletedPermanently: { before: false, after: true } })).toBe("deleted_permanently");
});
