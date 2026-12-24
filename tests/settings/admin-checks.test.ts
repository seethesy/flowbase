// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  adminRoles,
  builtinRoleInfos,
  isAdminRole,
  isSoftwareEngineer,
  mayGiveRole,
  roleKeysBasedOn,
  roles,
  rolesInclude,
  taskManagerRoles,
} from "../../shared/access";
import {
  approvalScope,
  approvesEveryTask,
  canChangeProtectedDocumentType,
  managesPullList,
  mayApproveTask,
  mayCloseLead,
  mayDecideApproval,
  mayOverrideLeadStatus,
  mayOverrideStatus,
  mayRespondToReadiness,
  mayRetryPreparationStep,
  taskScope,
  timeReportScope,
} from "../../shared/policy";
import { adminAlwaysSees } from "../../shared/nav-visibility";
import { mayChangeNoteAccess, mayEditNote } from "../../shared/notes";
import { sendsForSignature } from "../../shared/signatures";
import { SCHEDULE_EDITOR_ROLES } from "../../shared/visibility";

const files = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|tsx|mjs|js)$/.test(file) && !file.includes("generated"))
    .map((file) => join(folder, file));

// The places that name the Admin role without asking who someone is.
const allowed: [string | null, RegExp][] = [
  // The roles themselves, and the helpers everything else asks.
  ["shared/access.ts", /./],
  // The app acting with an Admin's reach of its own accord.
  [null, /role: "admin"/],
  // A request an Admin decides (mayDecideApproval lets a Software Engineer).
  [null, /approverRole: "admin"/],
  // Software Engineer is based on Admin.
  [null, /roleKeysBasedOn\(\["admin"\]\)/],
  // The keys no Admin's sidebar can lose (adminAlwaysSees asks isAdminRole).
  ["src/app/navigation-settings.tsx", /adminAlwaysSees\("admin",/],
  // Who may edit a note besides Admins (mayEditNote asks isAdminRole).
  ["shared/notes.ts", /defaultNoteEditRoles = \[/],
  ["worker/records/notes/notes-docs.ts", /\? \["admin"\] : /],
  ["src/app/live-edit/note-settings.tsx", /editRoles \?\? \["admin"\]/],
  // The first Admin's invitation.
  ["scripts/bootstrap-admin.mjs", /role in \('admin', 'software_engineer'\)|insert into public\.users/],
];

describe("every place that asks for an Admin", () => {
  it("asks with isAdminRole or adminRoles, so a Software Engineer is let in too", () => {
    const found = ["src", "shared", "worker", "scripts"].flatMap(files).flatMap((file) =>
      readFileSync(file, "utf8").split("\n").flatMap((line, index) => {
        const code = line.replace(/(^|\s)\/\/.*$/, "");
        if (!/["'`]admin["'`]/.test(code)) return [];
        return allowed.some(([place, pattern]) => (!place || place === file) && pattern.test(code)) ? [] : [`${file}:${index + 1} ${line.trim()}`];
      }));
    expect(found).toEqual([]);
  });

  it("gives a Software Engineer the Admin's answer in every rule outside the permission list", () => {
    const me = "38000000-0000-4000-8000-000000000001";
    const other = "38000000-0000-4000-8000-000000000002";
    const answers = (role: (typeof roles)[number]) => {
      const actor = { userId: me, role };
      return {
        approvals: approvalScope(actor), decides: mayDecideApproval(actor, "sales_manager"), decidesAdmins: mayDecideApproval(actor, "admin"),
        task: mayApproveTask(actor, [other]), everyTask: approvesEveryTask(actor), tasks: taskScope(actor),
        eventStatus: mayOverrideStatus(actor, { assignedSalespersonId: other }),
        leadStatus: mayOverrideLeadStatus(actor, [other]), closesLead: mayCloseLead(actor, other), time: timeReportScope(actor),
        pullList: managesPullList(actor), retries: mayRetryPreparationStep(actor), readiness: mayRespondToReadiness(actor, other),
        documentType: canChangeProtectedDocumentType(actor), signs: sendsForSignature(actor),
        note: mayEditNote(actor, []), noteAccess: mayChangeNoteAccess(actor),
        navigation: adminAlwaysSees(role, "company-settings.navigation"),
        managesTasks: (taskManagerRoles as readonly string[]).includes(role),
        schedules: (SCHEDULE_EDITOR_ROLES as readonly string[]).includes(role),
      };
    };
    expect(answers("software_engineer")).toEqual(answers("admin"));
    expect(answers("technical")).not.toEqual(answers("admin"));
  });
});

describe("the Software Engineer role", () => {
  it("is an Admin role, and the only one of its kind", () => {
    expect(roles.filter(isAdminRole)).toEqual([...adminRoles]);
    expect(roles.filter(isSoftwareEngineer)).toEqual(["software_engineer"]);
    for (const nobody of [null, undefined, "", "owner"]) {
      expect(isAdminRole(nobody)).toBe(false);
      expect(isSoftwareEngineer(nobody)).toBe(false);
    }
    expect(roleKeysBasedOn(["admin"])).toEqual(["admin", "software_engineer"]);
    expect(builtinRoleInfos().at(-1)).toMatchObject({ key: "software_engineer", label: "Software Engineer", builtIn: true });
  });

  it("is given only by a Software Engineer", () => {
    for (const giver of [...roles, null, undefined]) {
      expect(mayGiveRole(giver, "software_engineer"), String(giver)).toBe(giver === "software_engineer");
      for (const role of roles.filter((each) => !isSoftwareEngineer(each))) expect(mayGiveRole(giver, role)).toBe(true);
    }
  });

  it("is in every list Admin is in", () => {
    expect(rolesInclude(["admin"], "software_engineer")).toBe(true);
    expect(rolesInclude(["software_engineer"], "admin")).toBe(false);
    expect(rolesInclude(["staff"], "software_engineer")).toBe(false);
  });
});
