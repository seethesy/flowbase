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
import { SettingsFoot } from "./settings-form";
import { useSaveState } from "./tabs/common";

// Company settings › Setup › Events › Fields (Admin only; a card): a
// Lead | Event | Client switch picks the record type (Lead has the inquiry,
// contact, source and budget fields, Event the event's own), then a check per
// field. An unavailable field isn't offered in live edit's pickers and doesn't
// show in that type's field boxes, tables and cards, or have an Edit input; its
// stored data is kept. Required fields stay available. Changes to every type
// are one draft until Save, so switching type keeps them; the save is
// audit-logged and applies for everyone.
export function FieldsCard() {
  const { actor } = usePermissions();
  const stored = useResource(["settings", "fields"], fieldAvailabilityApi.get);
  const [draft, setDraft] = useState<FieldAvailability | null>(null);
  const [type, setType] = useState<FieldRecordType>(fieldRecordTypes[0]);
  const save = useSaveState();
  useEffect(() => {
    if (stored.data && draft === null) setDraft(stored.data);
  }, [stored.data, draft]);
  if (!isAdminRole(actor?.role))
    return <p role="alert"><T id="settings-fields.page.no-access">Only an Admin can choose which fields are available.</T></p>;
  const toggle = (type: FieldRecordType, key: string, available: boolean) =>
    setDraft((current) => {
      if (!current) return current;
      const list = current[type].filter((each) => each !== key);
      return { ...current, [type]: available ? list : [...list, key].sort() };
    });
  const dirty = Boolean(draft && stored.data && JSON.stringify(draft) !== JSON.stringify(stored.data));
  const submit = () => draft && void save.run(async () => {
    setDraft(await fieldAvailabilityApi.save(draft));
    stored.reload();
  }, "Fields saved.");
  return (
    <Section title={<T id="settings-fields.page.title">Fields</T>} collapsible
      hint={<T id="settings-fields.page.subtitle">Choose which fields each record type offers in layouts, tables, cards and Edit mode. Stored values are kept.</T>}>
      <div className="settings-card-form">
        <LayoutRow rowKey="fields.switch"><LayoutItem id="settings.fields.record-type" name="Record Type"><SegmentedControl label="Record Type" value={type} onChange={setType}
          options={fieldRecordTypes.map((value) => ({ value, label: fieldRecordTypeLabels[value] }))} /></LayoutItem></LayoutRow>
        <ErrorText message={stored.error} />
        {!draft ? <LoadingSkeleton /> : (
          <div role="group" aria-label={`${fieldRecordTypeLabels[type]} Fields`} className="settings-checks settings-checks--grid">
            {recordTypeFields(type, fieldRegistry).map((field) => (
              <label key={field.key}>
                <RoundCheck checked={!draft[type].includes(field.key)} disabled={Boolean(field.required)} aria-label={`${field.label} Available`}
                  onChange={(event) => toggle(type, field.key, event.target.checked)} />
                {field.label}
                {field.required && <small className="settings-checks__note"><T id="settings-fields.table.required">Always on</T></small>}
              </label>
            ))}
          </div>
        )}
        <SettingsFoot save={save} dirty={dirty}>
          <LayoutRow rowKey="fields.actions"><Button variant="outline" disabled={!dirty || save.busy} onClick={() => { setDraft(stored.data ?? null); save.fail(""); }}>
            <T id="settings-fields.page.discard">Discard</T>
          </Button>
          <Button shortcut="save" aria-label="Save Fields" disabled={!dirty || save.busy} onClick={submit}>
            <T id="settings-fields.page.save">Save</T>
          </Button>
          </LayoutRow>
        </SettingsFoot>
      </div>
    </Section>
  );
}
