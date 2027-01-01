import { useEffect, useState } from "react";
import {
  fieldRecordTypeLabels,
  fieldRecordTypes,
  recordTypeFields,
  type FieldAvailability,
  type FieldRecordType,
} from "../../../shared/field-availability";
import { isAdminRole } from "../../../shared/access";
import { fieldRegistry } from "../../../shared/fields";
import { T } from "../../app/copy";
import { LayoutItem, LayoutRow } from "../../app/live-edit/layout-row";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { RoundCheck } from "../../components/ui/round-check";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { fieldAvailabilityApi } from "../../services/field-availability";

// Company settings › Setup › Events › Fields (Admin only; a card): a
// Lead | Event | Client switch picks the record type (Lead has the inquiry,
// contact, source and budget fields, Event the event's own), then an Available
// toggle per field. An unavailable field isn't
// offered in live edit's pickers and doesn't show in that type's field boxes,
// tables and cards, or have an Edit input; its stored data is kept. Required
// fields stay available. Changes to every type are one draft until Save, so
// switching type keeps them; the save is audit-logged and applies for everyone.
export function FieldsCard() {
  const { actor } = usePermissions();
  const stored = useResource(["settings", "fields"], fieldAvailabilityApi.get);
  const [draft, setDraft] = useState<FieldAvailability | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [type, setType] = useState<FieldRecordType>(fieldRecordTypes[0]);
  useEffect(() => {
    if (stored.data && draft === null) setDraft(stored.data);
  }, [stored.data, draft]);
  if (!isAdminRole(actor?.role))
    return <p role="alert"><T id="settings-fields.page.no-access">Only an Admin can choose which fields are available.</T></p>;
  const toggle = (type: FieldRecordType, key: string, available: boolean) => {
    setSaved(false);
    setDraft((current) => {
      if (!current) return current;
      const list = current[type].filter((each) => each !== key);
      return { ...current, [type]: available ? list : [...list, key].sort() };
    });
  };
  const dirty = Boolean(draft && stored.data && JSON.stringify(draft) !== JSON.stringify(stored.data));
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError("");
    try {
      const next = await fieldAvailabilityApi.save(draft);
      setDraft(next);
      stored.reload();
      setSaved(true);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Section title={<T id="settings-fields.page.title">Fields</T>} collapsible>
      <LayoutRow rowKey="fields.hint"><p className="settings-hint"><T id="settings-fields.page.subtitle">Choose which fields each record type offers in layouts, tables, cards and Edit mode. Stored values are kept.</T></p></LayoutRow>
      <LayoutRow rowKey="fields.switch"><LayoutItem id="settings.fields.record-type" name="Record Type"><SegmentedControl label="Record Type" value={type} onChange={setType}
        options={fieldRecordTypes.map((value) => ({ value, label: fieldRecordTypeLabels[value] }))} /></LayoutItem></LayoutRow>
      <ErrorText message={stored.error || error} />
      {!draft ? <LoadingSkeleton /> : (
        <div className="table-card"><div className="table-scroll"><table aria-label={`${fieldRecordTypeLabels[type]} Fields`}>
          <thead><tr>
            <th><T id="settings-fields.table.column.field">Field</T></th>
            <th><T id="settings-fields.table.column.available">Available</T></th>
          </tr></thead>
          <tbody>
            {recordTypeFields(type, fieldRegistry).map((field) => {
              const available = !draft[type].includes(field.key);
              return (
                <tr key={field.key}>
                  <td>{field.label}</td>
                  <td>
                    <label className="task-check">
                      <RoundCheck
                        checked={available}
                        disabled={Boolean(field.required)}
                        aria-label={`${field.label} Available`}
                        onChange={(event) => toggle(type, field.key, event.target.checked)}
                      />
                      {field.required && <small className="muted"><T id="settings-fields.table.required">Required: always available</T></small>}
                    </label>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div></div>
      )}
      <div className="form-actions">
        {saved && !dirty && <span role="status"><T id="settings-fields.page.saved">Saved.</T></span>}
        <LayoutRow rowKey="fields.actions"><Button variant="outline" disabled={!dirty || saving} onClick={() => { setDraft(stored.data ?? null); setError(""); }}>
          <T id="settings-fields.page.discard">Discard</T>
        </Button>
        <Button shortcut="save" disabled={!dirty || saving} onClick={() => void save()}>
          <T id="settings-fields.page.save">Save</T>
        </Button>
        </LayoutRow>
      </div>
    </Section>
  );
}
