import { Dropdown } from "../../components/ui/Dropdown";
import { formatPhone } from "../../../shared/phone";
import { usePermissions } from "../../app/permissions";
import { useState, type ReactNode } from "react";
import type { ColumnDef } from "../../components/shared/table-features";
import {
  inviteInputSchema,
  staffAccessSchema,
  userDeliverySchema,
  userSchema,
  type StaffAccess,
  type User,
  type UserAction,
} from "../../../shared/users";
import { activeRoleKeys, mayGiveRole } from "../../../shared/access";
import { useResource } from "../../app/useResource";
import { request } from "../../services/core";
import { AddField, Button, created, DataTable, ErrorText, FilterBar, FormDrawer, MissingBanner, RecordBubble, RequiredGroup, RequiredStatus, RoleText, SearchInput, useRequiredFields } from "../../components/shared";
import { useFilterSet } from "../../components/filter-row";
import { FilterItem } from "../../components/table-filters";
import { roleLabel } from "../../services/users";
import { rolesApi } from "../../services/roles";
import { staffApi } from "../../services/staff";
import { Plural, T, useCopy } from "../../app/copy";

const actions: Record<User["status"], UserAction[]> = {
  pending: ["resend", "revoke"],
  active: ["deactivate"],
  deactivated: ["reactivate"],
  revoked: [],
};
const labels: Record<UserAction, string> = {
  resend: "Resend Invite",
  revoke: "Revoke Invite",
  deactivate: "Deactivate",
  reactivate: "Reactivate",
};

// Company Settings › Staff: everyone's access, and the form that invites someone.
const staffAccess = () => request(staffAccessSchema.array(), "/api/admin/users");
const signInLinkSent = "They already have a sign-in. We sent them a sign-in link.";
// Someone who works here without an account says so in place of Active.
const statusOf = (person: StaffAccess) => (!person.hasAccount && person.status === "active" ? "no_account" : person.status);
const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

// Sends the invite in an Email, Role and Mobile Number form.
async function postInvite(form: HTMLFormElement) {
  const parsed = inviteInputSchema.safeParse(Object.fromEntries(new FormData(form)));
  if (!parsed.success) throw new Error(parsed.error.issues[0].message);
  return request(userDeliverySchema, "/api/admin/users", "POST", parsed.data);
}

function RoleChoice() {
  const { actor } = usePermissions();
  const roles = useResource(["roles"], rolesApi.list);
  const offered = (roles.data?.filter((role) => !role.archived).map((role) => role.key) ?? activeRoleKeys())
    .filter((role) => mayGiveRole(actor?.role, role));
  return (
    <Dropdown name="role" aria-label="Role" defaultValue="staff">
      {offered.map((r) => (
        <option key={r} value={r}>
          {roleLabel(r)}
        </option>
      ))}
    </Dropdown>
  );
}

// Invites a person: they get a staff profile and an email to sign in. An add
// form: Email, Role and Mobile Number are required; a missing or invalid value
// shows its message under the field, and counts in the banner and the footer,
// after the first Send Invite, never the browser's own pop-up.
type InviteField = "email" | "mobile";
export function InviteStaffDrawer({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // An email that isn't a valid address counts as not filled, for the
  // banner and the footer as for an empty one.
  const emailValid = inviteInputSchema.shape.email.safeParse(email.trim()).success;
  const required = useRequiredFields<InviteField>({ email: emailValid, mobile: Boolean(mobile.trim()) });
  const problems: Record<InviteField, ReactNode> = {
    email: !required.shows("email") ? null : email.trim()
      ? <T id="users.invite-drawer.email-invalid">Enter a valid email address.</T>
      : <T id="users.invite-drawer.email-missing">Enter an email address.</T>,
    mobile: required.shows("mobile") ? <T id="users.invite-drawer.mobile-missing">Enter a mobile number.</T> : null,
  };
  const marks = (key: InviteField) => ({
    "aria-required": true,
    "aria-invalid": Boolean(problems[key]) || undefined,
    "aria-describedby": problems[key] ? `invite-${key}-error` : undefined,
  });
  const send = async (form: HTMLFormElement) => {
    if (!required.attempt()) return document.getElementById(`invite-${required.missing[0]}`)?.focus();
    setBusy(true);
    setError("");
    try {
      const sent = await postInvite(form);
      // An invite has no page of its own: the toast has no Open.
      return created({
        lead: sent.delivery === "sign_in_link"
          ? <T id="users.invite-drawer.sign-in-link-sent">Sign-in link sent</T>
          : <T id="users.invite-drawer.invite-sent">Invite sent</T>,
        name: sent.email,
        done: () => { onSent(); onClose(); },
      });
    } catch (err) {
      setError(messageOf(err, "Unable to invite user."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormDrawer add onClose={onClose} title={<T id="users.invite-drawer.title">Invite User</T>}
      onSubmit={send} error={error} saving={busy}
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="users.user-list.send-invite">Send Invite</T>}
      cancelLabel={<T id="users.invite-drawer.close">Close</T>}>
      <RequiredGroup>
        <AddField label={<T id="users.user-list.email">Email</T>} htmlFor="invite-email" required
          hint={<T id="users.invite-drawer.description">They get an email to sign in with Google. The account activates on first sign-in.</T>}
          error={problems.email} errorId="invite-email-error">
          <input id="invite-email" name="email" type="email" maxLength={254} autoFocus value={email}
            onChange={(event) => setEmail(event.target.value)} {...marks("email")} />
        </AddField>
        <AddField label={<T id="users.user-list.role">Role</T>} required>
          <RoleChoice />
        </AddField>
        <AddField label={<T id="users.user-list.mobile-number">Mobile Number</T>} htmlFor="invite-mobile" required
          error={problems.mobile} errorId="invite-mobile-error">
          <input id="invite-mobile" name="mobile" type="tel" maxLength={40} value={mobile}
            onChange={(event) => setMobile(event.target.value)} {...marks("mobile")} />
        </AddField>
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length} />}
    </FormDrawer>
  );
}

export function StaffAccessCard() {
  const { actor } = usePermissions();
  const roles = useResource(["roles"], rolesApi.list);
  // One key: after a change the list reloads in place, keeping the
  // current rows on screen until the new ones arrive.
  const resource = useResource(["admin-users"], staffAccess);
  const [search, setSearch] = useState("");
  const filters = useFilterSet({ search: [search, setSearch, ""] });
  const searchPlaceholder = useCopy("users.staff-access.search.placeholder", "Search name or email…");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingEmail, setEditingEmail] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState("");
  const change = async (user: StaffAccess, action: UserAction) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const sent = await request(
        userDeliverySchema,
        `/api/admin/users/${user.id}/${action}`,
        "POST",
        {},
      );
      setNotice(
        sent.delivery === "sign_in_link" ? signInLinkSent
          : action === "resend" ? "Invitation email sent." : "User updated.",
      );
    } catch (err) {
      setError(messageOf(err, "Unable to update user."));
    } finally {
      setBusy(false);
      resource.reload();
    }
  };
  const term = search.trim().toLowerCase();
  const people = (resource.data ?? []).filter((person) => `${person.name} ${person.email}`.toLowerCase().includes(term));
  const columns: ColumnDef<StaffAccess, unknown>[] = [
    { accessorKey: "name", header: "Name", cell: ({ row }) => row.original.status === "revoked" ? row.original.name : <RecordBubble kind="person" id={row.original.id}>{row.original.name}</RecordBubble> },
    { accessorKey: "email", header: "Email", cell: ({ row }) => row.original.email || "—" },
    // The role is picked in its own column (not your own, not a revoked invite,
    // not a role that isn't yours to take away). No account, no role.
    { id: "role", header: "Role", accessorFn: (person) => person.role ?? "", meta: { csv: (person) => (person.role ? roleLabel(person.role) : "") }, cell: ({ row }) => {
      const user = row.original;
      if (user.role === null) return "—";
      if (user.status === "revoked" || !mayGiveRole(actor?.role, user.role)) return <RoleText role={user.role} />;
      return <Dropdown aria-label={`Role for ${user.name}`} value={user.role} disabled={busy || user.id === actor?.userId}
        onValueChange={async (role) => {
          setBusy(true); setError("");
          try { await staffApi.update(user.id, { role }); resource.reload(); }
          catch (cause) { setError((cause as Error).message); }
          finally { setBusy(false); }
        }}>
        {(roles.data ?? []).filter((role) => !role.archived && mayGiveRole(actor?.role, role.key)).map((role) => <option key={role.key} value={role.key}>{role.label}</option>)}
      </Dropdown>;
    } },
    { accessorKey: "mobile", header: "Mobile", cell: ({ row }) => formatPhone(row.original.mobile) || "—" },
    { id: "status", header: "Status", accessorFn: statusOf, cell: ({ row }) => statusOf(row.original) === "no_account"
      ? <T id="users.staff-access.no-account">No Account</T>
      : <RoleText role={row.original.status} id="labels.user-status" /> },
    { id: "actions", header: "", enableSorting: false, cell: ({ row }) => {
      const user = row.original;
      // Without an account there is no access to change here; their name opens their page.
      if (user.role === null) return null;
      const role = user.role;
      return <span className="settings-actions">
        {actions[user.status].filter((action) => action === "resend" || mayGiveRole(actor?.role, role)).map((action) => <Button key={action} variant="outline" disabled={busy} onClick={() => void change(user, action)}>{labels[action]}</Button>)}
        {user.status !== "revoked" && <Button variant="outline" disabled={busy} onClick={() => { setEditingEmail(user.id); setEmailDraft(user.email); }}><T id="users.user-list.change-email">Change Primary Email</T></Button>}
        {editingEmail === user.id && <form onSubmit={async (event) => {
          event.preventDefault(); setBusy(true); setError(""); setNotice("");
          try { await request(userSchema, `/api/admin/users/${user.id}/email`, "PUT", { email: emailDraft }); setEditingEmail(null); setNotice("Contact email changed. The user's Google sign-in stays linked, and they were notified."); resource.reload(); }
          catch (cause) { setError((cause as Error).message); }
          finally { setBusy(false); }
        }}><input aria-label="Primary Contact Email" type="email" required maxLength={254} value={emailDraft} onChange={(event) => setEmailDraft(event.target.value)} />
          <Button shortcut="save" type="submit" disabled={busy}><T id="users.user-list.save-email">Save Email</T></Button>
          <Button type="button" variant="outline" shortcut="cancel-editing" data-drops="" onClick={() => setEditingEmail(null)}><T id="users.user-list.cancel-email">Cancel</T></Button></form>}
      </span>;
    } },
  ];
  return <>
    <ErrorText message={error} />
    {notice && <p role="status">{notice}</p>}
    {resource.error ? <p role="alert"><T id="users.user-list.unable-to-load-users">Unable to load users.</T></p> : <>
      <FilterBar state={filters} clear={false} views={false} actionsOf="settings.staff-access">
        <FilterItem id="search" name="Search">
          <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="users.staff-access.search.placeholder" />
        </FilterItem>
        <span className="result-count"><Plural id="users.staff-access.count" count={people.length} one="{count} person" other="{count} people" /></span>
      </FilterBar>
      {/* Ten people a page by default, each row with its role and actions. */}
      <DataTable copyKey="settings.staff-access" data={people} loading={!resource.data} columns={columns} search={false} stickyFirstColumn pageSize={10}
        empty={term ? <T id="users.staff-access.no-match">No one matches this search.</T> : <T id="users.user-list.no-users-yet">No users yet.</T>}
        label={<T id="users.staff-access.people">people</T>} labelOne={<T id="users.staff-access.person">person</T>} />
    </>}
  </>;
}
