import { useState } from "react";
import { List, Lock } from "lucide-react";
import { listLabels, type ListKey } from "../../../../shared/settings";
import { T, useCopy } from "../../../app/copy";
import { LayoutItem, LayoutRow } from "../../../app/live-edit/layout-row";
import { Button, EmptyState, HintTip } from "../../../components/shared";
import { ReorderList } from "../../../components/shared/reorder-list";
import { settingsApi, useBusinessSettings } from "../../../services/settings";
import { PositionSkillsPicker } from "../skills-settings";
import { SaveMessages, useSaveState } from "../tabs/common";
import { ArchiveButton, ArchivedRow, ArchivedSection, RenameButton, RenameForm } from "./list-rows";
import "./lists.css";

// One list's values: put in order by their handles, renamed, archived and added
// to. An archived value is restored, or deleted for good.
export function ListValues({ listKey: key }: { listKey: ListKey }) {
  const newValuePlaceholder = useCopy("settings.list-settings.new-value.placeholder", "New Value");
  const settings = useBusinessSettings();
  const [label, setLabel] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const save = useSaveState();
  const values = (settings.lists[key] ?? []).map((value) => ({ ...value, name: value.label }));
  const active = values.filter((value) => !value.archived);
  const archived = values.filter((value) => value.archived);
  // A built-in value (Event types' Internal) stays last, with no handle,
  // rename or archive.
  const movable = active.filter((value) => !value.builtIn);
  const builtIn = active.filter((value) => value.builtIn);
  return (
    <>
      <SaveMessages error={save.error} notice={save.notice} />
      <ReorderList rows={movable} label={listLabels[key]} className="list-rows"
        onReorder={(ids) => save.run(
          () => settingsApi.order(key, [...ids, ...builtIn.map((item) => item.id), ...archived.map((item) => item.id)]),
          "Order saved.",
        )}
        footer={builtIn.map((value) => (
          <li key={value.id} className="list-row list-row--built-in">
            <Lock size={14} aria-hidden="true" />
            <span className="list-row__name">
              {value.label}
              <HintTip field={value.label}><T id="settings.list-settings.built-in-hint">Built in. Choosing it makes an event internal.</T></HintTip>
            </span>
          </li>
        ))}>
        {(value, handle) => (
          <div className="list-row">
            {renaming === value.id ? (
              <RenameForm name={value.label} busy={save.busy} onCancel={() => setRenaming(null)}
                onSave={(next) => void save.run(() => settingsApi.renameValue(value.id, next), "Renamed.").then((ok) => ok && setRenaming(null))} />
            ) : (
              <>
                {handle}
                <span className="list-row__name">{value.label}</span>
                <span className="list-row__actions"><LayoutRow rowKey="lists.value-actions">
                  {key === "staff_position" && <PositionSkillsPicker positionId={value.id} positionLabel={value.label} />}
                  <LayoutItem id="settings.list-settings.rename" name="Rename">
                    <RenameButton name={value.label} disabled={save.busy} onClick={() => setRenaming(value.id)} />
                  </LayoutItem>
                  <LayoutItem id="settings.list-settings.archive" name="Archive">
                    <ArchiveButton name={value.label} disabled={save.busy}
                      onClick={() => void save.run(() => settingsApi.setArchived(value.id, true), `${value.label} archived.`)} />
                  </LayoutItem>
                </LayoutRow></span>
              </>
            )}
          </div>
        )}
      </ReorderList>
      {!active.length && <EmptyState compact icon={List} title={<T id="settings.list-settings.no-values-yet">No values yet.</T>} />}
      <form
        className="settings-inline"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!label.trim()) return save.fail("Enter a value.");
          void save
            .run(() => settingsApi.addValue(key, label.trim()), `${label.trim()} added.`)
            .then((ok) => ok && setLabel(""));
        }}
      >
        <LayoutRow rowKey="lists.add"><input
          aria-label={`Add to ${listLabels[key]}`}
          placeholder={newValuePlaceholder} data-copy-id="settings.list-settings.new-value.placeholder"
          value={label}
          maxLength={100}
          onChange={(e) => setLabel(e.target.value)}
        />
        <Button type="submit" disabled={save.busy}>
          <T id="settings.list-settings.add">Add</T>
        </Button></LayoutRow>
      </form>
      <ArchivedSection count={archived.length} busy={save.busy}
        deleteAllBody={<T id="settings.list-values.delete-all-body">Records that already use them keep the text. This cannot be undone.</T>}
        onDeleteAll={() => void save.run(() => settingsApi.deleteArchived(key), "Archived values deleted.")}>
        {archived.map((value) => (
          <ArchivedRow key={value.id} name={value.label} busy={save.busy}
            deleteBody={<T id="settings.list-values.delete-body">Records that already use it keep the text. This cannot be undone.</T>}
            onRestore={() => void save.run(() => settingsApi.setArchived(value.id, false), `${value.label} restored.`)}
            onDelete={() => void save.run(() => settingsApi.deleteValue(value.id), `${value.label} deleted.`)} />
        ))}
      </ArchivedSection>
    </>
  );
}
