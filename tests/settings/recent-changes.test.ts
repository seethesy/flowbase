import { expect, it } from "vitest";
import { inquirySources } from "../../shared/client-emails";
import { socialChannels } from "../../shared/marketing";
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
  })).toEqual(["Invoice Email Subject: Invoice → Your invoice", "Default Task Managers: All Admins → Dana Reyes", "Payment Reminder Days: 7 → 7, 1", "Logo changed"]);
  // An older entry's field that no screen has any more still reads as words.
  expect(recentChangeFieldLabel("setting", "oldBufferPercent")).toBe("Old Buffer Percent");
});

it("says what happened in a word", () => {
  const action = (entityType: string, of: "create" | "update" | "archive" | "restore", changes: RecentChange["changes"] = {}) =>
    recentChangeAction({ entityType, action: of, changes });
  expect(action("user", "update", { accountChange: { before: null, after: "deactivated" } })).toBe("deactivated");
  expect(action("user", "archive")).toBe("deleted");
  expect(action("list_value", "archive")).toBe("archived");
  expect(action("setting", "create")).toBe("changed");
  expect(action("user", "update", { deletedPermanently: { before: false, after: true } })).toBe("deleted_permanently");
});
