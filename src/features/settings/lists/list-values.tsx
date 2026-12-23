import { useState } from "react";
import { ArrowDown, ArrowUp, List, Lock } from "lucide-react";
import { listLabels, type ListKey, type ListValue } from "../../../../shared/settings";
import { T, useCopy } from "../../../app/copy";
import { LayoutRow } from "../../../app/live-edit/layout-row";
import { Button, EmptyState, HintTip } from "../../../components/shared";
import { settingsApi, useBusinessSettings } from "../../../services/settings";
import { PositionSkillsPicker } from "../skills-settings";
import { SaveMessages, useSaveState } from "../tabs/common";

// One list's values: rename, reorder, archive, restore and add.
export function ListValues({ listKey: key }: { listKey: ListKey }) {
  const newValuePlaceholder = useCopy("settings.list-settings.new-value.placeholder", "New value");
  const settings = useBusinessSettings();
  const [label, setLabel] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);
  const save = useSaveState();
  const values = settings.lists[key] ?? [];
  const active = values.filter((value) => !value.archived);
  const archived = values.filter((value) => value.archived);
  // A built-in value (Event types' Internal) stays last, with no rename,
  // archive or move.
  const movable = active.filter((value) => !value.builtIn);
  const builtIn = active.filter((value) => value.builtIn);
  const move = (value: ListValue, by: -1 | 1) => {
    const ids = movable.map((item) => item.id);
    const from = ids.indexOf(value.id);
    const to = from + by;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    void save.run(
      () => settingsApi.order(key, [...ids, ...builtIn.map((item) => item.id), ...archived.map((item) => item.id)]),
      "Order saved.",
    );
  };
  return (
    <>
      <SaveMessages error={save.error} notice={save.notice} />
      <ul className="settings-list" aria-label={listLabels[key]}>
        {movable.map((value, index) => (
          <li key={value.id}>
            {renaming?.id === value.id ? (
              <form
                className="settings-inline"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save
                    .run(() => settingsApi.renameValue(value.id, renaming.label), "Renamed.")
                    .then((ok) => ok && setRenaming(null));
                }}
              >
                <input
                  aria-label={`New name for ${value.label}`}
                  value={renaming.label}
                  maxLength={100}
                  autoFocus
                  onChange={(e) => setRenaming({ id: value.id, label: e.target.value })}
                />
                <Button type="submit" disabled={save.busy}>
                  <T id="settings.list-settings.save">Save</T>
                </Button>
                <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                  <T id="settings.list-settings.cancel">Cancel</T>
                </Button>
              </form>
            ) : (
              <>
                <span>{value.label}</span>
                <span className="settings-actions"><LayoutRow rowKey="lists.value-actions">
                  {key === "staff_position" && <PositionSkillsPicker positionId={value.id} positionLabel={value.label} />}
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={`Move ${value.label} up`}
                    disabled={save.busy || index === 0}
                    onClick={() => move(value, -1)}
                  >
                    <ArrowUp size={14} />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={`Move ${value.label} down`}
                    disabled={save.busy || index === movable.length - 1}
                    onClick={() => move(value, 1)}
                  >
                    <ArrowDown size={14} />
                  </Button>
                  <Button
                    variant="outline"
                    disabled={save.busy}
                    onClick={() => setRenaming({ id: value.id, label: value.label })}
                  >
                    <T id="settings.list-settings.rename">Rename</T>
                  </Button>
                  <Button
                    variant="outline"
                    disabled={save.busy}
                    onClick={() =>
                      void save.run(
                        () => settingsApi.setArchived(value.id, true),
                        `${value.label} archived.`,
                      )
                    }
                  >
                    <T id="settings.list-settings.archive">Archive</T>
                  </Button>
                </LayoutRow></span>
              </>
            )}
          </li>
        ))}
        {builtIn.map((value) => (
          <li key={value.id} className="settings-list__built-in">
            <span className="settings-built-in">
              <Lock size={14} aria-hidden="true" />
              <span>{value.label}</span>
              <HintTip field={value.label}><T id="settings.list-settings.built-in-hint">Built in. Choosing it makes an event internal.</T></HintTip>
            </span>
          </li>
        ))}
      </ul>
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
      {archived.length > 0 && (
        <details className="settings-archived">
          <summary><T id="settings.list-settings.archived" values={{ archivedCount: archived.length }}>{"Archived ({archivedCount})"}</T></summary>
          <ul className="settings-list">
            {archived.map((value) => (
              <li key={value.id}>
                {/* Restore is one item on every archived row. */}
                <LayoutRow rowKey="lists.archived-row">
                <span>{value.label}</span>
                <Button
                  variant="outline"
                  disabled={save.busy}
                  onClick={() =>
                    void save.run(
                      () => settingsApi.setArchived(value.id, false),
                      `${value.label} restored.`,
                    )
                  }
                >
                  <T id="settings.list-settings.restore">Restore</T>
                </Button>
                </LayoutRow>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
