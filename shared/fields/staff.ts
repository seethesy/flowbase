import { can } from "../policy";
import { payTypeLabels } from "../staff-pay";
import { canSeeField } from "../visibility";
import { type SourceDef } from "./types";

const roleLabels = {
  admin: "Admin",
  technical: "Technical",
  sales_manager: "Sales Manager",
  salesperson: "Salesperson",
  kitchen_lead: "Kitchen Lead",
  kitchen_staff: "Kitchen Staff",
  staff: "Staff",
  part_time_staff: "Part Time Staff",
  marketing: "Marketing",
  software_engineer: "Software Engineer",
};

export const staffFields: SourceDef = {
  key: "staff",
  label: "Staff",
  readAction: "staff.read",
  listPath: "/api/staff",
  detailPath: (id) => `/api/staff/${encodeURIComponent(id)}`,
  recordRoute: (row) => (typeof row.id === "string" ? `/staff/${row.id}` : null),
  titleField: "name",
  fields: [
    { key: "name", label: "Name", type: "text", required: true, sortable: true, filterable: true },
    {
      key: "role",
      label: "Role",
      type: "status",
      options: { labels: roleLabels, copyId: "labels.role" },
      sortable: true,
      filterable: true,
    },
    { key: "email", label: "Email", type: "text", sortable: true, filterable: true },
    {
      key: "mobile",
      label: "Mobile",
      type: "phone",
      // FT+ and the person themselves.
      read: (actor, row) =>
        canSeeField(actor, "staff_contact", { subjectUserId: row ? (row.id as string) : null }),
      filterable: true,
    },
    { key: "positions", label: "Positions", type: "text", filterable: true },
    // The person's skills (names), readable by everyone.
    { key: "skills", label: "Skills", type: "text", filterable: true },
    {
      key: "status",
      label: "Account Status",
      type: "status",
      options: {
        labels: { pending: "Pending", active: "Active", deactivated: "Deactivated" },
        copyId: "labels.user-status",
      },
      sortable: true,
      filterable: true,
    },
    { key: "active", label: "Active", type: "boolean", filterable: true },
    // Profile details: address and staff ID follow the mobile
    // number's rule; drives and has a car are readable by everyone.
    {
      key: "address",
      label: "Address",
      type: "text",
      read: (actor, row) =>
        canSeeField(actor, "staff_contact", { subjectUserId: row ? (row.id as string) : null }),
      filterable: true,
    },
    {
      key: "employeeId",
      label: "Staff ID",
      type: "text",
      read: (actor, row) =>
        canSeeField(actor, "staff_contact", { subjectUserId: row ? (row.id as string) : null }),
      sortable: true,
      filterable: true,
    },
    { key: "drives", label: "Drives", type: "boolean", filterable: true },
    { key: "hasCar", label: "Has a Car", type: "boolean", filterable: true },
    // Shown on proposals; readable by everyone, not a column by default.
    { key: "proposalTitle", label: "Proposal Title", type: "text" },
    { key: "proposalBio", label: "Proposal Bio", type: "text" },
    // Notes about a staff member: the Contact details area.
    { key: "notes", label: "Notes", type: "text", read: (actor) => can(actor, "contacts.read") },
    // Staff pay: unreadable to everyone without the Staff pay area
    // (Admin and Software Engineer by default); the API never sends it to them.
    {
      key: "payType",
      label: "Pay Type",
      type: "status",
      options: { labels: payTypeLabels, copyId: "labels.pay-type" },
      read: (actor) => can(actor, "staff.pay.read"),
    },
    { key: "payRate", label: "Rate", type: "text", read: (actor) => can(actor, "staff.pay.read") },
  ],
};
