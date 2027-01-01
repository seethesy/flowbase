import { z } from "zod";
import { historyEntrySchema, isPermanentDelete } from "./audit";
import { inquirySources } from "./client-emails";
import type { AttachmentRecordType } from "./attachments";
import { eventCards } from "./event-cards";
import { eventHoursStatusLabels } from "./event-hours";
import { fileKindLabels, fileRecordLabels, type FileKind } from "./file-history";
import { ratioBasisLabels, type RatioBasis } from "./inventory";
import { socialChannels } from "./marketing";
import { notificationCatalog, type NotificationType } from "./notifications";
import { rateColorLabels, type RateColor } from "./pay-rates";
import { formatCents, paymentMethodLabels } from "./payments";
import { id } from "./schema-primitives";
import type { BusinessDefaults } from "./settings";
import { payTypeLabels, type PayType } from "./staff-pay";
import { formatBusinessDate, formatBusinessDateTime, formatBusinessTime } from "./time";
import { hoursStatusLabels, hoursText } from "./work-hours";

// Company settings › History's Recent changes: changes to settings and lists,
// to people and their accounts, to hours and pay (for people with the Staff Pay area), and
// the files deleted or restored outside an event's and a lead's own History, from
// the audit log, in the words the screens use.

export const recentChangeKinds = ["settings", "lists", "accounts", "pay", "files"] as const;
export const recentChangeKindSchema = z.enum(recentChangeKinds);
export type RecentChangeKind = z.infer<typeof recentChangeKindSchema>;
export const recentChangeKindLabels: Record<RecentChangeKind, string> = {
  settings: "Settings",
  lists: "Lists",
  accounts: "Accounts",
  pay: "Pay",
  files: "Files",
};

// What happened to someone's account. The audit entry holds it as
// `accountChange`, beside the fields that changed; never a link or a token.
export const accountChanges = [
  "invited", "invitation_resent", "invitation_revoked", "deactivated", "reactivated", "signed_in",
] as const;
export type AccountChange = (typeof accountChanges)[number];

// What happened to a pay period's payroll, held the same way as `payrollChange`.
export const payrollChanges = ["approved", "reopened"] as const;
export type PayrollChange = (typeof payrollChanges)[number];

export const recentChangeActionLabels = {
  added: "Added",
  changed: "Changed",
  archived: "Archived",
  restored: "Restored",
  deleted: "Deleted",
  deleted_permanently: "Deleted Permanently",
  invited: "Invited",
  invitation_resent: "Invitation Sent Again",
  invitation_revoked: "Invitation Revoked",
  deactivated: "Deactivated",
  reactivated: "Reactivated",
  signed_in: "First Sign-In",
  approved: "Approved",
  reopened: "Reopened",
} satisfies Record<AccountChange | string, string>;
export type RecentChangeAction = keyof typeof recentChangeActionLabels;
const actions = Object.keys(recentChangeActionLabels) as [RecentChangeAction, ...RecentChangeAction[]];

// GET /api/settings/history, newest first, a page at a time.
export const recentChangeSchema = historyEntrySchema.omit({ action: true, actorName: true }).extend({
  kind: recentChangeKindSchema,
  entityType: z.enum(["setting", "list_value", "skill", "skill_category", "user", "attachment", "position_pay", "staff_rate", "pay_schedule", "payroll", "hours_entry", "event_hours", "staff_pay_exception"]),
  entityId: id,
  // What changed, e.g. "Company profile", "Event Types: Wedding", "Staff: Dana Reyes" or "File: Menu.pdf".
  subject: z.string(),
  action: z.enum(actions),
  // "System" for a change the app made on its own.
  actorName: z.string(),
});
export type RecentChange = z.infer<typeof recentChangeSchema>;

// The word for an audit entry.
export function recentChangeAction(entry: Pick<z.infer<typeof historyEntrySchema>, "action" | "changes"> & { entityType: string }): RecentChangeAction {
  if (isPermanentDelete(entry)) return "deleted_permanently";
  const account = entry.changes.accountChange?.after;
  if (entry.entityType === "user" && accountChanges.includes(account as AccountChange)) return account as AccountChange;
  const payroll = entry.changes.payrollChange?.after;
  if (entry.entityType === "payroll" && payrollChanges.includes(payroll as PayrollChange)) return payroll as PayrollChange;
  if (entry.action === "restore") return "restored";
  // A person taken off the directory can be restored from Deleted Records, and a
  // file by Undo; pay and hours are taken away; a list value is archived on its list.
  if (entry.action === "archive") return ["user", "attachment", "staff_rate", "hours_entry", "staff_pay_exception"].includes(entry.entityType) ? "deleted" : "archived";
  // A setting is made by its first save, which changes it from what it shipped as.
  return entry.action === "create" && !["setting", "pay_schedule"].includes(entry.entityType) ? "added" : "changed";
}

export const readinessKindLabels: Record<keyof BusinessDefaults["readinessStartDays"], string> = {
  responsibility: "Responsibility",
  schedule: "Schedule",
  resource: "Resource",
  quantity: "Quantity",
  data_gap: "Data Gap",
};
const GB = 1024 ** 3;

// Every field an entry can hold, as the screens name it. A field inside another
// is written "outer.inner". null: not shown, because the rest of the entry says it.
const settingFields: Record<string, string | null> = {
  key: null,
  // Company profile
  name: "Company Name",
  crmName: "CRM Name",
  website: "Website",
  salesContact: "Sales Contact",
  logo: "Logo",
  address: "Company Address",
  email: "Company Email",
  phone: "Company Phone",
  ...Object.fromEntries(Object.entries(paymentMethodLabels).map(([method, label]) => [`invoicePaymentText.${method}`, `Invoice Payment Instructions: ${label}`])),
  "invoiceEmail.subject": "Invoice Email Subject",
  "invoiceEmail.body": "Invoice Email Message",
  "invoiceEmail.cc": "Copy Every Emailed Invoice to",
  invoiceDueDays: "Days to Pay a Card Invoice",
  // Defaults
  pullListBufferPercent: "Default Pull List Buffer (%)",
  defaultTaskManagers: "Default Task Managers",
  rentalBufferDaysBefore: "Rentals: Hold Before the Event (Days)",
  rentalBufferDaysAfter: "Rentals: Hold After the Event (Days)",
  ratioDefaults: "Per-Guest Ratios",
  paymentTerms: "Default Payment Terms",
  addendumReminderDays: "Addendum Reminder (Days)",
  paymentReminderDays: "Payment Reminder (Days)",
  ...Object.fromEntries(Object.entries(readinessKindLabels).map(([kind, label]) => [`readinessStartDays.${kind}`, `Readiness Checks (Days Before the Event): ${label}`])),
  productionEscalationHours: "Production Escalation (Hours)",
  balanceWarningDays: "Payment Warning (Days)",
  urgentNotificationTypes: "Urgent Notifications By Text",
  monthlySmsCap: "Monthly Text Limit",
  hideCompletedTasksAfterDays: "Hide Completed Tasks After (Days)",
  "freeTierLimits.workerRequests": "Usage Limit: Worker Requests",
  "freeTierLimits.dbQueries": "Usage Limit: Database Queries",
  "freeTierLimits.storageBytes": "Usage Limit: Supabase Storage",
  "freeTierLimits.supabaseBytes": "Usage Limit: Supabase Database",
  "freeTierLimits.githubMinutes": "Usage Limit: GitHub Actions Minutes",
  idleCutoffMinutes: "Idle Cutoff (Minutes)",
  timeIntervalMinutes: "Time Suggestions Every (Minutes)",
  runOfShowGuestThreshold: "Run of Show Guest Threshold",
  cleanupTemplate: "Cleanup Checklist Template",
  hiddenEventCards: "Hidden Event Cards",
  // Marketing social links
  ...Object.fromEntries(socialChannels.map((channel) => [channel.key, channel.name])),
  custom: "Added Channels",
  // App analytics collection
  enabled: "Collect App Analytics",
  // Automated emails
  inquiryReceived: "Inquiry Received",
  proposalDelivery: "Proposal Delivery",
  ...Object.fromEntries(inquirySources.map((source) => [`source.${source.key}`, `Inquiry Received: ${source.label}`])),
};
// How a setting's own screen names it ("readinessStartDays.schedule").
export const settingFieldName = (field: string): string | null => settingFields[field] ?? null;
const listFields: Record<string, string | null> = {
  label: "Name",
  name: "Name",
  sortOrder: "Order",
  // Said by What and by the action.
  listKey: null,
  categoryId: null,
  archived: null,
  builtIn: null,
  deletedPermanently: null,
};
const personFields: Record<string, string | null> = {
  name: "Name",
  email: "Email",
  secondaryEmail: "Secondary Email",
  mobile: "Mobile",
  role: "Role",
  hasAccount: "Has an Account",
  status: "Account Status",
  positions: "Positions",
  notes: "Notes",
  address: "Address",
  drives: "Drives",
  hasCar: "Has a Car",
  smsConsent: "Work Texts (SMS)",
  proposalTitle: "Proposal Title",
  proposalBio: "Proposal Bio",
  picture: "Profile Picture",
  // Said by the action, or by the field beside it.
  accountChange: null,
  active: null,
  smsConsentAt: null,
  employeeId: null,
  deletedPermanently: null,
  files: null,
  // Never in these entries: worked out from elsewhere, recorded on its own, and pay.
  skills: null,
  scheduledPositions: null,
  proposalRequest: null,
  payType: null,
  payRate: null,
};
const rateFields: Record<string, string | null> = {
  rateCents: "Rate",
  payType: "Pay Type",
  position: "Position",
  color: "Color",
  approvesHours: "Approves Hours",
  // Said by What.
  staffName: null,
};
export const recentChangeFields: Record<RecentChange["entityType"], Record<string, string | null>> = {
  setting: settingFields,
  list_value: listFields,
  skill: listFields,
  skill_category: listFields,
  user: personFields,
  // Says which record it was on (fileLine).
  attachment: { file: null },
  // Its position is said by What.
  position_pay: { ...rateFields, position: null },
  staff_rate: rateFields,
  pay_schedule: {
    firstDay: "First Day of a Pay Period", dueDays: "Hours Due (Days After It Ends)", paycheckDays: "Paycheck Date (Days After It Ends)",
    countsFrom: "Counts From",
  },
  payroll: { payrollChange: null, hours: "Hours", totalCents: "Total Before Taxes", reason: "Reason" },
  // Whose they are is said by What.
  hours_entry: { person: null, date: "Date", start: "In", end: "Out", position: "Position", event: "Event", status: "Status", note: "Note" },
  event_hours: { person: null, event: null, status: "Status", lines: "Hours" },
  staff_pay_exception: {
    staffFullName: "Person", eventTitle: "Event", project: "Project", date: "Date", amountCents: "Amount", note: "Note",
    // Said by the names beside them; a payroll pays it on its own entry.
    userId: null, eventId: null, paid: null,
  },
};

// A field the lists above don't have (an older entry's) still reads as words.
const inWords = (field: string) => {
  const words = field.replace(/[._]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim();
  return words.replace(/(^|\s)[a-z]/g, (letter) => letter.toUpperCase());
};
export const recentChangeFieldLabel = (entityType: RecentChange["entityType"], field: string): string | null => {
  const labels = recentChangeFields[entityType];
  return field in labels ? labels[field] : inWords(field);
};

// Fields whose value means nothing on screen (a picture): only that they changed.
const onlyChanged = new Set(["logo", "picture"]);
const statusLabels: Record<string, string> = {
  pending: "Pending", active: "Active", deactivated: "Deactivated", revoked: "Revoked", ...hoursStatusLabels, ...eventHoursStatusLabels,
};
const empty = (value: unknown) => value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function valueText(field: string, value: unknown): string {
  if (field === "defaultTaskManagers" && isObject(value))
    return value.mode === "all_admins" ? "All Admins" : valueText("", value.userIds);
  if (empty(value)) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field.endsWith("Cents") && typeof value === "number") return formatCents(value);
  if (field === "payType") return payTypeLabels[value as PayType] ?? String(value);
  if (field === "color") return rateColorLabels[value as RateColor] ?? String(value);
  if (field === "hours" && typeof value === "number") return hoursText(value);
  if (["firstDay", "countsFrom", "date"].includes(field) && typeof value === "string") return formatBusinessDate(value);
  if ((field === "start" || field === "end") && typeof value === "string") return formatBusinessTime(value);
  if (field === "status") return statusLabels[String(value)] ?? inWords(String(value));
  if (field.endsWith("Bytes") && typeof value === "number") return `${Math.round((value / GB) * 100) / 100} GB`;
  if (field.endsWith("At") && typeof value === "string" && !Number.isNaN(Date.parse(value))) return formatBusinessDateTime(value);
  if (Array.isArray(value)) return value.map((each) => itemText(field, each)).join(value.some(isObject) ? "; " : ", ");
  if (isObject(value)) return Object.values(value).filter((each) => !empty(each)).map((each) => valueText("", each)).join(", ") || "—";
  return String(value);
}
function itemText(field: string, value: unknown): string {
  if (field === "hiddenEventCards") return eventCards.find((card) => card.id === value)?.name ?? inWords(String(value));
  if (field === "urgentNotificationTypes") return notificationCatalog[value as NotificationType]?.label ?? inWords(String(value));
  if (field === "ratioDefaults" && isObject(value))
    return `${String(value.category)}: ${String(value.quantity)} ${ratioBasisLabels[value.basis as RatioBasis] ?? ""}`.trim();
  if (field === "cleanupTemplate" && isObject(value)) return `${String(value.section)}: ${valueText("", value.items)}`;
  return valueText("", value);
}

// A field holding a group of fields, as one change per field inside it.
function flat(changes: RecentChange["changes"], entityType: RecentChange["entityType"]) {
  return Object.entries(changes).flatMap(([field, { before, after }]): [string, unknown, unknown][] => {
    if (field in recentChangeFields[entityType] || !(isObject(before) || isObject(after))) return [[field, before, after]];
    const [from, to] = [isObject(before) ? before : {}, isObject(after) ? after : {}];
    return [...new Set([...Object.keys(from), ...Object.keys(to)])]
      .filter((key) => JSON.stringify(from[key]) !== JSON.stringify(to[key]))
      .map((key) => [`${field}.${key}`, from[key], to[key]]);
  });
}

// Actions that need no list of fields: What says it all.
const bare = new Set<RecentChangeAction>(["archived", "restored", "deleted", "deleted_permanently"]);
// Actions that made something, which had no values before.
const made = new Set<RecentChangeAction>(["added", "invited", "approved"]);

// "Document on Client: Juniper & Co.", or "Photo in Content" for one linked to nothing.
function fileLine({ kind, recordType, recordName }: { kind: FileKind; recordType: AttachmentRecordType; recordName: string }) {
  return recordType === "document" ? `${fileKindLabels[kind]} in ${recordName}` : `${fileKindLabels[kind]} on ${fileRecordLabels[recordType]}: ${recordName}`;
}

// An entry's Changes, a line per field: "Role: Staff → Sales Manager".
export function recentChangeLines(entry: Pick<RecentChange, "entityType" | "action" | "changes">): string[] {
  if (entry.entityType === "attachment") return [fileLine(entry.changes.file.after as Parameters<typeof fileLine>[0])];
  // A rate taken away says which amount it was.
  if (bare.has(entry.action) && entry.entityType !== "staff_rate") return [];
  return flat(entry.changes, entry.entityType).flatMap(([field, before, after]) => {
    const label = recentChangeFieldLabel(entry.entityType, field);
    if (!label) return [];
    if (made.has(entry.action))
      return empty(after) || after === false || field === "status" ? [] : [`${label}: ${valueText(field, after)}`];
    if (onlyChanged.has(field)) return [`${label} ${empty(after) ? "removed" : "changed"}`];
    return [`${label}: ${valueText(field, before)} → ${valueText(field, after)}`];
  });
}
