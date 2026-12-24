import type { SourceDef } from "./types";

// Layout-only field source for Settings forms. Values remain in their own
// settings documents and are never served by the generic records API.
export const settingsFields: SourceDef = {
  key: "settings-fields",
  label: "Settings fields",
  readAction: "settings.manage",
  listPath: "/api/settings",
  detailPath: () => "/api/settings",
  recordRoute: () => null,
  titleField: "company-name",
  fields: [
    ["company-name", "Company name"], ["crm-name", "CRM Name"], ["website", "Website"], ["sales-contact", "Sales contact"], ["logo", "Logo"],
    ["invoice-address", "Company address"], ["company-email", "Company email"], ["company-phone", "Company phone"],
    ["invoice-payment-text", "Invoice payment instructions"], ["invoice-email", "Invoice email"], ["invoice-due-days", "Card invoices due"],
    ["default-task-managers", "Default task managers"], ["choose-task-managers", "Choose task managers"],
    ["rental-buffer-before", "Rental buffer days before"], ["rental-buffer-after", "Rental buffer days after"],
    ["hide-completed-tasks", "Hide completed tasks after N days"], ["idle-cutoff", "Time tracking idle cutoff"],
    ["time-interval", "Time suggestions every"], ["addendum-reminder", "Addendum reminder days"],
    ["payment-reminder", "Payment reminder days"], ["production-escalation", "Production escalation hours"],
    ["balance-warning", "Balance warning days"],
    ["run-of-show-threshold", "Run of show guest threshold"], ["readiness", "Readiness checks start"],
    ["payment-terms", "Default payment terms"],
    ["cleanup-template", "BEO cleanup checklist template"], ["urgent-types", "Urgent notification types"],
    ["monthly-sms-cap", "Monthly SMS cap"], ["ratio-rows", "Per-guest ratios"],
    ["pull-list-buffer-percent", "Pull list buffer"],
    ["invite-email", "Email"], ["invite-role", "Role"], ["invite-mobile", "Mobile number"],
  ].map(([key, label]) => ({ key, label, type: key === "invite-mobile" || key === "company-phone" ? "phone" as const : "text" as const,
    ...((key === "company-name" || key === "crm-name") && { required: true }) })),
};
