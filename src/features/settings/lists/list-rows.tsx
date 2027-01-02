import { useId, useState, type ReactNode } from "react";
import { Archive, ArchiveRestore, ChevronRight, Pencil, Trash2, type LucideIcon } from "lucide-react";
import { Plural, T, useCopy } from "../../../app/copy";
import { usePageLayoutContext } from "../../../app/live-edit/layout-context";
import { LayoutItem, LayoutRow } from "../../../app/live-edit/layout-row";
import { Button, confirmDialog } from "../../../components/shared";

// What every list on Company settings › Setup › Lists shares, the skills included: a
// row's icon buttons, its rename form and the Archived section.

type RowButtonProps = { name: string; disabled?: boolean; onClick: () => void };

function RowButton({ label, icon: Icon, danger, ...rest }: Omit<RowButtonProps, "name"> & { label: string; icon: LucideIcon; danger?: boolean }) {
  return (
    <Button type="button" variant={danger ? "destructive-ghost" : "ghost"} size="icon" ownSound={danger} aria-label={label} title={label} {...rest}>
      <Icon size={16} aria-hidden="true" />
    </Button>
  );
}
export function RenameButton({ name, ...rest }: RowButtonProps) {
  return <RowButton label={useCopy("settings.list-rows.rename", "Rename {name}", { name })} icon={Pencil} {...rest} />;
}
export function ArchiveButton({ name, ...rest }: RowButtonProps) {
  return <RowButton label={useCopy("settings.list-rows.archive", "Archive {name}", { name })} icon={Archive} {...rest} />;
}
export function RestoreButton({ name, ...rest }: RowButtonProps) {
  return <RowButton label={useCopy("settings.list-rows.restore", "Restore {name}", { name })} icon={ArchiveRestore} {...rest} />;
}
// Asks first, then deletes for good. The confirm plays the delete sound.
export function DeleteButton({ name, body, onClick, ...rest }: RowButtonProps & { body: ReactNode }) {
  const label = useCopy("settings.list-rows.delete", "Delete {name}", { name });
  return <RowButton label={label} icon={Trash2} danger {...rest} onClick={() => void confirmDialog({
    title: <T id="settings.list-rows.delete-title" values={{ name }}>{"Delete {name} for good?"}</T>,
    body,
    confirmLabel: <T id="settings.list-rows.delete-yes">Delete</T>,
    tone: "danger",
  }).then((ok) => ok && onClick())} />;
}

// Renames a row in place: the name as a text box with Save and Cancel.
export function RenameForm({ name, busy, onSave, onCancel, children }: {
  name: string;
  busy: boolean;
  onSave: (name: string) => void;
  onCancel: () => void;
  // Another choice saved with the name (a skill's category).
  children?: ReactNode;
}) {
  const [draft, setDraft] = useState(name);
  return (
    <form className="settings-inline list-row__form" onSubmit={(event) => {
      event.preventDefault();
      onSave(draft);
    }}>
      <input aria-label={`New Name for ${name}`} value={draft} maxLength={100} autoFocus onChange={(event) => setDraft(event.target.value)} />
      {children}
      <Button shortcut="save" type="submit" disabled={busy}><T id="settings.list-settings.save">Save</T></Button>
      <Button type="button" variant="outline" shortcut="cancel-editing" data-drops="" onClick={onCancel}><T id="settings.list-settings.cancel">Cancel</T></Button>
    </form>
  );
}

// The values hidden from new records, folded away until opened, with Delete All
// in the heading. It stands open while the live editor is, so its buttons can
// be selected there.
export function ArchivedSection({ count, busy, deleteAllBody, onDeleteAll, children }: {
  count: number;
  busy: boolean;
  deleteAllBody: ReactNode;
  onDeleteAll: () => void;
  children: ReactNode;
}) {
  const editing = Boolean(usePageLayoutContext()?.editing);
  const [opened, setOpened] = useState(false);
  const id = useId();
  const open = opened || editing;
  if (!count) return null;
  return (
    <section className="list-archived" aria-labelledby={`${id}-title`}>
      <div className="list-archived__head">
        <button type="button" className="list-toggle" aria-expanded={open} aria-controls={`${id}-rows`} onClick={() => setOpened(!opened)}>
          <ChevronRight size={16} aria-hidden="true" />
          <strong id={`${id}-title`}><T id="settings.list-rows.archived">Archived</T></strong>{" "}
          <span className="list-archived__count"><T id="settings.list-rows.archived-count" values={{ count }}>{"{count} hidden from new records"}</T></span>
        </button>
        <LayoutRow rowKey="lists.archived-head">
          <Button type="button" variant="destructive-outline" ownSound disabled={busy} onClick={() => void confirmDialog({
            title: <Plural id="settings.list-rows.delete-all-title" count={count}
              one="Delete the archived value for good?" other="Delete all {count} archived values for good?" />,
            body: deleteAllBody,
            confirmLabel: <T id="settings.list-rows.delete-all-yes">Delete All</T>,
            tone: "danger",
          }).then((ok) => ok && onDeleteAll())}>
            <Trash2 size={14} aria-hidden="true" /><T id="settings.list-rows.delete-all">Delete All</T>
          </Button>
        </LayoutRow>
      </div>
      <ul id={`${id}-rows`} className="list-rows" hidden={!open}>{open && children}</ul>
    </section>
  );
}

// One archived value: its name struck through, Restore and Delete.
export function ArchivedRow({ name, note, busy, deleteBody, onRestore, onDelete }: {
  name: string;
  note?: ReactNode;
  busy: boolean;
  deleteBody: ReactNode;
  onRestore: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="list-row">
      <span className="list-row__name"><s>{name}</s>{note}</span>
      <span className="list-row__actions"><LayoutRow rowKey="lists.archived-row">
        <LayoutItem id="settings.list-settings.restore" name="Restore"><RestoreButton name={name} disabled={busy} onClick={onRestore} /></LayoutItem>
        <LayoutItem id="settings.list-settings.delete" name="Delete"><DeleteButton name={name} body={deleteBody} disabled={busy} onClick={onDelete} /></LayoutItem>
      </LayoutRow></span>
    </li>
  );
}
