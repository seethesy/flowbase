// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { actorFor, builtinRoleInfos, setRoles, type Actor, type Role } from "../../shared/access";
import {
  notificationCatalog,
  notificationPreferencesInputSchema,
  notificationSchema,
  notificationSections,
  notificationTypes,
  offeredNotificationTypes,
  storedNotificationTypes,
} from "../../shared/notifications";
import { completeMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { defaultBusinessDefaults } from "../../shared/settings";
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
  tasks: ["Task Assigned", "Task Due Soon", "Task Overdue", "Task Completed"],
  schedule: ["Event Staff Assignment", "Removed From Event Staff"],
  messages: ["Announcement"],
  pay: ["Confirm Your Event Hours", "Hours Due", "Hours to Approve", "Paycheck Approved"],
};
const staff = { ...own, operations: ["Approval Decided", "Order Ready for Pickup"] };
const sales = ["Lead Assigned", "Proposal Signed or Declined", "Unsigned Addendum", "Payment Due", "Payment Overdue", "Payment Received"];
const everything = {
  ...own,
  sales: ["Lead Assigned", "New Inquiry Received", ...sales.slice(1)],
  operations: ["Approval Requested", "Approval Decided", "Inventory Conflict", "Production Alert", "Order Ready for Pickup"],
};

describe("notification catalog", () => {
  it("gives every notification a label, a one-line description, a heading and an audience", () => {
    for (const type of notificationTypes) {
      const { label, description, section } = notificationCatalog[type];
      expect(label, type).toMatch(/^[A-Z]/);
      expect(description, type).toMatch(/^[^\n]+\.$/);
      expect(notificationAudience[type], type).toBeTypeOf("function");
      // The ones nobody can turn off are never offered and have no heading.
      expect(type === "account_email_changed" || type === "hours_changed" ? [null] : notificationSections, type).toContain(section);
    }
    expect(offeredNotificationTypes).not.toContain("account_email_changed");
    expect(offeredNotificationTypes).not.toContain("hours_changed");
  });

  it("emails a new inquiry and a client's answer until someone unticks it, and texts neither", () => {
    expect(offeredNotificationTypes.filter((type) => notificationCatalog[type].emailDefault))
      .toEqual(["inquiry_received", "proposal_answered", "system_health"]);
    for (const type of ["inquiry_received", "proposal_answered", "payment_received"] as const)
      expect(defaultBusinessDefaults.urgentNotificationTypes, type).not.toContain(type);
  });

  it("neither sends nor offers a retired notification, whose stored notices still read as notifications", () => {
    const retired = storedNotificationTypes.filter((type) => !(notificationTypes as readonly string[]).includes(type));
    expect([...retired].sort()).toEqual(["availability_conflict", "beo_changed", "offline_reminder", "pickup_assigned", "production_urgent", "proposal_approved", "task_claimed"]);
    for (const type of retired) {
      expect(notificationCatalog).not.toHaveProperty(type);
      expect(notificationPreferencesInputSchema.safeParse({ email: { [type]: true } }).success, type).toBe(false);
      expect(notificationSchema.safeParse({ id: userId, type, title: "A notice", body: "", link: "/tasks", readAt: null, createdAt: "2026-12-08T12:00:00.000Z" }).success, type).toBe(true);
    }
  });
});

describe("the notifications each role's settings list", () => {
  const lists: [Role, object][] = [
    ["staff", staff],
    ["part_time_staff", staff],
    ["kitchen_staff", staff],
    ["marketing", staff],
    ["kitchen_lead", { ...own, operations: ["Approval Decided", "Inventory Conflict", "Production Alert", "Order Ready for Pickup"] }],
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

  it("offers new inquiries only to a role that opens every lead", () => {
    const infos = [
      ...builtinRoleInfos(),
      { key: "event_manager", label: "Event Manager", builtIn: false, basedOn: "sales_manager" as const, sortOrder: 20, archived: false },
    ];
    setRoles(infos);
    expect(listFor("event_manager")).toEqual(everything);
    // Its own leads only: an inquiry nobody has been assigned to isn't one of them.
    setPolicyMatrix(completeMatrix({ event_manager: { leads: "own" } }, infos.map((role) => role.key)));
    expect(listFor("event_manager")).toEqual({ ...everything, sales });
  });
});
