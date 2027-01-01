import type { SourceDef } from "./types";

// Layout-only field source for Settings forms. Values remain in their own
// settings documents and are never served by the generic records API.
export const settingsFields: SourceDef = {
  key: "settings-fields",
  label: "Settings Fields",
  readAction: "settings.manage",
  listPath: "/api/settings",
  detailPath: () => "/api/settings",
  recordRoute: () => null,
  titleField: "company-name",
  fields: [
    ["company-name", "Company Name"], ["crm-name", "CRM Name"], ["website", "Website"], ["sales-contact", "Sales Contact"], ["logo", "Logo"],
    ["invoice-address", "Company Address"], ["company-email", "Company Email"], ["company-phone", "Company Phone"],
    ["invoice-payment-text", "Invoice Payment Instructions"], ["invoice-email", "Invoice Email"], ["invoice-due-days", "Card Invoices Due"],
    ["default-task-managers", "Default Task Managers"], ["choose-task-managers", "Choose Task Managers"],
    ["rental-buffer-before", "Hold Before the Event"], ["rental-buffer-after", "Hold After the Event"],
    ["hide-completed-tasks", "Hide Completed Tasks After"], ["idle-cutoff", "Idle Cutoff"],
    ["time-interval", "Time Suggestions Every"], ["addendum-reminder", "Addendum Reminder"],
    ["payment-reminder", "Payment Reminder"], ["production-escalation", "Production Escalation"],
    ["balance-warning", "Payment Warning"],
    ["readiness", "Readiness Checks"],
    ["payment-terms", "Default Payment Terms"],
    ["cleanup-template", "Cleanup Checklist Template"], ["urgent-types", "Urgent Notifications By Text"],
    ["text-limit", "Monthly Text Limit"], ["ratio-rows", "Per-Guest Ratios"],
    ["pull-list-buffer-percent", "Pull List Buffer"],
  ].map(([key, label]) => ({ key, label, type: key === "company-phone" ? "phone" as const : "text" as const,
    ...((key === "company-name" || key === "crm-name") && { required: true }) })),
};
