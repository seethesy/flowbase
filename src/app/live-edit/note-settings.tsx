import { activeRoleKeys, isAdminRole, roleLabelOf } from "../../../shared/access";
import { RoundCheck } from "../../components/ui/round-check";
import { mayChangeNoteAccess } from "../../../shared/notes";
import { usePermissions } from "../permissions";

// A Note's notes doc settings in live edit: its title and Who can
// edit. A new Note starts with Admin, Technical and Sales Manager ticked
// (null means every role); Admin can always edit. An older Note
// with no setting is Admin only. Only an Admin changes Who can
// edit; anyone else sees it read-only (the Worker ignores their change).
export function NoteSettings({
  name,
  title,
  editRoles,
  onChange,
}: {
  name: string;
  title: string | undefined;
  editRoles: string[] | null | undefined;
  onChange: (change: { noteTitle?: string; editRoles?: string[] | null }) => void;
}) {
  const { actor } = usePermissions();
  const locked = !actor || !mayChangeNoteAccess(actor);
  const roles = activeRoleKeys();
  const chosen = editRoles === null ? roles : (editRoles ?? ["admin"]);
  const toggle = (role: string, on: boolean) => {
    const next = roles.filter((each) => isAdminRole(each) || (each === role ? on : chosen.includes(each)));
    onChange({ editRoles: next.length === roles.length ? null : next });
  };
  return (
    <div className="layout-note-settings">
      <label className="form-field">
        <span>Note title</span>
        <input aria-label={`${name} title`} value={title ?? ""} maxLength={200} placeholder="Note" onChange={(event) => onChange({ noteTitle: event.target.value })} />
      </label>
      <fieldset className="layout-note-roles">
        <legend>Who can edit</legend>
        {locked && <p className="muted">Only an Admin can change who can edit.</p>}
        {roles.map((role) => (
          <label key={role} className="task-check">
            <RoundCheck
              checked={isAdminRole(role) || chosen.includes(role)}
              disabled={locked || isAdminRole(role)}
              onChange={(event) => toggle(role, event.target.checked)}
            />
            {roleLabelOf(role)}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
