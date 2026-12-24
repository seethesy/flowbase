import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ColumnDef } from "@tanstack/react-table";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { activeRoleKeys, roleKeySchema } from "../../../shared/access";
import type { StaffMember } from "../../../shared/staff";
import { staffApi } from "../../services/staff";
import {
  created,
  Button,
  DataTable,
  AddField,
  FilterBar,
  FormDrawer,
  MissingBanner,
  OptionalGroup,
  RequiredGroup,
  RequiredStatus,
  useRequiredFields,
  PageHeader,
  RecordBubble,
  RoleText,
  SearchInput,
  ErrorText,
} from "../../components/shared";
import { FilterItem } from "../../components/table-filters";
import { ListCheckboxes, useListLabels } from "../common/list-fields";
import { roleLabel } from "../../services/users";
import "../settings/settings.css";
import { RoundCheck } from "../../components/ui/round-check";
import { Dropdown } from "../../components/ui/Dropdown";
import { MultiFilter, useFilterSet } from "../../components/filter-row";
import { T, useCopy } from "../../app/copy";
import { useDeletable } from "../../app/live-edit/deletable";
import "./staff.css";
import { SkillChips, skillFilterOptions, skillOptions, useAnyLabel } from "./skills";
import { refreshSkills, skillsApi, useSkillCatalog } from "../../services/skills";
import { filterSkillIds, matchesSkillFilter } from "../../../shared/skills";
import { InviteStaffDrawer } from "../settings/users";
import { assignableRoles, hiddenLabel, mobileLabel, yesNoLabel, yesNoValue } from "./staff-labels";

// Staff directory: one list of staff with the positions they can work (a row
// opens the person's profile, staff-profile.tsx). Phone numbers show to FT+ and to the person; notes to FT+.

const statusLabel = (member: StaffMember) =>
  member.active
    ? "Active"
    : member.status === "pending"
      ? "Invited"
      : "Inactive";
const yesNoMatches = (filter: string, value: boolean | null) =>
  !filter || (filter === "unset" ? value === null : yesNoValue(value) === filter);
// Any of the picked answers.
const yesNoMatchesAny = (filters: string[], value: boolean | null) =>
  !filters.length || filters.some((filter) => yesNoMatches(filter, value));
const yesNoFilterOptions = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }, { value: "unset", label: "Not set" }];
// Staff without an account have a blank role.
const roleOf = (member: StaffMember) => (member.role ? roleLabel(member.role) : "");
// The profile's positions, or, with none set, the ones the person is
// scheduled for on the staffing sheet.
const shownPositions = (member: StaffMember) =>
  member.positions.length ? member.positions : (member.scheduledPositions ?? []);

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
  const changeRoles = async (ids: string[], clear: () => void, next: string) => {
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
