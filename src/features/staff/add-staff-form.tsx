import { useState } from "react";
import type { StaffMember } from "../../../shared/staff";
import { T } from "../../app/copy";
import { AddField, created, FormDrawer, MissingBanner, OptionalGroup, RequiredGroup, RequiredStatus, useRequiredFields } from "../../components/shared";
import { staffApi } from "../../services/staff";
import { ListCheckboxes } from "../common/list-fields";

// Adds a staff member who has no account: no invite and no sign-in; their Role
// stays blank and they get no notifications. An add form: Name in the Required
// box, Phone Number and Positions optional.
export function AddStaffForm({ onClose, onSaved }: { onClose: () => void; onSaved: (member: StaffMember) => void }) {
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
      return created({
        lead: <T id="staff.add-staff-form.staff-created">Staff member created</T>,
        name: member.name,
        href: `/staff/${member.id}`,
        id: member.id,
        done: () => onSaved(member),
      });
    }
    catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  };
  return (
    <FormDrawer add onClose={onClose}
      title={<T id="staff.add-staff-form.title">Create Staff</T>}
      titleHint={<T id="staff.add-staff-form.no-invite-no-sign-in">No invite is sent and they can't sign in. They can be scheduled on shifts and never get notifications.</T>}
      onSubmit={save} error={error} saving={saving}
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="staff.add-staff-form.create">Create Staff</T>}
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
        <AddField label={<T id="staff.add-staff-form.phone-number">Phone Number</T>} htmlFor="new-staff-mobile">
          <input id="new-staff-mobile" type="tel" value={mobile} maxLength={40} onChange={(event) => setMobile(event.target.value)} />
        </AddField>
        <ListCheckboxes list="staff_position" legend={<T id="staff.add-staff-form.positions">Positions</T>} values={positions} onChange={setPositions} />
      </OptionalGroup>
    </FormDrawer>
  );
}
