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
    ["rental-buffer-before", "Rental Buffer Days Before"], ["rental-buffer-after", "Rental Buffer Days After"],
    ["hide-completed-tasks", "Hide Completed Tasks After N Days"], ["idle-cutoff", "Time Tracking Idle Cutoff"],
    ["time-interval", "Time Suggestions Every"], ["addendum-reminder", "Addendum Reminder Days"],
    ["payment-reminder", "Payment Reminder Days"], ["production-escalation", "Production Escalation Hours"],
    ["balance-warning", "Balance Warning Days"],
    ["run-of-show-threshold", "Run of Show Guest Threshold"], ["readiness", "Readiness Checks Start"],
    ["payment-terms", "Default Payment Terms"],
    ["cleanup-template", "BEO Cleanup Checklist Template"], ["urgent-types", "Urgent Notification Types"],
    ["monthly-sms-cap", "Monthly SMS Cap"], ["ratio-rows", "Per-Guest Ratios"],
    ["pull-list-buffer-percent", "Pull List Buffer"],
    ["invite-email", "Email"], ["invite-role", "Role"], ["invite-mobile", "Mobile Number"],
  ].map(([key, label]) => ({ key, label, type: key === "invite-mobile" || key === "company-phone" ? "phone" as const : "text" as const,
    ...((key === "company-name" || key === "crm-name") && { required: true }) })),
};
