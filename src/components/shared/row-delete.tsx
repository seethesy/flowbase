import { useState } from "react";
import { Trash2 } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { ConfirmationDialog, useTableRemove, useTableRowId } from ".";
import { Button } from "../ui/button";

// The Delete column: a trash button that asks first, then deletes
// the row through its table's own delete (archive, restorable from Company settings ›
// Archived, with the same Undo toast and skipped reasons as the selection bar).
// It never opens the row. The delete itself plays the delete sound, so neither
// press plays Pop.
export function RowDeleteButton({ name, onDelete }: { name: string; onDelete: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const label = useCopy("shared.row-delete.label", "Delete {name}", { name });
  return (
    <span data-row-control onClick={(event) => event.stopPropagation()}>
      <Button variant="destructive-ghost" size="icon" className="row-delete" ownSound aria-label={label} title={label} onClick={() => setConfirming(true)}>
        <Trash2 size={16} />
      </Button>
      {confirming && (
        <ConfirmationDialog
          open
          onClose={() => setConfirming(false)}
          title={<T id="shared.row-delete.title" values={{ name }}>{"Delete {name}?"}</T>}
          confirmLabel={<T id="shared.row-delete.confirm">Delete</T>}
          onConfirm={async () => {
            setConfirming(false);
            await onDelete();
          }}
        >
          <T id="shared.row-delete.restore-hint">You can restore it from Company settings › History.</T>
        </ConfirmationDialog>
      )}
    </span>
  );
}

// A DataTable row's Delete cell: nothing for a viewer who can't delete the
// table's rows.
export function DataTableRowDelete({ row, name }: { row: unknown; name: string }) {
  const remove = useTableRemove();
  const rowId = useTableRowId();
  if (!remove || !rowId) return null;
  return <RowDeleteButton name={name} onDelete={() => remove([rowId(row)])} />;
}
