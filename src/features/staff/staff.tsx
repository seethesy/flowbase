import { TrailBackLink } from "../../app/navigation-trail";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FieldCard } from "../../app/live-edit/field-card";
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import { EditingMark, PageEditActions, PartlySaved, RecordTitleInput, usePageEdit, type EditCheck, type PageEdit } from "../../components/shared/page-edit";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { RecordHeaderActions, type MoreItems } from "../../components/shared/record-header";
import { AtAGlance, UnlessInGlance } from "../../app/live-edit/glance";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { Dropdown } from "../../components/ui/Dropdown";
import { formatPhone } from "../../../shared/phone";

import { useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { ColumnDef } from "@tanstack/react-table";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { activeRoleKeys, isAdminRole, mayGiveRole, roleKeySchema } from "../../../shared/access";

// A stored role key, custom roles too.
type Role = string;
import type { StaffMember, StaffUpdate } from "../../../shared/staff";
import { staffApi } from "../../services/staff";
import { CompletedTasksCard } from "./completed-tasks";
import { messagesApi } from "../../services/messages";
import { approvalsApi } from "../../services/approvals";
import {
  RecordPlaceholder,
  created,
  Button,
  DataTable,
  AddField,
  FilterBar,
  FormDrawer,
  FormField,
  MissingBanner,
  OptionalGroup,
  RequiredGroup,
  RequiredStatus,
  useRequiredFields,
  PageHeader,
  RecordBubble,
  RoleText,
  SearchInput,
  Section,
  ErrorText,
  InfoItem,
  EmailText,
} from "../../components/shared";
import { FilterItem } from "../../components/table-filters";
import { ListCheckboxes, useListLabels } from "../common/list-fields";
import { roleLabel } from "../../services/users";
import { dateTimeLabel } from "../inventory/inventory-labels";
import "../settings/settings.css";
import { RoundCheck } from "../../components/ui/round-check";
import { MultiFilter, useFilterSet } from "../../components/filter-row";
import { T, useCopy } from "../../app/copy";
import { userDeliverySchema, userSchema } from "../../../shared/users";
import { email as emailText } from "../../../shared/schema-primitives";
import { request } from "../../services/core";
import { useDeletable } from "../../app/live-edit/deletable";
import "./staff.css";
import { editsSchedule } from "../../../shared/visibility";
import { AvailabilityCard } from "./availability";
import { heldSkillsOf, SkillChips, skillFilterOptions, skillOptions, StaffSkillsCard, useAnyLabel, type HeldSkill } from "./skills";
import { refreshSkills, skillsApi, useSkillCatalog } from "../../services/skills";
import { filterSkillIds, matchesSkillFilter } from "../../../shared/skills";
import { InviteStaffDrawer } from "../settings/users";

// Staff directory and profiles: one list of staff with the positions they
// can work. Phone numbers show to FT+ and to the person; notes to FT+.

const statusLabel = (member: StaffMember) =>
  member.active
    ? "Active"
    : member.status === "pending"
      ? "Invited"
      : "Inactive";
const mobileLabel = (mobile: string | null) =>
  mobile === null ? "Hidden" : mobile ? formatPhone(mobile) : "—";
// Drives / Has a car: Yes, No or not set.
const yesNoLabel = (value: boolean | null) => (value === null ? "—" : value ? "Yes" : "No");
const yesNoValue = (value: boolean | null) => (value === null ? "" : value ? "yes" : "no");
const yesNoParse = (value: string) => (value === "yes" ? true : value === "no" ? false : null);
const yesNoOptions = [
  { value: "", label: "Not set" },
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];
const yesNoMatches = (filter: string, value: boolean | null) =>
  !filter || (filter === "unset" ? value === null : yesNoValue(value) === filter);
// Any of the picked answers.
const yesNoMatchesAny = (filters: string[], value: boolean | null) =>
  !filters.length || filters.some((filter) => yesNoMatches(filter, value));
const yesNoFilterOptions = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }, { value: "unset", label: "Not set" }];
const hiddenLabel = (value: string | null) => (value === null ? "Hidden" : value || "—");
// Staff without an account have a blank role.
const roleOf = (member: StaffMember) => (member.role ? roleLabel(member.role) : "");
// The profile's positions, or, with none set, the ones the person is
// scheduled for on the staffing sheet.
const shownPositions = (member: StaffMember) =>
  member.positions.length ? member.positions : (member.scheduledPositions ?? []);
// Which roles someone may give: Admin only where `adminToo`, and Software
// Engineer only if they are one.
const assignableRoles = (giver: string | undefined, adminToo: boolean) =>
  activeRoleKeys().filter((role) => mayGiveRole(giver, role) && (adminToo || !isAdminRole(role)));

// Staffing › Staff directory: Name, Positions, Role (Admin and
// Technical only), Phone, Email and Status. Clicking a row opens the profile.
export function StaffDirectory() {
  const { actor, can } = usePermissions();
  const searchNameOrEmailPlaceholder = useCopy("staff.staff-directory.search-name-or-email.placeholder", "Search name or email…");
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [position, setPosition] = useState<string[]>([]);
  const [role, setRole] = useState<string[]>([]);
  const [inactive, setInactive] = useState(false);
  const [drives, setDrives] = useState<string[]>([]);
  const [hasCar, setHasCar] = useState<string[]>([]);
  const [skillFilter, setSkillFilter] = useState<string[]>([]);
  const filters = useFilterSet({
    search: [search, setSearch, ""], position: [position, setPosition, []], role: [role, setRole, []],
    drives: [drives, setDrives, []], hasCar: [hasCar, setHasCar, []], inactive: [inactive, setInactive, false],
    skills: [skillFilter, setSkillFilter, []],
  });
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [bulkError, setBulkError] = useState("");
  const staff = useResource(
    ["staff"],
    () => staffApi.list(),
  );
  const deletable = useDeletable("staff_member", () => staff.reload());
  const manage = can("users.manage");
  // Role column, Role filter and bulk Change role: Admin and Technical.
  const roles = can("staff.roles");
  // Bulk Add skill / Remove skill.
  const writesSkills = can("staff.skills.write");
  const catalog = useSkillCatalog();
  const anyLabel = useAnyLabel();
  const wantedSkills = filterSkillIds(skillFilter, catalog.data?.skills ?? []);
  const listed = useListLabels("staff_position");
  const positions = [
    ...new Set([
      ...listed,
      ...(staff.data ?? []).flatMap(shownPositions),
    ]),
  ];
  const term = search.toLowerCase();
  const data = (staff.data ?? []).filter(
    (member) =>
      (inactive || member.active) &&
      (!position.length || position.some((each) => shownPositions(member).includes(each))) &&
      (!roles || !role.length || role.some((each) => (each === "none" ? member.role === null : member.role === each))) &&
      yesNoMatchesAny(drives, member.drives) &&
      yesNoMatchesAny(hasCar, member.hasCar) &&
      matchesSkillFilter(member.skills.map((skill) => skill.id), wantedSkills, skillFilter.length > 0) &&
      `${member.name} ${member.email}`.toLowerCase().includes(term),
  );
  const changeRoles = async (ids: string[], clear: () => void, next: Role) => {
    setBulkError("");
    const failed: string[] = [];
    for (const id of ids) {
      const member = data.find((row) => row.id === id);
      if (!member?.hasAccount || id === actor?.userId) continue;
      try { await staffApi.update(id, { role: next }); }
      catch (e) { failed.push(`${member.name}: ${(e as Error).message}`); }
    }
    if (failed.length) setBulkError(failed.join(" "));
    clear();
    staff.reload();
  };
  const changeSkill = async (ids: string[], clear: () => void, action: "add" | "remove", skillId: string) => {
    setBulkError("");
    try {
      await skillsApi.bulk({ action, skillId, userIds: ids });
      clear();
      await refreshSkills();
    } catch (e) { setBulkError((e as Error).message); }
  };
  // The directory is read-only; every change is made on the staff
  // page's Edit mode. A row (or its name) opens the page.
  const roleColumn: ColumnDef<StaffMember, unknown> = {
      id: "role",
      header: "Role",
      accessorFn: roleOf,
      cell: ({ row }) => row.original.role ? <RoleText role={row.original.role} /> : "",
  };
  const columns: ColumnDef<StaffMember, unknown>[] = [
    // The name is the person's bubble; the rest of the row opens the page too.
    { accessorKey: "name", header: "Name", cell: ({ row }) => <RecordBubble kind="person" id={row.original.id}>{row.original.name}</RecordBubble>,
      meta: { opensRecord: true } },
    {
      // Positions show as chips.
      id: "positions",
      header: "Positions",
      accessorFn: (member) => shownPositions(member).join(", "),
      cell: ({ row }) => shownPositions(row.original).length
        ? <span className="staff-position-chips">{shownPositions(row.original).map((name) => <span key={name} className="badge neutral">{name}</span>)}</span>
        : "—",
      meta: { csv: (member) => shownPositions(member).join("; ") },
    },
    // Up to three skills, then "+N".
    {
      id: "skills",
      header: "Skills",
      accessorFn: (member) => member.skills.map((skill) => skill.name).join(", "),
      cell: ({ row }) => <SkillChips skills={row.original.skills} />,
      meta: { csv: (member) => member.skills.map((skill) => skill.name).join("; ") },
    },
    ...(roles ? [roleColumn] : []),
    {
      id: "mobile",
      header: "Phone",
      accessorFn: (member) => mobileLabel(member.mobile),
      meta: { fieldGroup: "staff_contact", csv: (member) => member.mobile ?? "" },
    },
    { accessorKey: "email", header: "Email" },
    { id: "status", header: "Status", accessorFn: statusLabel },
    // Profile details: staff ID and address follow the phone
    // number's rule; drives and has a car show to everyone.
    { id: "employeeId", header: "Staff ID", accessorFn: (member) => hiddenLabel(member.employeeId),
      meta: { fieldGroup: "staff_contact", csv: (member) => member.employeeId ?? "" } },
    { id: "address", header: "Address", accessorFn: (member) => hiddenLabel(member.address),
      meta: { fieldGroup: "staff_contact", csv: (member) => member.address ?? "" } },
    { id: "drives", header: "Drives", accessorFn: (member) => yesNoLabel(member.drives),
      meta: { csv: (member) => (member.drives === null ? "" : yesNoLabel(member.drives)) } },
    { id: "hasCar", header: "Has a car", accessorFn: (member) => yesNoLabel(member.hasCar),
      meta: { csv: (member) => (member.hasCar === null ? "" : yesNoLabel(member.hasCar)) } },
  ];
  return (
    <>
      <PageHeader pageKey="staff.list"
        title={<T id="staff.staff-directory.staff">Staff</T>}
        subtitle={<T id="staff.staff-directory.who-works-for-the-business">Who works for the business and the positions they can work.</T>}
        eyebrow={<T id="staff.staff-directory.team">TEAM</T>}
      >
        {/* Invite staff is the main button; More holds Add without an account. */}
        {manage && <Button onClick={() => setInviting(true)}><T id="staff.staff-directory.invite-staff">Invite staff</T></Button>}
        {manage && <Dropdown variant="button" aria-label="More ways to add staff" value="" summary={<T id="staff.staff-directory.more">More</T>}
          options={[{ value: "add", label: <T id="staff.staff-directory.add-without-account">Add without an account</T>, text: "Add without an account" }]}
          onValueChange={(choice) => choice === "add" && setAdding(true)} />}
      </PageHeader>
      <PageGrid pageKey="staff.list">
      <Block id="list" name="List" h={24}>
      {/* the Admin adds, hides and reorders these filters in live edit. */}
      <FilterBar table="staff.staff-directory" state={filters}>
        <FilterItem id="search" name="Search">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={searchNameOrEmailPlaceholder} copyId="staff.staff-directory.search-name-or-email.placeholder"
          />
        </FilterItem>
        <FilterItem id="position" name="Position">
        <MultiFilter label="Position" options={positions.map((option) => ({ value: option, label: option }))} value={position} onChange={setPosition} />
        </FilterItem>
        {roles && (
          <FilterItem id="role" name="Role">
          <MultiFilter label="Role" options={[...activeRoleKeys().map((option) => ({ value: option, label: roleLabel(option) })), { value: "none", label: "No account" }]} value={role} onChange={setRole} />
          </FilterItem>
        )}
        <FilterItem id="skills" name="Skills">
        <MultiFilter label="Skills" options={skillFilterOptions(catalog.data, anyLabel)} value={skillFilter} onChange={setSkillFilter} />
        </FilterItem>
        <FilterItem id="drives" name="Drives">
        <MultiFilter label="Drives" options={yesNoFilterOptions} value={drives} onChange={setDrives} />
        </FilterItem>
        <FilterItem id="has-car" name="Has a car" keys={["hasCar"]}>
        <MultiFilter label="Has a car" options={yesNoFilterOptions} value={hasCar} onChange={setHasCar} />
        </FilterItem>
        <FilterItem id="show-inactive" name="Show inactive" keys={["inactive"]}>
          <label className="checkbox-filter">
            <RoundCheck
              checked={inactive}
              onChange={(e) => setInactive(e.target.checked)}
            />
            <T id="staff.staff-directory.show-inactive">Show inactive</T>
          </label>
        </FilterItem>
        <span className="result-count"><T id="staff.staff-directory.staff-2" values={{ dataCount: data.length }}>{"{dataCount} staff"}</T></span>
      </FilterBar>

      <ErrorText message={bulkError} />
      {staff.error ? (
        <ErrorText message={staff.error} />
      ) : (
        <DataTable loading={!staff.data} search={false} copyKey="staff.staff-directory"
          data={data}
          columns={columns}
          onRow={(member) => navigate(`/staff/${member.id}`)}
          label={<T id="staff.staff-directory.staff-3">staff</T>}
          exportName="staff"
          selection={manage || roles || writesSkills ? {
            rowId: (row) => row.id,
            ...deletable,
            actions: roles || writesSkills
              ? (ids, clear) => (<>
                  {writesSkills && <Dropdown
                    variant="dark"
                    searchable
                    aria-label="Add skill"
                    value=""
                    placeholder={<T id="staff.staff-directory.add-skill">Add skill…</T>}
                    summary={<T id="staff.staff-directory.add-skill">Add skill…</T>}
                    options={skillOptions(catalog.data)}
                    onValueChange={(skillId) => skillId && void changeSkill(ids, clear, "add", skillId)}
                  />}
                  {writesSkills && <Dropdown
                    variant="dark"
                    searchable
                    aria-label="Remove skill"
                    value=""
                    placeholder={<T id="staff.staff-directory.remove-skill">Remove skill…</T>}
                    summary={<T id="staff.staff-directory.remove-skill">Remove skill…</T>}
                    options={skillOptions(catalog.data, (skill) => data.some((member) => ids.includes(member.id) && member.skills.some((held) => held.id === skill.id)))}
                    onValueChange={(skillId) => skillId && void changeSkill(ids, clear, "remove", skillId)}
                  />}
                  {roles && <Dropdown
                    variant="dark"
                    aria-label="Change role"
                    value=""
                    options={[
                      { value: "", label: <T id="staff.staff-directory.change-role">Change role</T>, text: "Change role" },
                      ...assignableRoles(actor?.role, manage).map((value) => ({ value, label: <RoleText role={value} />, text: roleLabel(value) })),
                    ]}
                    onValueChange={(next) => next && void changeRoles(ids, clear, roleKeySchema.parse(next))}
                  />}
                </>)
              : undefined,
          } : undefined}
        />
      )}
      </Block>
      </PageGrid>
      {inviting && <InviteStaffDrawer onClose={() => setInviting(false)} onSent={() => staff.reload()} />}
      {adding && <AddStaffForm onClose={() => setAdding(false)} onSaved={(member) => { setAdding(false); staff.reload(); navigate(`/staff/${member.id}`); }} />}
    </>
  );
}

// An Admin adds a staff member who has no Flowbase account: no
// invite and no sign-in; their Role stays blank and they get no notifications.
// An add form: Name in the Required box, Phone number and Positions optional.
function AddStaffForm({ onClose, onSaved }: { onClose: () => void; onSaved: (member: StaffMember) => void }) {
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [positions, setPositions] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const required = useRequiredFields({ name: Boolean(name.trim()) });
  const nameMissing = required.shows("name");
  const save = async () => {
    if (!required.attempt()) return document.getElementById("new-staff-name")?.focus();
    setSaving(true); setError("");
    try {
      const member = await staffApi.create({ name: name.trim(), mobile: mobile.trim(), positions });
      // Opens the new staff member's page, so the toast has no Open.
      return created({
        lead: <T id="staff.add-staff-form.staff-created">Staff member created</T>,
        name: member.name,
        id: member.id,
        done: () => onSaved(member),
      });
    }
    catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  };
  return (
    <FormDrawer add onClose={onClose}
      title={<T id="staff.add-staff-form.title">New staff member without an account</T>}
      titleHint={<T id="staff.add-staff-form.no-invite-no-sign-in">No invite is sent and they can't sign in. They can be scheduled on shifts and never get notifications.</T>}
      onSubmit={save} error={error} saving={saving}
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="staff.add-staff-form.create">Create staff member</T>}
      cancelLabel={<T id="staff.add-staff-form.cancel">Cancel</T>}>
      <RequiredGroup>
        <AddField label={<T id="staff.add-staff-form.name">Name</T>} htmlFor="new-staff-name" required errorId="new-staff-name-error"
          error={nameMissing ? <T id="staff.add-staff-form.name-missing">{"Enter the staff member's name."}</T> : undefined}>
          <input id="new-staff-name" value={name} maxLength={200} autoFocus aria-required="true"
            aria-invalid={nameMissing || undefined} aria-describedby={nameMissing ? "new-staff-name-error" : undefined}
            onChange={(event) => setName(event.target.value)} />
        </AddField>
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length}>
        <T id="staff.add-staff-form.banner">Fill in Name to create the staff member.</T>
      </MissingBanner>}
      <OptionalGroup>
        <AddField label={<T id="staff.add-staff-form.phone-number">Phone number</T>} htmlFor="new-staff-mobile">
          <input id="new-staff-mobile" type="tel" value={mobile} maxLength={40} onChange={(event) => setMobile(event.target.value)} />
        </AddField>
        <ListCheckboxes list="staff_position" legend={<T id="staff.add-staff-form.positions">Positions</T>} values={positions} onChange={setPositions} />
      </OptionalGroup>
    </FormDrawer>
  );
}

export function StaffDetail() {
  const { id = "" } = useParams();
  return (
    <>
      <TrailBackLink to="/staff">
        <T id="staff.staff-detail.all-staff">← All staff</T>
      </TrailBackLink>
      <StaffProfile id={id} />
    </>
  );
}

// One staff member's profile. One Edit for the page (as on the client page):
// every card the viewer may change turns into inputs at once, and Save changes
// saves them together. Admin changes everything; the person their own phone,
// secondary email and work texts; Staff directory write (staff.skills.write)
// the skills; everyone else reads it.
// The page's code-default columns, for its grid and its placeholder.
const staffColumns = { above: ["at-a-glance"], columns: [["completed-tasks", "staff-skills", "staff-facts", "staff-positions", "staff-availability", "staff-proposal"], ["staff-details", "staff-notes"]], weights: [2, 1] };

export function StaffProfile({
  id,
  heading = true,
}: {
  id: string;
  heading?: boolean;
}) {
  const permissions = usePermissions();
  const member = useResource(
    ["staff", id],
    () => staffApi.get(id),
  );
  const manage = permissions.can("users.manage");
  const own = permissions.actor?.userId === id;
  const writesSkills = permissions.can("staff.skills.write");
  const who = { manage, own, writesSkills };
  const edit = usePageEdit({
    record: member.data,
    canEdit: manage || own || writesSkills,
    draftOf: (record) => staffDraftOf(record, writesSkills),
    checks: member.data ? staffChecks(member.data, who) : [],
    save: (record, draft) => saveStaffDraft(record, draft, who),
    load: staffApi.get,
    onSaved: member.replace,
    what: "staff member",
  });
  const [notice, setNotice] = useState("");
  const staffMore = useStaffMore();
  if (member.error) return <ErrorText message={member.error} />;
  if (!member.data) return <RecordPlaceholder pageKey="staff.detail" columns={staffColumns} />;
  const data = member.data;
  const reload = async () => member.replace(await staffApi.get(data.id));
  // The page's Edit, or Cancel and Save changes while editing.
  const actions = edit.canEdit && <PageEditActions edit={edit} />;
  // The status beside the name; the record header rule puts Edit
  // next, then the rest under More (Message, then Deactivate last).
  return (
    <>
      {heading ? (
        <PageHeader pageKey="staff.detail" eyebrowAside={<EditingMark edit={edit} />}
          title={edit.draft && manage
            ? <RecordTitleInput label="Staff member name" value={edit.draft.name} onChange={(name) => edit.set("name", name)} {...edit.field("name", true)} />
            : data.name}
          titleAside={<StaffStatus member={data} manage={manage && !own} onChanged={reload} onError={edit.setError} />}>
          <RecordHeaderActions
            edit={actions && <LayoutItem id="staff.detail.edit" name="Edit">{actions}</LayoutItem>}
            more={staffMore(data, {
              message: !own && data.hasAccount && data.status === "active",
              account: manage && !own && data.hasAccount,
              onDone: async (message) => { setNotice(message); edit.setError(""); await reload(); },
              onError: edit.setError,
            })} />
        </PageHeader>
      ) : (
        // Settings › Profile has its own header: Edit sits above the cards.
        actions && <div className="page-actions staff-profile-actions">{actions}</div>
      )}
      <ErrorText message={edit.error} />
      {notice && <p role="status">{notice}</p>}
      <StaffSummary member={data} manage={manage} own={own} edit={edit} nameInTitle={heading} onChanged={member.replace} />
    </>
  );
}

const staffStatusOf = (member: StaffMember): "pending" | "active" | "deactivated" =>
  member.status === "pending" ? "pending" : member.active ? "active" : "deactivated";
const staffStatusTone = { pending: "warning", active: "success", deactivated: "neutral" } as const;
const staffStatusText = {
  pending: <T id="staff.status.invited">Invited</T>,
  active: <T id="staff.status.active">Active</T>,
  deactivated: <T id="staff.status.inactive">Inactive</T>,
};
export function StaffStatusPill({ member }: { member: StaffMember }) {
  const status = staffStatusOf(member);
  return <span className={`status-pill status-pill--${staffStatusTone[status]}`} data-staff-status={status}>{staffStatusText[status]}</span>;
}

// The header's Status (the Status bubble): Active or
// Inactive. An account is deactivated or reactivated (the Company settings › Staff
// actions); staff without an account change their own status. An invited
// person stays Invited until they sign in.
function StaffStatus({ member, manage, onChanged, onError }: {
  member: StaffMember; manage: boolean; onChanged: () => Promise<void>; onError: (message: string) => void;
}) {
  const status = staffStatusOf(member);
  if (!manage || status === "pending") return <StaffStatusPill member={member} />;
  return <Dropdown variant="pill" aria-label="Status" value={status}
    pill={(value) => `status-pill status-pill--${staffStatusTone[value as keyof typeof staffStatusTone] ?? "neutral"}`}
    options={(["active", "deactivated"] as const).map((value) => ({ value, label: staffStatusText[value], text: value === "active" ? "Active" : "Inactive" }))}
    onValueChange={async (next) => {
      if (next === status) return;
      onError("");
      try {
        if (member.hasAccount) await request(userSchema, `/api/admin/users/${member.id}/${next === "active" ? "reactivate" : "deactivate"}`, "POST", {});
        else await staffApi.update(member.id, { status: next === "active" ? "active" : "deactivated" });
        await onChanged();
      } catch (cause) {
        onError((cause as Error).message);
      }
    }} />;
}

// The header's More: Message opens (or starts) the direct chat with this
// person; Resend invite for an invited account and Deactivate, last,
// for an active one, for whoever manages users.
function useStaffMore() {
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  const resendSent = useCopy("staff.more.invite-sent", "Invitation email sent.");
  const deactivated = useCopy("staff.more.deactivated", "Account deactivated.");
  const signInLinkSent = useCopy("staff.more.sign-in-link-sent", "They already have a sign-in. We sent them a sign-in link.");
  return (member: StaffMember, { message, account, onDone, onError }: {
    message: boolean; account: boolean; onDone: (message: string) => Promise<void>; onError: (message: string) => void;
  }): MoreItems => {
    const openChat = async () => {
      setOpening(true);
      try {
        const conversation = await messagesApi.openDirect(member.id);
        navigate(`/messages/${conversation.id}`);
      } catch (e) {
        onError((e as Error).message);
      } finally {
        setOpening(false);
      }
    };
    const act = async (action: "resend" | "deactivate") => {
      onError("");
      try {
        const sent = await request(userDeliverySchema, `/api/admin/users/${member.id}/${action}`, "POST", {});
        await onDone(sent.delivery === "sign_in_link" ? signInLinkSent : action === "resend" ? resendSent : deactivated);
      } catch (cause) {
        onError((cause as Error).message);
      }
    };
    return [
      message && { id: "message", kind: "navigate", text: "Message", label: <T id="staff.detail.message">Message</T>,
        disabled: opening, onSelect: openChat },
      account && member.status === "pending" && { id: "resend", text: "Resend invite",
        label: <T id="staff.more.resend-invite">Resend invite</T>, onSelect: () => act("resend") },
      account && member.status === "active" && { id: "deactivate", kind: "destructive", text: "Deactivate",
        label: <T id="staff.more.deactivate">Deactivate</T>, onSelect: () => act("deactivate") },
    ];
  };
}

type Draft = {
  name: string;
  mobile: string;
  secondaryEmail: string;
  role: Role | null;
  positions: string[];
  smsConsent: boolean;
  address: string;
  drives: boolean | null;
  hasCar: boolean | null;
  notes: string;
  // Active or Inactive, for staff without an account.
  status: "active" | "deactivated";
  // The Admin edits them directly.
  proposalTitle: string;
  proposalBio: string;
  // The held skills, for whoever may change them (else null).
  skills: HeldSkill[] | null;
};
type Who = { manage: boolean; own: boolean; writesSkills: boolean };
const staffDraftOf = (member: StaffMember, writesSkills: boolean): Draft => ({
  name: member.name,
  mobile: member.mobile ?? "",
  secondaryEmail: member.secondaryEmail ?? "",
  role: member.role,
  positions: member.positions,
  smsConsent: member.smsConsent,
  address: member.address ?? "",
  drives: member.drives,
  hasCar: member.hasCar,
  notes: member.notes ?? "",
  status: member.status === "deactivated" ? "deactivated" : "active",
  proposalTitle: member.proposalTitle,
  proposalBio: member.proposalBio,
  skills: writesSkills ? heldSkillsOf(member) : null,
});
// What Save changes checks, in reading order: the name (the page title), then
// Employee profile's phone number and secondary email.
const staffChecks = (member: StaffMember, { manage, own }: Who): EditCheck<Draft>[] => [
  (draft) => manage && !draft.name.trim() && { field: "name", message: "Name is required." },
  // Staff without an account may have no phone number yet.
  (draft) => (manage || own) && member.hasAccount && member.mobile !== null && !draft.mobile.trim() &&
    { field: "mobile", message: "Employee profile › Phone number: enter the phone number." },
  (draft) => {
    if (!manage && !own) return null;
    const checked = emailText.safeParse(draft.secondaryEmail);
    return !checked.success &&
      { field: "secondaryEmail", message: `Employee profile › Secondary email: ${checked.error.issues[0]?.message ?? "Enter a valid email address."}` };
  },
];
// One request for the profile's fields (Admin sends everything they can see;
// the person their own phone, secondary email and SMS consent; nobody changes
// their own role), then the skills' own request, each only when it changed.
// When the skills fail after the profile saved, the page stays in Edit on the
// saved profile with the skills still typed.
async function saveStaffDraft(member: StaffMember, draft: Draft, { manage, own, writesSkills }: Who): Promise<StaffMember> {
  const { skills, ...fields } = draft;
  const { skills: heldSkills, ...savedFields } = staffDraftOf(member, writesSkills);
  let saved = member;
  if ((manage || own) && JSON.stringify(fields) !== JSON.stringify(savedFields))
    saved = await staffApi.update(member.id, staffInputOf(member, draft, manage, own));
  if (skills && JSON.stringify(skills) !== JSON.stringify(heldSkills)) {
    try {
      saved = { ...saved, skills: await skillsApi.setStaffSkills(member.id, { skills }) };
    } catch (cause) {
      if (saved !== member) throw new PartlySaved(saved, cause);
      throw cause;
    }
    void refreshSkills();
  }
  return saved;
}
function staffInputOf(member: StaffMember, draft: Draft, manage: boolean, own: boolean): StaffUpdate {
  const mobile = draft.mobile.trim();
  const contact = {
    ...(member.mobile !== null && (mobile || member.hasAccount) ? { mobile } : {}),
    secondaryEmail: draft.secondaryEmail,
    smsConsent: draft.smsConsent,
  };
  if (!manage) return contact;
  return {
    ...contact,
    name: draft.name.trim(),
    positions: draft.positions,
    drives: draft.drives,
    hasCar: draft.hasCar,
    ...(member.address !== null ? { address: draft.address } : {}),
    ...(member.notes !== null ? { notes: draft.notes } : {}),
    proposalTitle: draft.proposalTitle,
    proposalBio: draft.proposalBio,
    ...(draft.role && member.hasAccount && !own && draft.role !== member.role ? { role: roleKeySchema.parse(draft.role) } : {}),
    ...(!member.hasAccount && draft.status !== staffDraftOf(member, false).status ? { status: draft.status } : {}),
  };
}

// The page's inputs by field key: each shows in the box that shows
// its field; null shows the value (not this person's to change, or calculated).
// The name is edited in the page's title, or here where the page has none.
function staffInputs(member: StaffMember, edit: StaffEdit, draft: Draft, { manage, own, nameInTitle, giver }: { manage: boolean; own: boolean; nameInTitle: boolean; giver: string | undefined }): Partial<Record<string, ReactNode | null>> {
  const { set } = edit;
  const yesNo = (key: "drives" | "hasCar", label: string) => (
    <Dropdown aria-label={label} variant="field" value={yesNoValue(draft[key])} options={yesNoOptions}
      onValueChange={(next) => set(key, yesNoParse(next))} />
  );
  return {
    name: manage && !nameInTitle
      ? <input aria-label="Name" value={draft.name} maxLength={200} onChange={(event) => set("name", event.target.value)} {...edit.field("name", true)} />
      : null,
    email: manage && member.hasAccount ? <StaffEmailChange member={member} /> : null,
    mobile: (manage || own) && member.mobile !== null
      ? <input aria-label="Mobile" type="tel" value={draft.mobile} maxLength={40} onChange={(event) => set("mobile", event.target.value)}
          {...edit.field("mobile", member.hasAccount)} />
      : null,
    role: manage && member.hasAccount && !own && mayGiveRole(giver, member.role) ? (
      <Dropdown aria-label="Role" variant="field" value={draft.role ?? ""}
        options={assignableRoles(giver, true).map((role) => ({ value: role, label: roleLabel(role) }))}
        onValueChange={(next) => set("role", next)} />
    ) : null,
    positions: manage ? <ListCheckboxes list="staff_position" legend="Positions" values={draft.positions} onChange={(positions) => set("positions", positions)} /> : null,
    status: manage && !member.hasAccount ? (
      <Dropdown aria-label="Account status" variant="field" value={draft.status}
        options={[{ value: "active", label: "Active" }, { value: "deactivated", label: "Inactive" }]}
        onValueChange={(next) => set("status", next === "deactivated" ? "deactivated" : "active")} />
    ) : null,
    active: null,
    address: manage && member.address !== null
      ? <textarea aria-label="Address" rows={3} value={draft.address} maxLength={1000} onChange={(event) => set("address", event.target.value)} />
      : null,
    employeeId: null,
    drives: manage ? yesNo("drives", "Drives") : null,
    hasCar: manage ? yesNo("hasCar", "Has a car") : null,
    notes: manage && member.notes !== null
      ? <textarea aria-label="Notes" rows={5} value={draft.notes} maxLength={5000} onChange={(event) => set("notes", event.target.value)} />
      : null,
    payType: null,
    payRate: null,
  };
}

// An account's contact email changes on its own (the existing email-change
// flow): the user is notified and keeps their Google sign-in.
function StaffEmailChange({ member }: { member: StaffMember }) {
  const [changing, setChanging] = useState(false);
  const [email, setEmail] = useState(member.email);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const saveEmail = async () => {
    setSaving(true); setError("");
    try {
      await request(userSchema, `/api/admin/users/${member.id}/email`, "PUT", { email });
      window.location.reload();
    } catch (cause) { setError((cause as Error).message); }
    finally { setSaving(false); }
  };
  return (
    <span className="email-edit-row">
      {changing ? (
        <>
          <input aria-label="Email" type="email" value={email} maxLength={254} onChange={(event) => setEmail(event.target.value)} />
          <Button shortcut="save" type="button" disabled={saving} onClick={() => void saveEmail()}><T id="staff.staff-form.save-email">Save email</T></Button>
          <Button type="button" variant="outline" onClick={() => setChanging(false)}><T id="staff.staff-form.cancel-email">Cancel</T></Button>
        </>
      ) : (
        <>
          <input aria-label="Email" type="email" value={member.email} readOnly />
          <Button type="button" variant="outline" onClick={() => setChanging(true)}><T id="staff.staff-form.change-email">Change</T></Button>
        </>
      )}
      <ErrorText message={error} />
    </span>
  );
}

type StaffEdit = PageEdit<Draft>;
function StaffSummary({ member, manage, own, edit, nameInTitle, onChanged }: {
  member: StaffMember; manage: boolean; own: boolean; edit: StaffEdit;
  // The page's header edits the name (Settings › Profile has no such header).
  nameInTitle: boolean;
  onChanged: (member: StaffMember) => void;
}) {
  const { draft, set } = edit;
  const permissions = usePermissions();
  const positions = useListLabels("staff_position");
  const inputs = draft ? staffInputs(member, edit, draft, { manage, own, nameInTitle, giver: permissions.actor?.role }) : {};
  // Every field box on the page (Employee profile, and any "This record" card)
  // edits the same draft.
  const editor = draft ? recordFieldEditor({ source: "staff", inputs }) : null;
  const input = (field: string) => (field in inputs ? (inputs[field] ?? undefined) : undefined);
  const row = member as unknown as Record<string, unknown>;
  // In Edit, each card the viewer may change shows its inputs:
  // the person their own phone, secondary email and work texts; the Admin
  // every card. The others keep reading as they do outside Edit.
  const contact = draft && (manage || own) ? draft : null;
  const adminDraft = draft && manage ? draft : null;
  return (
    <RecordPageLayout pageKey="staff.detail">
    <RecordEditing source="staff" editor={editor}>
    <PageGrid pageKey="staff.detail" record={{ source: "staff", id: member.id, row }}
      columns={staffColumns}>
      <Block id="at-a-glance" name="At a glance" h={4}>
        <AtAGlance source="staff" row={row}
          labels={{ mobile: <T id="staff.glance.phone">Phone</T>, status: <T id="staff.glance.status">Status</T> }}
          values={{
            role: member.role ? <RoleText role={member.role} /> : <T id="staff.staff-profile.no-account">{"No {crmName} account"}</T>,
            // Names only, no counts.
            positions: member.positions.join(", ") || "—",
            mobile: mobileLabel(member.mobile),
            email: <EmailText email={member.email} />,
            drives: yesNoLabel(member.drives),
            status: <StaffStatusPill member={member} />,
            // How many, with their names under it.
            skills: member.skills.length,
          }}
          sublines={{
            mobile: member.mobile !== null && (member.smsConsent ? <T id="staff.glance.texts-on">Work texts on</T> : <T id="staff.glance.texts-off">Work texts off</T>),
            email: member.email && <T id="staff.glance.primary">Primary</T>,
            drives: member.hasCar === null ? undefined : member.hasCar ? <T id="staff.glance.has-a-car">Has a car</T> : <T id="staff.glance.no-car">No car</T>,
            skills: member.skills.length ? <span className="glance-skill-names" title={member.skills.map((skill) => skill.name).join(", ")}>{member.skills.map((skill) => skill.name).join(", ")}</span> : undefined,
            status: member.hasAccount && (member.status === "pending" ? <T id="staff.glance.invite-pending">Invite pending</T> : <T id="staff.glance.invite-accepted">Invite accepted</T>),
          }} />
      </Block>
      {(own || permissions.can("tasks.completed.read")) && (
        <Block id="completed-tasks" name="Completed Tasks" w={6} h={12}>
          <CompletedTasksCard id={member.id} />
        </Block>
      )}
      {/* the person's skills by category; Admins add and remove them. */}
      <Block id="staff-skills" name="Skills" w={6} h={10}>
        <StaffSkillsCard member={member} draft={draft?.skills ?? null}
          onDraft={(change) => edit.update("skills", (rows) => rows && change(rows))} />
      </Block>
      <Block id="staff-facts" name="Employee profile" w={6} h={12}>
      <FieldCard cardKey="staff-facts" source="staff" row={row}
        title={<T id="staff.staff-summary.employee-profile">Employee profile</T>}
        fields={["name", "email", "mobile", "role"]}>
      <Section title={<T id="staff.staff-summary.employee-profile">Employee profile</T>}>
        {contact ? (
          <div className="info-grid">
            {!nameInTitle && <InfoItem label={<T id="staff.staff-summary.name">Name</T>} editing input={input("name")} required={manage}>{member.name}</InfoItem>}
            <InfoItem label={<T id="staff.staff-summary.primary-email">Primary email</T>} editing input={input("email")}>{member.email || "—"}</InfoItem>
            <InfoItem label={<T id="staff.staff-summary.mobile">Phone number</T>} editing input={input("mobile")}
              required={member.hasAccount && member.mobile !== null}>{mobileLabel(member.mobile)}</InfoItem>
            <InfoItem label={<T id="staff.staff-summary.secondary-email">Secondary email (optional)</T>} editing
              input={<input aria-label="Secondary email (optional)" type="email" value={contact.secondaryEmail} maxLength={254}
                onChange={(event) => set("secondaryEmail", event.target.value)} {...edit.field("secondaryEmail")} />}>
              {member.secondaryEmail || "—"}
            </InfoItem>
          </div>
        ) : (
          // The name is the page title and the glance shows email and
          // phone, so read, the card keeps only what is nowhere else.
          <dl className="employee-profile-grid staff-profile-readonly">
            <UnlessInGlance source="staff" field="email"><div><dt><T id="staff.staff-summary.primary-email">Primary email</T></dt><dd><EmailText email={member.email} /></dd></div></UnlessInGlance>
            <UnlessInGlance source="staff" field="mobile"><div><dt><T id="staff.staff-summary.mobile">Phone number</T></dt><dd>{mobileLabel(member.mobile)}</dd></div></UnlessInGlance>
            <div><dt><T id="staff.staff-summary.secondary-email">Secondary email (optional)</T></dt><dd><EmailText email={member.secondaryEmail} /></dd></div>
          </dl>
        )}
      </Section>
      </FieldCard>
      </Block>
      <Block id="staff-positions" name="Staff profile" w={6} h={12}>
      <Section title={<T id="staff.staff-profile.staff-profile">Staff profile</T>}>
        <div className="info-grid">
          {adminDraft && input("role") ? (
            <InfoItem label={<T id="staff.staff-form.role">Role</T>} editing input={input("role")}>{roleOf(member)}</InfoItem>
          ) : (
            <InfoItem label={<T id="staff.staff-form.role">Role</T>}>
              <span className="staff-role">{member.role ? <RoleText role={member.role} /> : <T id="staff.staff-profile.no-account">{"No {crmName} account"}</T>}</span>
            </InfoItem>
          )}
          {adminDraft && input("status") ? (
            <InfoItem label={<T id="staff.staff-form.status">Status</T>} editing input={input("status")}>{statusLabel(member)}</InfoItem>
          ) : (
            <InfoItem label={<T id="staff.staff-form.status">Status</T>}><StaffStatusPill member={member} /></InfoItem>
          )}
        </div>
        <small className="field-label"><T id="staff.staff-profile.positions">Positions</T></small>
        {adminDraft && input("positions") ? input("positions") : (
          <div className="staff-positions-grid">{[...new Set([...positions, ...member.positions])].map((position) =>
            <label key={position}><RoundCheck checked={member.positions.includes(position)} disabled readOnly />{position}</label>)}</div>
        )}
        <small className="field-label"><T id="staff.staff-profile.work-updates">Work updates</T></small>
        {contact ? (
          <label className="staff-consent"><RoundCheck checked={contact.smsConsent} onChange={(event) => set("smsConsent", event.target.checked)} /><T id="staff.staff-form.sms-consent">Text me work updates (SMS)</T></label>
        ) : (
          <p className="staff-consent-state">{member.smsConsent ? <T id="staff.staff-profile.texts-on">Text me work updates (SMS): on</T> : <T id="staff.staff-profile.texts-off">Text me work updates (SMS): off</T>}</p>
        )}
        {member.smsConsent && member.smsConsentAt && <p className="settings-hint"><T id="staff.staff-form.opted-in">Opted in </T>{dateTimeLabel(member.smsConsentAt)}.</p>}
      </Section>
      </Block>
      <Block id="staff-details" name="Details" w={6} h={10}>
      <Section title={<T id="staff.staff-summary.details">Details</T>}>
        {adminDraft ? (
          <div className="info-grid">
            <InfoItem label={<T id="staff.staff-summary.staff-id">Staff ID</T>} editing>{hiddenLabel(member.employeeId)}</InfoItem>
            <InfoItem wide label={<T id="staff.staff-summary.address">Address</T>} editing input={input("address")}>{hiddenLabel(member.address)}</InfoItem>
            <InfoItem label={<T id="staff.staff-summary.drives">Drives</T>} editing input={input("drives")}>{yesNoLabel(member.drives)}</InfoItem>
            <InfoItem label={<T id="staff.staff-summary.has-a-car">Has a car</T>} editing input={input("hasCar")}>{yesNoLabel(member.hasCar)}</InfoItem>
          </div>
        ) : (
          <dl className="employee-profile-grid staff-profile-readonly">
            <div><dt><T id="staff.staff-summary.staff-id">Staff ID</T></dt><dd title="Last digits of the phone number">{hiddenLabel(member.employeeId)}</dd></div>
            <div><dt><T id="staff.staff-summary.address">Address</T></dt><dd className="staff-address">{hiddenLabel(member.address)}</dd></div>
            <div><dt><T id="staff.staff-summary.drives">Drives</T></dt><dd>{yesNoLabel(member.drives)}</dd></div>
            <div><dt><T id="staff.staff-summary.has-a-car">Has a car</T></dt><dd>{yesNoLabel(member.hasCar)}</dd></div>
          </dl>
        )}
      </Section>
      </Block>
      {(own || editsSchedule(permissions.actor)) && (
        <Block id="staff-availability" name="Availability" w={6} h={14}>
          <AvailabilityCard userId={member.id} title={<T id="staff.availability.title">Availability</T>} />
        </Block>
      )}
      <Block id="staff-proposal" name="Shown on proposals" w={6} h={12}>
        <ProposalBioCard member={member} manage={manage} own={own} draft={adminDraft} set={set} onChanged={onChanged} />
      </Block>
      {member.notes !== null && (
        <Block id="staff-notes" name="Notes" w={6} h={10}>
        <Section title={<T id="staff.staff-notes.notes">Notes</T>}>
          {adminDraft && input("notes") ? input("notes") : <p className="staff-notes">{member.notes || "—"}</p>}
        </Section>
        </Block>
      )}
    </PageGrid>
    </RecordEditing>
    </RecordPageLayout>
  );
}

// The title and bio shown on proposals' "The Team" section. The Admin
// edits them in the page's Edit; the person edits their own here and submits
// them for Admin approval. Proposals use the live values until then.
function ProposalBioCard({ member, manage, own, draft, set, onChanged }: {
  member: StaffMember; manage: boolean; own: boolean; draft: Draft | null;
  set: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
  onChanged: (member: StaffMember) => void;
}) {
  const pending = member.proposalRequest ?? null;
  const [title, setTitle] = useState(pending?.proposalTitle ?? member.proposalTitle);
  const [bio, setBio] = useState(pending?.proposalBio ?? member.proposalBio);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const titlePlaceholder = useCopy("staff.proposal-bio.title.placeholder", "e.g. Event Captain");
  const run = async (work: () => Promise<StaffMember>) => {
    setBusy(true); setError("");
    try { onChanged(await work()); } catch (cause) { setError((cause as Error).message); } finally { setBusy(false); }
  };
  const fields = (titleValue: string, bioValue: string, onTitle: (v: string) => void, onBio: (v: string) => void) => (
    <>
      <FormField label={<T id="staff.proposal-bio.title">Proposal title</T>}>
        <input aria-label="Proposal title" maxLength={100} placeholder={titlePlaceholder} data-copy-id="staff.proposal-bio.title.placeholder"
          value={titleValue} onChange={(event) => onTitle(event.target.value)} />
      </FormField>
      <FormField label={<T id="staff.proposal-bio.bio">Proposal bio</T>}>
        <textarea aria-label="Proposal bio" rows={5} maxLength={600} value={bioValue} onChange={(event) => onBio(event.target.value)} />
      </FormField>
    </>
  );
  return (
    <Section title={<T id="staff.proposal-bio.shown-on-proposals">Shown on proposals</T>}>
      <p className="settings-hint"><T id="staff.proposal-bio.hint">Both are optional. With neither, proposals show only the name.</T></p>
      {manage && draft ? fields(draft.proposalTitle, draft.proposalBio, (v) => set("proposalTitle", v), (v) => set("proposalBio", v)) : null}
      {own && !manage && (
        <form aria-label="Proposal title and bio" noValidate onSubmit={(event) => {
          event.preventDefault();
          void run(() => staffApi.requestProposalBio(member.id, { proposalTitle: title, proposalBio: bio }));
        }}>
          <ErrorText message={error} />
          {pending && (
            <p className="proposal-bio-pending" role="status">
              <span className="badge"><T id="staff.proposal-bio.waiting">Change waiting for Admin</T></span>{" "}
              <T id="staff.proposal-bio.sent" values={{ when: dateTimeLabel(pending.sentAt) }}>{"Sent {when}"}</T>{" "}
              <Button variant="outline" disabled={busy} onClick={() => void run(async () => {
                await approvalsApi.withdraw(pending.id);
                return staffApi.get(member.id);
              })}><T id="staff.proposal-bio.withdraw">Withdraw request</T></Button>
            </p>
          )}
          {fields(title, bio, setTitle, setBio)}
          <div className="form-actions">
            <Button type="submit" disabled={busy}><T id="staff.proposal-bio.submit">Submit for approval</T></Button>
          </div>
        </form>
      )}
      <div className="proposal-bio-live" aria-label="Live on proposals now">
        <h3><T id="staff.proposal-bio.live">Live on proposals now</T></h3>
        <p><strong>{member.name}</strong>{member.proposalTitle ? <> · {member.proposalTitle}</> : null}</p>
        {member.proposalBio && <p className="proposal-bio-text">{member.proposalBio}</p>}
      </div>
    </Section>
  );
}
