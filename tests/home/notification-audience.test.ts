// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { actorFor, builtinRoleInfos, setRoles, type Actor, type Role } from "../../shared/access";
import { notificationCatalog, notificationSections, notificationTypes, offeredNotificationTypes } from "../../shared/notifications";
import { completeMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { mayBeTold, notificationAudience } from "../../worker/notifications/audience";

// Whose settings list each notification, under which heading.
const userId = "c9000000-0000-4000-8000-000000000001";
const listOf = (actor: Actor) =>
  Object.fromEntries(notificationSections.flatMap((section) => {
    const labels = offeredNotificationTypes
      .filter((type) => notificationCatalog[type].section === section && mayBeTold(actor, type))
      .map((type) => notificationCatalog[type].label);
    return labels.length ? [[section, labels]] : [];
  }));
const listFor = (role: string) => listOf(actorFor(userId, role));

afterEach(() => {
  setPolicyMatrix(null);
  setRoles(null);
});

const own = {
  tasks: ["Task Assigned", "Task Claimed", "Task Due Soon", "Task Overdue", "Task Completed"],
  schedule: ["Event Staff Assignment", "Removed From Event Staff"],
  messages: ["Announcement"],
};
const staff = { ...own, operations: ["Approval Decided", "Open BEO Offline", "Order Pickup", "Order Ready for Pickup"] };
const sales = ["Lead Assigned", "Unsigned Addendum", "Payment Due", "Payment Overdue"];
const everything = {
  ...own,
  sales,
  operations: ["Approval Requested", "Approval Decided", "Inventory Conflict", "Production Alert", "Urgent Production Alert",
    "Open BEO Offline", "Staff Unavailable for a Shift", "Order Pickup", "Order Ready for Pickup"],
};

describe("notification catalog", () => {
  it("gives every notification a label, a one-line description, a heading and an audience", () => {
    for (const type of notificationTypes) {
      const { label, description, section } = notificationCatalog[type];
      expect(label, type).toMatch(/^[A-Z]/);
      expect(description, type).toMatch(/^[^\n]+\.$/);
      expect(notificationAudience[type], type).toBeTypeOf("function");
      if (type === "account_email_changed") expect(section).toBeNull();
      else expect(notificationSections, type).toContain(section);
    }
    expect(offeredNotificationTypes).not.toContain("account_email_changed");
  });
});

describe("the notifications each role's settings list", () => {
  const lists: [Role, object][] = [
    ["staff", staff],
    ["part_time_staff", staff],
    ["kitchen_staff", staff],
    ["marketing", staff],
    ["kitchen_lead", { ...own, operations: ["Approval Decided", "Inventory Conflict", "Production Alert", "Urgent Production Alert",
      "Open BEO Offline", "Order Pickup", "Order Ready for Pickup"] }],
    ["salesperson", { ...staff, sales }],
    ["admin", everything],
    ["sales_manager", everything],
    ["software_engineer", { ...everything, developer: ["Lead Collector Failure", "System Health"] }],
  ];
  it.each(lists)("%s", (role, expected) => {
    expect(listFor(role)).toEqual(expected);
  });

  it("puts a custom role in the group its base role and its own levels give it", () => {
    const infos = [
      ...builtinRoleInfos(),
      { key: "owner", label: "Owner", builtIn: false, basedOn: "admin" as const, sortOrder: 20, archived: false },
      { key: "bookkeeper", label: "Bookkeeper", builtIn: false, basedOn: "staff" as const, sortOrder: 21, archived: false },
      { key: "junior_sales", label: "Junior Sales", builtIn: false, basedOn: "salesperson" as const, sortOrder: 22, archived: false },
    ];
    setRoles(infos);
    expect(listFor("owner")).toEqual(listFor("admin"));
    expect(listFor("bookkeeper")).toEqual(staff);
    // Leads set to none: no Lead Assigned; the rest of Sales stays.
    setPolicyMatrix(completeMatrix({ junior_sales: { leads: "none" } }, infos.map((role) => role.key)));
    expect(listFor("junior_sales")).toEqual({ ...staff, sales: sales.filter((label) => label !== "Lead Assigned") });
  });
});
