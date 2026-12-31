import { z } from "zod";
import { id, text, timestamp } from "./schema-primitives";

// Notifications (ADR-12): things that need someone's attention, shown in
// the app and sent by email or text to the people who ticked that. Each type
// is triggered by one domain event (worker/notifications/fanout.ts), and
// worker/notifications/audience.ts says whose settings list it. Business
// settings mark types as urgent; the SMS channel reads that flag.

// Every type a stored notice may carry, the retired ones included.
export const storedNotificationTypes = [
  "account_email_changed",
  "task_assigned",
  "task_claimed",
  "task_due_soon",
  "task_due",
  "task_completed",
  "lead_assigned",
  "inquiry_received",
  "proposal_answered",
  "staff_assigned",
  "staff_unassigned",
  "approval_requested",
  "approval_decided",
  "inventory_conflict",
  "production_alert",
  "production_urgent",
  "offline_reminder",
  "addendum_reminder",
  "payment_due",
  "payment_overdue",
  "payment_received",
  "collector_failure",
  "system_health",
  "beo_changed",
  "availability_conflict",
  "announcement",
  "pickup_assigned",
  "pickup_ready",
  "proposal_approved",
  "hours_confirm",
  "hours_due",
  "hours_waiting",
  "hours_changed",
  "payroll_approved",
] as const;
// No longer sent or offered; a stored notice of one still shows in the bell and
// opens its record.
const retiredTypes = ["task_claimed", "production_urgent", "offline_reminder", "beo_changed", "availability_conflict", "pickup_assigned", "proposal_approved"] as const;
type RetiredType = (typeof retiredTypes)[number];
export const notificationTypes = storedNotificationTypes.filter(
  (type): type is Exclude<typeof type, RetiredType> => !(retiredTypes as readonly string[]).includes(type),
);
export const notificationTypeSchema = z.enum(notificationTypes);
export type NotificationType = z.infer<typeof notificationTypeSchema>;

// The headings a person's notification settings are grouped under, in order.
export const notificationSections = ["tasks", "schedule", "pay", "sales", "operations", "messages", "developer"] as const;
export type NotificationSection = (typeof notificationSections)[number];

export type NotificationTypeInfo = {
  label: string;
  description: string;
  // The domain event that creates it.
  event: string;
  // Where the settings list it; null for one nobody chooses, always emailed.
  section: NotificationSection | null;
  // Emailed until the person unticks it. Without it, email starts off.
  emailDefault?: true;
};
export const notificationCatalog: Record<NotificationType, NotificationTypeInfo> = {
  account_email_changed: {
    label: "Account Email Changed",
    description: "Your account's email address changes; sent to the old and the new address.",
    event: "user.email_changed",
    section: null,
  },
  task_assigned: {
    label: "Task Assigned",
    description: "A task is assigned to you, or reassigned from you to someone else.",
    event: "task.assigned",
    section: "tasks",
  },
  task_due_soon: {
    label: "Task Due Soon",
    description: "A task you're assigned to is due within a day.",
    event: "task.due_soon",
    section: "tasks",
  },
  task_due: {
    label: "Task Overdue",
    description: "A task you're assigned to or oversee is past its due time.",
    event: "task.due",
    section: "tasks",
  },
  task_completed: {
    label: "Task Completed",
    description: "A task you oversee or created is marked done.",
    event: "task.completed",
    section: "tasks",
  },
  lead_assigned: {
    label: "Lead Assigned",
    description: "A lead is assigned to you.",
    event: "lead.assigned",
    section: "sales",
  },
  inquiry_received: {
    label: "New Inquiry Received",
    description: "A new inquiry arrives from the website, email or a lead site.",
    event: "lead.inquiries_received",
    section: "sales",
    emailDefault: true,
  },
  proposal_answered: {
    label: "Proposal Signed or Declined",
    description: "A client signs or declines a proposal on one of your leads.",
    event: "proposal.answered",
    section: "sales",
    emailDefault: true,
  },
  staff_assigned: {
    label: "Event Staff Assignment",
    description: "Your shifts are new, changed or removed (one notice, 10 minutes after the last change).",
    event: "event.staff_assigned",
    section: "schedule",
  },
  staff_unassigned: {
    label: "Removed From Event Staff",
    description: "A manager chooses to tell you that you were removed from a shift.",
    event: "event.staff_unassigned",
    section: "schedule",
  },
  hours_confirm: {
    label: "Confirm Your Event Hours",
    description: "An event you were assigned on has ended and waits for the hours you worked.",
    event: "hours.confirm",
    section: "pay",
  },
  hours_due: {
    label: "Hours Due",
    description: "Hours are due today and you have some you haven't sent or confirmed.",
    event: "hours.due",
    section: "pay",
  },
  hours_waiting: {
    label: "Hours to Approve",
    description: "Hours are waiting for your approval (one notice a day at most).",
    event: "hours.waiting",
    section: "pay",
  },
  hours_changed: {
    label: "Your Hours Changed",
    description: "Someone changes your hours or sends them back.",
    event: "hours.changed",
    section: null,
  },
  payroll_approved: {
    label: "Paycheck Approved",
    description: "Payroll is approved for a period you worked, with the date of your paycheck.",
    event: "payroll.approved",
    section: "pay",
  },
  approval_requested: {
    label: "Approval Requested",
    description: "Something is waiting for your approval.",
    event: "approval.requested",
    section: "operations",
  },
  approval_decided: {
    label: "Approval Decided",
    description: "A request you made is approved or rejected.",
    event: "approval.decided",
    section: "operations",
  },
  inventory_conflict: {
    label: "Inventory Conflict",
    description: "Items are double-booked or short for an event.",
    event: "inventory.conflict_detected",
    section: "operations",
  },
  production_alert: {
    label: "Production Alert",
    description: "An event's production needs attention.",
    event: "production.alert_raised",
    section: "operations",
  },
  addendum_reminder: {
    label: "Unsigned Addendum",
    description: "An addendum has not been signed by the reminder date.",
    event: "addendum.reminder",
    section: "sales",
  },
  payment_due: {
    label: "Payment Due",
    description: "A client payment is coming due.",
    event: "payment.due",
    section: "sales",
  },
  payment_overdue: {
    label: "Payment Overdue",
    description: "A client payment is past due.",
    event: "payment.overdue",
    section: "sales",
  },
  payment_received: {
    label: "Payment Received",
    description: "A payment is recorded on one of your events.",
    event: "payment.recorded",
    section: "sales",
  },
  system_health: {
    label: "System Health",
    description: "A background job, scheduled check, nightly backup or restore check needs attention.",
    event: "system.health_alert",
    section: "developer",
    emailDefault: true,
  },
  collector_failure: {
    label: "Lead Collector Failure",
    description: "The lead collector stopped collecting from a site.",
    event: "collector.failed",
    section: "developer",
  },
  announcement: {
    label: "Announcement",
    description: "An Admin posts an announcement to everyone in Messages.",
    event: "messages.announcement_posted",
    section: "messages",
  },
  pickup_ready: {
    label: "Order Ready for Pickup",
    description: "A Marketing order you're picking up is ready.",
    event: "marketing.pickup_ready",
    section: "operations",
  },
};

// The types a person may choose email and text for.
export const offeredNotificationTypes = notificationTypes.filter((type) => notificationCatalog[type].section !== null);

// A path inside the app (hash routing), e.g. "/events/<id>". Never a full URL, so
// a notification can't send anyone off-site.
export const appPathSchema = z
  .string()
  .max(500)
  .regex(/^\/(?!\/)[A-Za-z0-9\-._~/?=&%]*$/, "Use a path inside the app.");

// What an event emitted for the generic notification types must carry in its
// data. The producing module decides who is told and what they read; the notifications module
// stores, de-duplicates and delivers it. Task and staff events are read in
// their own shape instead (see worker/notifications/fanout.ts).
export const notifyPayloadSchema = z.object({
  recipientIds: z.array(id).max(200),
  title: text(200).min(1),
  body: text(1000).default(""),
  link: appPathSchema.nullable().default(null),
});
export type NotifyPayload = z.input<typeof notifyPayloadSchema>;

export const notificationSchema = z.object({
  id,
  type: z.enum(storedNotificationTypes),
  title: z.string(),
  body: z.string(),
  // Where opening it goes in the app; null when there is no record to show.
  link: z.string().nullable(),
  readAt: timestamp.nullable(),
  createdAt: timestamp,
});
export type Notification = z.infer<typeof notificationSchema>;

// GET /api/notifications: the newest notifications and how many are unread.
export const NOTIFICATION_INBOX_SIZE = 50;
export const notificationInboxSchema = z.object({
  unreadCount: z.number().int().min(0),
  notifications: z.array(notificationSchema),
});
export type NotificationInbox = z.infer<typeof notificationInboxSchema>;

// GET/PUT /api/notifications/preferences: email and text per type, for the
// types the person's role is told about. In-app notifications are always on.
export const notificationPreferenceSchema = z.object({
  type: notificationTypeSchema,
  section: z.enum(notificationSections),
  label: z.string(),
  description: z.string(),
  email: z.boolean(),
  sms: z.boolean(),
  // Marked urgent in business settings (sent by SMS too once SMS is set up).
  urgent: z.boolean(),
});
export type NotificationPreference = z.infer<typeof notificationPreferenceSchema>;
export const notificationPreferencesSchema = z.object({
  // Why no text can reach the person: they have no mobile number, or the
  // company sends no texts. Null when texts can.
  textsOff: z.enum(["no_mobile", "company"]).nullable(),
  preferences: z.array(notificationPreferenceSchema),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export const notificationPreferencesInputSchema = z.object({
  email: z.partialRecord(notificationTypeSchema, z.boolean()).default({}),
  sms: z.partialRecord(notificationTypeSchema, z.boolean()).default({}),
});
export type NotificationPreferencesInput = z.infer<
  typeof notificationPreferencesInputSchema
>;
