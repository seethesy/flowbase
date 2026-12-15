import { Dropdown } from "../../components/ui/Dropdown";
import { formatPhone } from "../../../shared/phone";
import { usePermissions } from "../../app/permissions";
import { useId, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  inviteInputSchema,
  userDeliverySchema,
  userSchema,
  type User,
  type UserAction,
} from "../../../shared/users";
import { activeRoleKeys } from "../../../shared/access";
import { useResource } from "../../app/useResource";
import { request } from "../../services/core";
import { Button, DataTable, DetailDrawer, DrawerFooter, ErrorText, FilterBar, FormField, LoadingIndicator, RoleText, Section, RecordBubble } from "../../components/shared";

import { roleLabel } from "../../services/users";
import { rolesApi } from "../../services/roles";
import { staffApi } from "../../services/staff";
import { T } from "../../app/copy";
import { SettingsFieldBox, SettingsFields } from "./settings-fields";
import { LayoutRow } from "../../app/live-edit/layout-row";
const actions: Record<User["status"], UserAction[]> = {
  pending: ["resend", "revoke"],
  active: ["deactivate"],
  deactivated: ["reactivate"],
  revoked: [],
};
const labels: Record<UserAction, string> = {
  resend: "Resend invite",
  revoke: "Revoke invite",
  deactivate: "Deactivate",
  reactivate: "Reactivate",
};

// Settings › Staff: the Users page's two cards. Both read the same
// "admin-users" list, so an invite shows in Staff access at once.
const adminUsers = () => request(userSchema.array(), "/api/admin/users");
const signInLinkSent = "They already have a sign-in. We sent them a sign-in link.";
const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

// Sends the invite in an Email, Role and Mobile number form and says what went
// out. Shared by Settings › Staff's card and the Staff directory's Invite staff
async function sendInvite(form: HTMLFormElement): Promise<string> {
  const parsed = inviteInputSchema.safeParse(Object.fromEntries(new FormData(form)));
  if (!parsed.success) throw new Error(parsed.error.issues[0].message);
  const sent = await request(userDeliverySchema, "/api/admin/users", "POST", parsed.data);
  form.reset();
  return sent.delivery === "sign_in_link"
    ? signInLinkSent
    : "Invitation email sent. The account activates on first Google sign-in.";
}

function RoleChoice() {
  const roles = useResource(["roles"], rolesApi.list);
  return (
    <Dropdown name="role" defaultValue="staff">
      {(roles.data?.filter((role) => !role.archived).map((role) => role.key) ?? activeRoleKeys()).map((r) => (
        <option key={r} value={r}>
          {roleLabel(r)}
        </option>
      ))}
    </Dropdown>
  );
}

// Staffing › Staff directory's Invite staff: the same invite as
// Settings › Staff, in a drawer.
export function InviteStaffDrawer({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const formId = useId();
  return (
    <DetailDrawer card="md" failed={error} open onClose={onClose} title={<T id="users.invite-drawer.title">Invite staff</T>}
      description={<T id="users.invite-drawer.description">They get an email to sign in with Google. The account activates on first sign-in.</T>}
      footer={<DrawerFooter form={formId} onCancel={onClose} cancelLabel={<T id="users.invite-drawer.close">Close</T>}
        saveLabel={<T id="users.user-list.send-invite">Send invite</T>} saveDisabled={busy} />}>
      <form id={formId} className="settings-form" aria-label="Invite staff"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          setNotice("");
          try {
            setNotice(await sendInvite(event.currentTarget));
            onSent();
          } catch (err) {
            setError(messageOf(err, "Unable to invite user."));
          } finally {
            setBusy(false);
          }
        }}>
        <ErrorText message={error} />
        {notice && <p role="status">{notice}</p>}
        <FormField label={<T id="users.user-list.email">Email</T>}><input name="email" type="email" required maxLength={254} /></FormField>
        <FormField label={<T id="users.user-list.role">Role</T>}><RoleChoice /></FormField>
        <FormField label={<T id="users.user-list.mobile-number">Mobile number</T>}><input name="mobile" type="tel" required maxLength={40} /></FormField>
      </form>
    </DetailDrawer>
  );
}

export function InviteUserCard() {
  const users = useResource(["admin-users"], adminUsers);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Section title={<T id="users.user-list.invite-a-user">Invite a user</T>} collapsible>
      <ErrorText message={error} />
      {notice && <p role="status">{notice}</p>}
      <form
        className="user-invite-form"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          setNotice("");
          try {
            setNotice(await sendInvite(event.currentTarget));
          } catch (err) {
            setError(messageOf(err, "Unable to invite user."));
          } finally {
            setBusy(false);
            users.reload();
          }
        }}
      >
        <SettingsFields cardKey="invite"><SettingsFieldBox id="invite-email"><label>
          <T id="users.user-list.email">Email</T>
          <input name="email" type="email" required maxLength={254} />
        </label></SettingsFieldBox>
        <SettingsFieldBox id="invite-role"><label>
          <T id="users.user-list.role">Role</T>
          <RoleChoice />
        </label></SettingsFieldBox>
        <SettingsFieldBox id="invite-mobile"><label>
          <T id="users.user-list.mobile-number">Mobile number</T>
          <input name="mobile" type="tel" required maxLength={40} />
        </label></SettingsFieldBox></SettingsFields>
        <LayoutRow rowKey="invite.actions"><Button type="submit" disabled={busy}>
          <T id="users.user-list.send-invite">Send invite</T>
        </Button></LayoutRow>
      </form>
    </Section>
  );
}

export function StaffAccessCard() {
  const { actor } = usePermissions();
  const roles = useResource(["roles"], rolesApi.list);
  // One key: after a change the list reloads in place, keeping the
  // current rows on screen until the new ones arrive.
  const resource = useResource(["admin-users"], adminUsers);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editingEmail, setEditingEmail] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState("");
  const change = async (user: User, action: UserAction) => {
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
  const columns: ColumnDef<User, unknown>[] = [
    { accessorKey: "name", header: "Name", cell: ({ row }) => row.original.status === "revoked" ? row.original.name : <RecordBubble kind="person" id={row.original.id}>{row.original.name}</RecordBubble> },
    { accessorKey: "email", header: "Email" },
    // The role is picked in its own column (not your own, not a revoked invite).
    { accessorKey: "role", header: "Role", meta: { csv: (user: User) => roleLabel(user.role) }, cell: ({ row }) => {
      const user = row.original;
      if (user.status === "revoked") return <RoleText role={user.role} />;
      return <Dropdown aria-label={`Role for ${user.name}`} value={user.role} disabled={busy || user.id === actor?.userId}
        onValueChange={async (role) => {
          setBusy(true); setError("");
          try { await staffApi.update(user.id, { role }); resource.reload(); }
          catch (cause) { setError((cause as Error).message); }
          finally { setBusy(false); }
        }}>
        {(roles.data ?? []).filter((role) => !role.archived).map((role) => <option key={role.key} value={role.key}>{role.label}</option>)}
      </Dropdown>;
    } },
    { accessorKey: "mobile", header: "Mobile", cell: ({ row }) => formatPhone(row.original.mobile) },
    { accessorKey: "status", header: "Status", cell: ({ row }) => <RoleText role={row.original.status} id="labels.user-status" /> },
    { id: "actions", header: "", enableSorting: false, cell: ({ row }) => {
      const user = row.original;
      return <span className="settings-actions">
        {actions[user.status].map((action) => <Button key={action} variant="outline" disabled={busy} onClick={() => void change(user, action)}>{labels[action]}</Button>)}
        {user.status !== "revoked" && <Button variant="outline" disabled={busy} onClick={() => { setEditingEmail(user.id); setEmailDraft(user.email); }}><T id="users.user-list.change-email">Change primary email</T></Button>}
        {editingEmail === user.id && <form onSubmit={async (event) => {
          event.preventDefault(); setBusy(true); setError(""); setNotice("");
          try { await request(userSchema, `/api/admin/users/${user.id}/email`, "PUT", { email: emailDraft }); setEditingEmail(null); setNotice("Contact email changed. The user's Google sign-in stays linked, and they were notified."); resource.reload(); }
          catch (cause) { setError((cause as Error).message); }
          finally { setBusy(false); }
        }}><input aria-label="Primary contact email" type="email" required maxLength={254} value={emailDraft} onChange={(event) => setEmailDraft(event.target.value)} />
          <Button type="submit" disabled={busy}><T id="users.user-list.save-email">Save email</T></Button>
          <Button type="button" variant="outline" onClick={() => setEditingEmail(null)}><T id="users.user-list.cancel-email">Cancel</T></Button></form>}
      </span>;
    } },
  ];
  return (
      <Section title={<T id="users.user-list.staff-access">Staff access</T>} collapsible>
        <ErrorText message={error} />
        {notice && <p role="status">{notice}</p>}
        {resource.error && <p role="alert"><T id="users.user-list.unable-to-load-users">Unable to load users.</T></p>}
        {!resource.data && !resource.error && (
          <LoadingIndicator compact label={<T id="users.user-list.loading-users">Loading users…</T>} />
        )}
        {/* one searchable table (Search above eight people), each
            row with its role and actions. */}
        {resource.data && resource.data.length > 0 && <><FilterBar table="settings.staff-access">{null}</FilterBar>
          <DataTable copyKey="settings.staff-access" data={resource.data} columns={columns} stickyFirstColumn
            label={<T id="users.user-list.staff-access">Staff access</T>} /></>}
        {resource.data?.length === 0 && <p><T id="users.user-list.no-users-yet">No users yet.</T></p>}
      </Section>
  );
}
