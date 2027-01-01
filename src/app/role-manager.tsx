import { useState } from "react";
import { Plus } from "lucide-react";
import { activeRoleKeys, isAdminRole, mayGiveRole, setRoles, type RoleInfo } from "../../shared/access";
import { copyRoleCardVisibility, roleKeyFromLabel } from "../../shared/role-manager";
import { Button, DetailDrawer, ErrorText, LoadingSkeleton, Section } from "../components/shared";
import { Dropdown } from "../components/ui/Dropdown";
import { T, Plural } from "./copy";
import { usePermissions } from "./permissions";
import { useResource } from "./useResource";
import { rolesApi } from "../services/roles";
import { roleLabel } from "../services/users";
import { layoutApi } from "../services/layout";
import { DASHBOARD_PAGE_KEY } from "../../shared/role-permissions";
import { layoutQueryKey } from "./copy";
import { queryClient } from "./queryClient";
import { LayoutRow } from "./live-edit/layout-row";

type DialogState = { action: "add" | "rename" | "remove"; role?: RoleInfo };

export function RoleManager({ onChanged }: { onChanged: () => void }) {
  const { actor } = usePermissions();
  const roles = useResource(["roles"], rolesApi.list);
  const holders = useResource(["role-holders"], rolesApi.holders);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [name, setName] = useState("");
  const [basedOn, setBasedOn] = useState<RoleInfo["basedOn"]>("staff");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const open = (action: DialogState["action"], role?: RoleInfo) => {
    setDialog({ action, role });
    setName(role?.label ?? "");
    setBasedOn("staff");
    setTarget("");
    setError("");
  };
  const refresh = async () => {
    const next = await roles.refresh();
    if (next) setRoles(next);
    holders.reload();
    onChanged();
    window.dispatchEvent(new Event("flowbase:policy-changed"));
  };
  const submit = async () => {
    if (!dialog) return;
    setBusy(true);
    setError("");
    try {
      if (dialog.action === "add") {
        const label = name.trim();
        if (!label) throw new Error("Enter a role name.");
        const key = roleKeyFromLabel(label, (roles.data ?? []).map((role) => role.key));
        await rolesApi.create({ key, label, basedOn });
        const layout = await layoutApi.get(DASHBOARD_PAGE_KEY);
        if (layout?.layout) {
          await layoutApi.save(DASHBOARD_PAGE_KEY, copyRoleCardVisibility(layout.layout, basedOn, key));
          await queryClient.invalidateQueries({ queryKey: layoutQueryKey(DASHBOARD_PAGE_KEY) });
        }
      } else if (dialog.action === "rename" && dialog.role) {
        await rolesApi.rename(dialog.role.key, name.trim());
      } else if (dialog.action === "remove" && dialog.role) {
        const count = (holders.data ?? []).filter((person) => person.role === dialog.role!.key).length;
        if (count && !target) throw new Error("Choose the role people will move to.");
        if (count) await rolesApi.reassignAndArchive(dialog.role.key, target);
        else await rolesApi.archive(dialog.role.key);
      }
      setDialog(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save the role.");
    } finally {
      setBusy(false);
    }
  };

  return <Section title={<T id="roles.manager.title">Roles</T>} collapsible>
    <LayoutRow rowKey="roles.hint"><p className="muted"><T id="roles.manager.description">Add roles based on a built-in role, then adjust their permissions below.</T></p></LayoutRow>
    <LayoutRow rowKey="roles.actions"><Button onClick={() => open("add")}><Plus size={14} aria-hidden="true" /> <T id="roles.manager.add">Add Role</T></Button></LayoutRow>
    <ErrorText message={roles.error || holders.error} />
    {!roles.data || !holders.data ? <LoadingSkeleton /> : <div className="table-scroll"><table className="perm-grid" aria-label="Roles">
      <thead><tr>
        <th><T id="roles.manager.column-role">Role</T></th>
        <th><T id="roles.manager.column-based-on">Based on</T></th>
        <th><T id="roles.manager.column-users">Users</T></th>
        <th><T id="roles.manager.column-actions">Actions</T></th>
      </tr></thead>
      <tbody>{roles.data.filter((role) => !role.archived).map((role) => <tr key={role.key}>
        <td>{role.label} {role.builtIn && <span className="badge neutral"><T id="roles.manager.built-in">Built-In</T></span>}</td>
        <td>{roleLabel(role.builtIn ? role.key : role.basedOn)}</td>
        <td><Plural id="roles.manager.user-count" count={(holders.data ?? []).filter((person) => person.role === role.key).length}
          one="{count} user" other="{count} users" /></td>
        <td>{!isAdminRole(role.key) && <div className="role-manager-actions">
          <Button variant="outline" onClick={() => open("rename", role)}><T id="roles.manager.rename">Rename</T></Button>
          <Button variant="outline" onClick={() => open("remove", role)}><T id="roles.manager.remove">Remove</T></Button>
        </div>}</td>
      </tr>)}</tbody>
    </table></div>}
    {dialog && <DetailDrawer card="md" failed={error} open onClose={() => setDialog(null)}
      title={dialog.action === "add" ? <T id="roles.manager.add-title">Add Role</T>
        : dialog.action === "rename" ? <T id="roles.manager.rename-title">Rename Role</T>
          : <T id="roles.manager.remove-title">Remove Role</T>}
      description={<T id="roles.manager.dialog-description">Changes to roles apply on the next request.</T>}>
      <ErrorText message={error} />
      {dialog.action === "remove" ? <>
        <p><T id="roles.manager.remove-confirm" values={{ role: dialog.role?.label ?? "" }}>{"Remove {role}?"}</T></p>
        {(() => {
          const people = (holders.data ?? []).filter((person) => person.role === dialog.role?.key);
          return people.length ? <>
            <p><T id="roles.manager.move-first">These people must move to another role first:</T></p>
            <ul>{people.map((person) => <li key={person.id}>{person.name}</li>)}</ul>
            <label><T id="roles.manager.move-to">Move to</T>
              <Dropdown aria-label="Move to Role" value={target} onValueChange={setTarget}>
                <option value="">Choose a role</option>
                {activeRoleKeys().filter((key) => key !== dialog.role?.key && mayGiveRole(actor?.role, key)).map((key) =>
                  <option key={key} value={key}>{roleLabel(key)}</option>)}
              </Dropdown>
            </label>
          </> : null;
        })()}
      </> : <>
        <label><T id="roles.manager.name">Name</T>
          <input autoFocus required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        {dialog.action === "add" && <label><T id="roles.manager.based-on">Based on</T>
          <Dropdown aria-label="Based on" value={basedOn} onValueChange={(value) => setBasedOn(value as RoleInfo["basedOn"])}>
            {(roles.data ?? []).filter((role) => role.builtIn && !isAdminRole(role.key) && !role.archived)
              .map((role) => <option key={role.key} value={role.key}>{role.label}</option>)}
          </Dropdown>
        </label>}
      </>}
      <div className="form-actions">
        <Button variant="outline" onClick={() => setDialog(null)}><T id="roles.manager.cancel">Cancel</T></Button>
        <Button shortcut="save" disabled={busy} onClick={() => void submit()}>
          {dialog.action === "remove" ? (holders.data ?? []).some((person) => person.role === dialog.role?.key)
            ? <T id="roles.manager.confirm-remove">Move and Remove</T>
            : <T id="roles.manager.confirm-remove-empty">Remove Role</T>
            : <T id="roles.manager.save">Save Role</T>}
        </Button>
      </div>
    </DetailDrawer>}
  </Section>;
}

// Roles no longer in use; Restore puts one back with the access it had.
export function ArchivedRoles({ onChanged }: { onChanged: () => void }) {
  const roles = useResource(["roles"], rolesApi.list);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const archived = (roles.data ?? []).filter((role) => role.archived);
  const restore = async (key: string) => {
    setBusy(key);
    setError("");
    try {
      await rolesApi.restore(key);
      const next = await roles.refresh();
      if (next) setRoles(next);
      onChanged();
      window.dispatchEvent(new Event("flowbase:policy-changed"));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  };
  return <Section title={<T id="archived.roles.title">Archived Roles</T>} collapsible>
    <ErrorText message={error || roles.error} />
    {archived.length === 0
      ? <p className="muted"><T id="archived.roles.empty">No archived roles.</T></p>
      : <ul className="settings-list">{archived.map((role) => <li key={role.key}>
        <span>{role.label} <small className="muted"><T id="archived.roles.based-on" values={{ role: roleLabel(role.basedOn) }}>{"Based on {role}"}</T></small></span>
        <Button variant="outline" disabled={busy === role.key} onClick={() => void restore(role.key)}><T id="archived.roles.restore">Restore Role</T></Button>
      </li>)}</ul>}
  </Section>;
}
